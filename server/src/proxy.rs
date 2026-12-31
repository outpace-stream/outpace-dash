//! The engine proxy: `/e/{engine}/{route}` forwards to the configured engine's `{route}`.
//!
//! Only engines from the config file, only the native route prefixes in [`path::PREFIXES`],
//! and only `GET`, `HEAD`, `POST`, `PUT` and `DELETE`, plus `PATCH` for properties and individual lists.
//! Paths and queries are forwarded exactly as received, never decoded. Bodies stream both ways frame by frame; nothing buffers a whole body.
//! Redirects are never followed: same-engine `Location`s are rewritten into `/e/{engine}/...`,
//! and a redirect anywhere else becomes `502 external_redirect`.
//!
//! Request flow: method check, same-origin check for state-changing methods
//! ([`crate::guard::same_origin`]), engine lookup, path rules, request body limit, a connection
//! slot (at most [`Settings::max_connections`] proxied requests at once and
//! [`Settings::max_connections_per_client`] per client address, held until the response body
//! ends or the browser leaves), header filtering, then the upstream request on a pooled
//! keep-alive client.

pub mod body;
mod headers;
pub mod location;
pub mod path;
mod slots;

use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;

use axum::body::Body;
use axum::extract::{ConnectInfo, Request};
use axum::http::{HeaderMap, HeaderValue, Method, StatusCode, Uri, header};
use axum::response::{IntoResponse, Response};
use http_body_util::{LengthLimitError, Limited};
use hyper_util::client::legacy::Client;
use hyper_util::rt::TokioExecutor;

use crate::config::Engine;
use crate::config::store::ConfigHandle;
use crate::guard;
use crate::upstream::{self, Connector, Tls};
use body::ProxyBody;
use path::PathError;
use slots::Slots;

/// Environment variable for [`Settings::max_connections`].
pub const MAX_CONNECTIONS_ENV: &str = "OUTPACE_DASH_MAX_PROXY_CONNECTIONS";
/// Default for [`Settings::max_connections`].
pub const DEFAULT_MAX_CONNECTIONS: usize = 256;
/// Environment variable for [`Settings::max_connections_per_client`].
pub const MAX_CONNECTIONS_PER_CLIENT_ENV: &str = "OUTPACE_DASH_MAX_PROXY_CONNECTIONS_PER_CLIENT";
/// Default for [`Settings::max_connections_per_client`].
pub const DEFAULT_MAX_CONNECTIONS_PER_CLIENT: usize = 32;
/// Largest accepted connection cap.
const MAX_MAX_CONNECTIONS: usize = 65_536;
/// Largest request body for everything except broadcast ingest (`PUT /broadcast/{name}`).
pub const MAX_REQUEST_BODY: usize = 1024 * 1024;
/// TCP connect plus TLS handshake.
pub const CONNECT_TIMEOUT: Duration = Duration::from_secs(5);
/// Wait for response headers on API routes. Media and event routes have none (see
/// [`STREAMING_PREFIXES`]).
pub const HEADER_TIMEOUT: Duration = Duration::from_secs(30);
/// Wait for response headers on `POST /cast/targets/{target}/play`. The engine starts the stream
/// and then runs the whole renderer sequence inside the request: Stop (5 s), SetAVTransportURI
/// and its retry (15 s each), Play (15 s) and a Stop after a failure (5 s).
pub const CAST_PLAY_TIMEOUT: Duration = Duration::from_secs(90);
/// Longest wait for the next body frame of an API response with a `Content-Length`, counted
/// from when the browser asks for it. Media and event routes, and bodies without a length (live
/// TS, SSE), have no limit.
pub const IDLE_TIMEOUT: Duration = Duration::from_secs(30);
/// Idle keep-alive connections kept per engine.
const POOL_IDLE_PER_ENGINE: usize = 32;
const POOL_IDLE_TIMEOUT: Duration = Duration::from_secs(60);

/// Routes whose `GET`/`HEAD` may legitimately wait a long time for headers (a cold stream
/// start waits for the engine's own startup deadline) or never end (live TS, SSE).
const STREAMING_PREFIXES: &[&str] = &["streams", "vod", "origin-hls", "events", "broadcast"];
/// Sandboxed (no scripts, opaque origin) with nothing loadable except media, so a video or
/// playlist opened directly in a tab can still play.
const PROXIED_CSP: &str = "sandbox; default-src 'none'; media-src 'self'";
const ALLOWED_METHODS: &str = "GET, HEAD, POST, PUT, DELETE";
/// The fixed route the proxy forwards `PATCH` for: the engine's property writes. Matched on the
/// raw path, exactly, so `/properties/{path}`, `/properties/save` and encoded spellings are 405.
pub const PATCH_ROUTE: &str = "/properties";

/// Proxy limits and timeouts.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Settings {
    pub max_connections: usize,
    /// Per client IPv4 address or IPv6 /64.
    pub max_connections_per_client: usize,
    pub connect_timeout: Duration,
    pub header_timeout: Duration,
    pub cast_play_timeout: Duration,
    pub idle_timeout: Duration,
    pub max_request_body: usize,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            max_connections: DEFAULT_MAX_CONNECTIONS,
            max_connections_per_client: DEFAULT_MAX_CONNECTIONS_PER_CLIENT,
            connect_timeout: CONNECT_TIMEOUT,
            header_timeout: HEADER_TIMEOUT,
            cast_play_timeout: CAST_PLAY_TIMEOUT,
            idle_timeout: IDLE_TIMEOUT,
            max_request_body: MAX_REQUEST_BODY,
        }
    }
}

impl Settings {
    /// Defaults, with [`MAX_CONNECTIONS_ENV`] and [`MAX_CONNECTIONS_PER_CLIENT_ENV`] applied
    /// when set.
    pub fn from_env(
        max_connections: Option<&str>,
        max_connections_per_client: Option<&str>,
    ) -> Result<Self, String> {
        let mut settings = Self::default();
        if let Some(value) = cap(MAX_CONNECTIONS_ENV, max_connections)? {
            settings.max_connections = value;
        }
        if let Some(value) = cap(MAX_CONNECTIONS_PER_CLIENT_ENV, max_connections_per_client)? {
            settings.max_connections_per_client = value;
        }
        Ok(settings)
    }
}

/// Parses a connection cap; `None` when unset or blank.
fn cap(name: &str, raw: Option<&str>) -> Result<Option<usize>, String> {
    let Some(raw) = raw.map(str::trim).filter(|raw| !raw.is_empty()) else {
        return Ok(None);
    };
    raw.parse()
        .ok()
        .filter(|n| (1..=MAX_MAX_CONNECTIONS).contains(n))
        .map(Some)
        .ok_or_else(|| format!("{name} must be a number from 1 to {MAX_MAX_CONNECTIONS}"))
}

type RequestBody = Limited<Body>;

/// The proxy's shared state.
pub struct Proxy {
    config: ConfigHandle,
    client: Client<Connector, RequestBody>,
    slots: Slots,
    settings: Settings,
}

impl Proxy {
    pub fn new(config: ConfigHandle, tls: &Tls, settings: Settings) -> Arc<Self> {
        let client = Client::builder(TokioExecutor::new())
            .pool_idle_timeout(POOL_IDLE_TIMEOUT)
            .pool_max_idle_per_host(POOL_IDLE_PER_ENGINE)
            .build(upstream::connector(settings.connect_timeout, tls));
        Arc::new(Self {
            config,
            client,
            slots: Slots::new(
                settings.max_connections,
                settings.max_connections_per_client,
            ),
            settings,
        })
    }
}

/// A JSON error: `{"error":{"code":"...","message":"..."}}`.
pub fn error_response(status: StatusCode, code: &str, message: &str) -> Response {
    let body = serde_json::json!({ "error": { "code": code, "message": message } }).to_string();
    (
        status,
        [
            (
                header::CONTENT_TYPE,
                HeaderValue::from_static("application/json"),
            ),
            (header::CACHE_CONTROL, HeaderValue::from_static("no-store")),
        ],
        body,
    )
        .into_response()
}

/// `404` for `/e`, `/e/` and paths that name no engine route.
pub async fn not_found() -> Response {
    error_response(
        StatusCode::NOT_FOUND,
        "not_found",
        "use /e/{engine}/{route}",
    )
}

/// Whether the raw request path targets properties or a single engine-generated list ID.
fn is_patch_route(raw_path: &str) -> bool {
    path::split(raw_path).is_some_and(|(_, rest)| {
        rest == PATCH_ROUTE
            || rest
                .strip_prefix("/lists/")
                .is_some_and(|id| id.len() == 16 && id.bytes().all(|b| b.is_ascii_hexdigit()))
    })
}

/// Handles one `/e/...` request.
pub async fn handle(proxy: Arc<Proxy>, request: Request) -> Response {
    let (mut parts, body) = request.into_parts();

    let state_changing = match parts.method {
        Method::GET | Method::HEAD => false,
        Method::POST | Method::PUT | Method::DELETE => true,
        Method::PATCH if is_patch_route(parts.uri.path()) => true,
        _ => {
            let mut response = error_response(
                StatusCode::METHOD_NOT_ALLOWED,
                "method_not_allowed",
                "the proxy forwards GET, HEAD, POST, PUT and DELETE, and PATCH for /properties or /lists/{id}",
            );
            response
                .headers_mut()
                .insert(header::ALLOW, HeaderValue::from_static(ALLOWED_METHODS));
            return response;
        }
    };
    if state_changing && !guard::same_origin(&parts.headers) {
        return error_response(
            StatusCode::FORBIDDEN,
            "cross_origin",
            "state-changing requests must come from the dashboard's own origin",
        );
    }

    let Some((engine_id, rest)) = path::split(parts.uri.path()) else {
        return not_found().await;
    };
    let Some(engine) = proxy.config.engine(engine_id) else {
        return error_response(
            StatusCode::NOT_FOUND,
            "unknown_engine",
            "no engine with this id is configured",
        );
    };
    match path::check(rest) {
        Ok(()) => {}
        Err(PathError::Invalid) => {
            return error_response(
                StatusCode::BAD_REQUEST,
                "invalid_path",
                "dot segments, backslashes and empty segments are not allowed",
            );
        }
        Err(PathError::NotProxied) => {
            return error_response(
                StatusCode::NOT_FOUND,
                "route_not_proxied",
                "the dashboard proxies only native engine routes",
            );
        }
    }

    let ingest = parts.method == Method::PUT && is_ingest(rest);
    let body_limit = if ingest {
        usize::MAX
    } else {
        proxy.settings.max_request_body
    };
    if content_length(&parts.headers).is_some_and(|length| length > body_limit as u64) {
        return body_too_large();
    }

    let upstream_path = format!("{}{rest}", engine.url.base_path());
    let uri = match parts.uri.query() {
        Some(query) => format!("{}{rest}?{query}", engine.url.as_str()),
        None => format!("{}{rest}", engine.url.as_str()),
    };
    // Defence in depth: the joined path must still be free of dot segments.
    let uri = match uri.parse::<Uri>() {
        Ok(uri) if !path::has_unsafe_segment(uri.path()) && uri.path() == upstream_path => uri,
        _ => {
            return error_response(
                StatusCode::BAD_REQUEST,
                "invalid_path",
                "cannot build the engine URL",
            );
        }
    };

    let client_ip = parts
        .extensions
        .get::<ConnectInfo<SocketAddr>>()
        .map(|info| info.0.ip());
    let slot = match proxy.slots.acquire(client_ip) {
        Ok(slot) => slot,
        Err(refused) => {
            let message = match refused {
                slots::Refused::Global => "the dashboard is proxying as many requests as it allows",
                slots::Refused::Client => {
                    "this client has as many proxied requests open as the dashboard allows"
                }
            };
            let mut response = error_response(
                StatusCode::SERVICE_UNAVAILABLE,
                "too_many_connections",
                message,
            );
            response
                .headers_mut()
                .insert(header::RETRY_AFTER, HeaderValue::from_static("1"));
            return response;
        }
    };
    let mut headers = std::mem::take(&mut parts.headers);
    headers::filter_request(&mut headers);
    if let Ok(host) = HeaderValue::from_str(engine.url.authority()) {
        headers.insert(header::HOST, host);
    }
    if let Some(ip) = client_ip
        && let Ok(value) = HeaderValue::from_str(&ip.to_string())
    {
        headers.insert("x-forwarded-for", value);
    }
    headers.insert("x-forwarded-proto", HeaderValue::from_static("http"));
    authorize(&engine, &mut headers);

    let head_only = parts.method == Method::HEAD;
    let first_segment = rest[1..].split('/').next().unwrap_or_default();
    let unbounded_wait = ingest || (!state_changing && STREAMING_PREFIXES.contains(&first_segment));
    let header_timeout = if parts.method == Method::POST && is_cast_play(rest) {
        proxy.settings.cast_play_timeout
    } else {
        proxy.settings.header_timeout
    };

    let mut upstream = axum::http::Request::new(Limited::new(body, body_limit));
    *upstream.method_mut() = parts.method;
    *upstream.uri_mut() = uri;
    *upstream.headers_mut() = headers;

    // If the browser leaves before headers arrive, this future is dropped with the request,
    // which cancels the upstream request too.
    let sent = proxy.client.request(upstream);
    let result = if unbounded_wait {
        sent.await
    } else {
        match tokio::time::timeout(header_timeout, sent).await {
            Ok(result) => result,
            Err(_) => return engine_timeout(),
        }
    };
    let response = match result {
        Ok(response) => response,
        Err(err) => return upstream_error(&err),
    };

    let (mut parts, incoming) = response.into_parts();
    headers::filter_response(&mut parts.headers);
    if let Some(location) = parts.headers.get(header::LOCATION) {
        let rewritten = location.to_str().ok().and_then(|location| {
            location::rewrite(location, &engine.url, &engine.id, &upstream_path)
        });
        match rewritten.and_then(|value| HeaderValue::from_str(&value).ok()) {
            Some(value) => {
                parts.headers.insert(header::LOCATION, value);
            }
            None if parts.status.is_redirection() => {
                return error_response(
                    StatusCode::BAD_GATEWAY,
                    "external_redirect",
                    "the engine redirected outside itself; the dashboard does not follow or pass on such redirects",
                );
            }
            None => {
                parts.headers.remove(header::LOCATION);
            }
        }
    }

    // Engine content is served on the dashboard's origin: never let it run as a page there.
    parts.headers.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    parts.headers.insert(
        header::CONTENT_SECURITY_POLICY,
        HeaderValue::from_static(PROXIED_CSP),
    );

    let finite =
        parts.headers.contains_key(header::CONTENT_LENGTH) && !head_only && !unbounded_wait;
    let idle = finite.then_some(proxy.settings.idle_timeout);
    Response::from_parts(parts, Body::new(ProxyBody::new(incoming, slot, idle)))
}

/// The one place engine credentials will be added once engines support auth (the proxy and the
/// event feed's engine requests both call it). An engine's `token` is accepted by the config
/// file but deliberately not sent yet.
pub(crate) fn authorize(_engine: &Engine, _headers: &mut HeaderMap) {}

/// `PUT /broadcast/{name}` streams a whole broadcast, so it has no size limit.
fn is_ingest(rest: &str) -> bool {
    rest.strip_prefix("/broadcast/")
        .is_some_and(|name| !name.is_empty() && !name.contains('/'))
}

/// `/cast/targets/{target}/play`, which waits for the renderer (see [`CAST_PLAY_TIMEOUT`]).
fn is_cast_play(rest: &str) -> bool {
    rest.strip_prefix("/cast/targets/")
        .and_then(|rest| rest.strip_suffix("/play"))
        .is_some_and(|target| !target.is_empty() && !target.contains('/'))
}

fn content_length(headers: &HeaderMap) -> Option<u64> {
    headers
        .get(header::CONTENT_LENGTH)?
        .to_str()
        .ok()?
        .trim()
        .parse()
        .ok()
}

fn body_too_large() -> Response {
    error_response(
        StatusCode::PAYLOAD_TOO_LARGE,
        "body_too_large",
        "request bodies are limited to 1 MiB",
    )
}

fn engine_timeout() -> Response {
    error_response(
        StatusCode::GATEWAY_TIMEOUT,
        "engine_timeout",
        "the engine did not answer in time",
    )
}

fn upstream_error(err: &(dyn std::error::Error + 'static)) -> Response {
    let mut current = Some(err);
    while let Some(err) = current {
        if err.downcast_ref::<LengthLimitError>().is_some() {
            return body_too_large();
        }
        current = err.source();
    }
    if upstream::is_timeout(err) {
        return engine_timeout();
    }
    error_response(
        StatusCode::BAD_GATEWAY,
        "engine_unreachable",
        &upstream::root_cause(err),
    )
}

#[cfg(test)]
mod tests;
