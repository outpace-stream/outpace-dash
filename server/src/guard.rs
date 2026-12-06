//! Request guards: the `Host`-header DNS-rebinding guard for every route, and the same-origin
//! check for state-changing proxied requests.
//!
//! # DNS rebinding
//!
//! Ported from the engine's `crates/ace-engine/src/http/host_guard.rs`. A page on
//! `attacker.example` can re-resolve its own name to the dashboard's address; the browser then
//! treats the dashboard as same-origin with the attacking page and sends
//! `Host: attacker.example:8080`, so neither the `Origin` check nor CORS can tell it apart. The
//! `Host` header is the reliable signal, because a rebinding attack always uses a name in public
//! DNS. The guard accepts every `Host` an attacker cannot rebind:
//!
//! - IP literals;
//! - `localhost` and `*.localhost` (browsers resolve these to loopback without DNS);
//! - single-label names such as Docker service names or a LAN host name;
//! - names under special-use suffixes public DNS never delegates (`.local`, `.internal`,
//!   `.home.arpa`, `.lan`, `.localdomain`);
//! - names listed in [`ALLOWED_HOSTS_ENV`] (exact, `*.suffix`, or `*` to turn the guard off).
//!
//! Every other name gets `403` on every route. A request without `Host` (HTTP/1.0 tools) is
//! allowed, because browsers always send one. The single-label and suffix rules trust the local
//! resolver; [`HOST_CHECK_ENV`]`=strict` drops them, leaving IP literals, `localhost`,
//! `*.localhost` and the listed names.
//!
//! # Cross-site requests
//!
//! The proxy drops the browser's `Origin` before forwarding, so the engine's own cross-site
//! check never sees it. [`same_origin`] refuses `POST`, `PUT` and `DELETE` unless `Origin`
//! names the dashboard itself, or the browser says `Sec-Fetch-Site: same-origin`.

use std::net::{IpAddr, Ipv6Addr};
use std::pin::Pin;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::task::{Context, Poll};

use axum::http::{HeaderMap, Request, StatusCode, header};
use axum::response::Response;

use crate::proxy::error_response;

/// Comma-separated extra `Host` names to accept.
pub const ALLOWED_HOSTS_ENV: &str = "OUTPACE_DASH_ALLOWED_HOSTS";
/// `default` or `strict`.
pub const HOST_CHECK_ENV: &str = "OUTPACE_DASH_HOST_CHECK";

/// Suffixes that public DNS never delegates. Only [`HostCheck::Default`] trusts them.
const LOCAL_SUFFIXES: &[&str] = &[".local", ".internal", ".home.arpa", ".lan", ".localdomain"];
/// Longest allowed-host entry, the DNS name limit.
const MAX_HOST_LEN: usize = 253;
/// Most allowed-host entries; matching is a linear scan.
const MAX_ENTRIES: usize = 64;

/// Which names the guard accepts without an [`ALLOWED_HOSTS_ENV`] entry.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum HostCheck {
    /// Also trust single-label names and the special-use suffixes.
    #[default]
    Default,
    /// Only IP literals, `localhost`, `*.localhost` and explicit entries.
    Strict,
}

impl HostCheck {
    /// Parses a [`HOST_CHECK_ENV`] value (`default` or `strict`, any case; empty is default).
    pub fn parse(raw: &str) -> Result<Self, String> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "" | "default" => Ok(Self::Default),
            "strict" => Ok(Self::Strict),
            _ => Err(format!("{HOST_CHECK_ENV} must be 'default' or 'strict'")),
        }
    }
}

/// Operator-allowed `Host` names.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct AllowedHosts {
    any: bool,
    /// Lowercase exact names.
    exact: Vec<String>,
    /// Lowercase suffixes with their leading dot (`*.example.com` becomes `.example.com`).
    suffixes: Vec<String>,
}

impl AllowedHosts {
    /// Parses a comma-separated list: exact names, `*.example.com` (or `.example.com`) suffixes
    /// that match subdomains only, or `*` alone to allow any `Host`. Empty entries are skipped;
    /// ports are not accepted. Errors never echo the value.
    pub fn parse(raw: &str) -> Result<Self, String> {
        let mut hosts = Self::default();
        for entry in raw.split(',').map(str::trim).filter(|e| !e.is_empty()) {
            if entry == "*" {
                hosts.any = true;
                continue;
            }
            if hosts.exact.len() + hosts.suffixes.len() >= MAX_ENTRIES {
                return Err(format!(
                    "{ALLOWED_HOSTS_ENV} lists more than {MAX_ENTRIES} hosts"
                ));
            }
            let entry = entry.trim_end_matches('.').to_ascii_lowercase();
            let (suffix, name) = match entry.strip_prefix("*.").or_else(|| entry.strip_prefix('.'))
            {
                Some(name) => (true, name),
                None => (false, entry.as_str()),
            };
            if name.is_empty()
                || name.len() > MAX_HOST_LEN
                || !host_chars(name)
                || name.split('.').any(str::is_empty)
            {
                return Err(format!(
                    "{ALLOWED_HOSTS_ENV} entries must be host names (no port or scheme), *.suffix, or *"
                ));
            }
            if suffix {
                hosts.suffixes.push(format!(".{name}"));
            } else {
                hosts.exact.push(name.to_owned());
            }
        }
        Ok(hosts)
    }

    fn contains(&self, name: &str) -> bool {
        self.any
            || self.exact.iter().any(|e| e == name)
            || self.suffixes.iter().any(|s| name.ends_with(s.as_str()))
    }
}

/// Host-name bytes: letters, digits, `-`, `_` and `.`.
fn host_chars(name: &str) -> bool {
    name.bytes()
        .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'.' || b == b'_')
}

/// The `Host` guard and its refusal counter.
#[derive(Debug)]
pub struct HostGuard {
    allowed: AllowedHosts,
    check: HostCheck,
    rejected: AtomicU64,
}

impl HostGuard {
    pub fn new(allowed: AllowedHosts, check: HostCheck) -> Arc<Self> {
        Arc::new(Self {
            allowed,
            check,
            rejected: AtomicU64::new(0),
        })
    }

    /// Reads [`ALLOWED_HOSTS_ENV`] and [`HOST_CHECK_ENV`] values.
    pub fn from_env(allowed: Option<&str>, check: Option<&str>) -> Result<Arc<Self>, String> {
        Ok(Self::new(
            AllowedHosts::parse(allowed.unwrap_or_default())?,
            HostCheck::parse(check.unwrap_or_default())?,
        ))
    }

    /// Whether a raw `Host` value is acceptable. Comparisons ignore ASCII case, the port and a
    /// trailing dot. No allocation unless the value has uppercase letters.
    pub fn allows(&self, host: &[u8]) -> bool {
        if self.allowed.any {
            return true;
        }
        let Ok(host) = std::str::from_utf8(host) else {
            return false;
        };
        let Some(name) = host_name(host) else {
            return false;
        };
        if let Some(inner) = name.strip_prefix('[') {
            return inner
                .strip_suffix(']')
                .is_some_and(|v6| v6.parse::<Ipv6Addr>().is_ok());
        }
        if name.parse::<IpAddr>().is_ok() {
            return true;
        }
        if !host_chars(name) {
            return false;
        }
        let lower;
        let name = if name.bytes().any(|b| b.is_ascii_uppercase()) {
            lower = name.to_ascii_lowercase();
            lower.as_str()
        } else {
            name
        };
        name == "localhost"
            || name.ends_with(".localhost")
            || (self.check == HostCheck::Default
                && (!name.contains('.') || LOCAL_SUFFIXES.iter().any(|s| name.ends_with(s))))
            || self.allowed.contains(name)
    }

    /// The `403` for a refused request, or `None` to pass it on.
    fn refuse<B>(&self, request: &Request<B>) -> Option<Response> {
        let host = request.headers().get(header::HOST)?.as_bytes();
        if self.allows(host) {
            return None;
        }
        let count = self.rejected.fetch_add(1, Ordering::Relaxed) + 1;
        // Bounded logging: the 1st, 2nd, 4th, 8th, ... refusal.
        if count.is_power_of_two() {
            let shown = String::from_utf8_lossy(&host[..host.len().min(64)]);
            eprintln!(
                "outpace-dash: refused a request with Host {shown:?} (possible DNS rebinding; {count} refused so far); add the name to {ALLOWED_HOSTS_ENV} if it is yours"
            );
        }
        Some(error_response(
            StatusCode::FORBIDDEN,
            "host_not_allowed",
            "this Host is not allowed; add it to OUTPACE_DASH_ALLOWED_HOSTS to serve it",
        ))
    }
}

/// Strips the optional `:port` and trailing dot from a `Host` value; `None` when it is empty or
/// malformed.
fn host_name(host: &str) -> Option<&str> {
    let host = host.trim();
    let name = if host.starts_with('[') {
        let end = host.find(']')?;
        let (name, rest) = host.split_at(end + 1);
        if !(rest.is_empty() || rest.strip_prefix(':').is_some_and(valid_port)) {
            return None;
        }
        name
    } else {
        match host.rsplit_once(':') {
            Some((name, port)) if valid_port(port) => name,
            Some(_) => return None,
            None => host,
        }
    };
    let name = name.strip_suffix('.').unwrap_or(name);
    (!name.is_empty()).then_some(name)
}

fn valid_port(port: &str) -> bool {
    !port.is_empty() && port.len() <= 5 && port.bytes().all(|b| b.is_ascii_digit())
}

/// Whether a state-changing request comes from the dashboard's own pages: `Origin` names the
/// same host and port as `Host` (either scheme, so a TLS-terminating reverse proxy in front of
/// the dashboard works), or, without `Origin`, the browser sent `Sec-Fetch-Site: same-origin`.
/// `Origin: null` and requests with neither header are refused.
pub fn same_origin(headers: &HeaderMap) -> bool {
    match headers.get(header::ORIGIN) {
        Some(origin) => {
            let origin_authority = origin.to_str().ok().and_then(|origin| {
                origin
                    .strip_prefix("http://")
                    .or_else(|| origin.strip_prefix("https://"))
            });
            let host = headers.get(header::HOST).and_then(|h| h.to_str().ok());
            matches!(
                (origin_authority, host),
                (Some(a), Some(b)) if !a.is_empty() && !a.contains('/') && a.eq_ignore_ascii_case(b)
            )
        }
        None => headers
            .get("sec-fetch-site")
            .is_some_and(|site| site.as_bytes().eq_ignore_ascii_case(b"same-origin")),
    }
}

/// Tower layer for [`HostGuard`]. Hand-written so an allowed request costs no boxed future.
#[derive(Clone)]
pub struct GuardLayer(pub Arc<HostGuard>);

impl<S> tower_layer::Layer<S> for GuardLayer {
    type Service = GuardService<S>;
    fn layer(&self, inner: S) -> Self::Service {
        GuardService {
            inner,
            guard: self.0.clone(),
        }
    }
}

#[derive(Clone)]
pub struct GuardService<S> {
    inner: S,
    guard: Arc<HostGuard>,
}

impl<S, B> tower_service::Service<Request<B>> for GuardService<S>
where
    S: tower_service::Service<Request<B>, Response = Response>,
{
    type Response = Response;
    type Error = S::Error;
    type Future = GuardFuture<S::Future>;

    fn poll_ready(&mut self, cx: &mut Context<'_>) -> Poll<Result<(), Self::Error>> {
        // A refused request consumes this readiness without calling `inner`. That is fine for
        // axum's `Router`, which is always ready and holds no per-readiness reservation.
        self.inner.poll_ready(cx)
    }

    fn call(&mut self, request: Request<B>) -> Self::Future {
        match self.guard.refuse(&request) {
            Some(response) => GuardFuture::Refused {
                response: Some(response),
            },
            None => GuardFuture::Inner {
                future: self.inner.call(request),
            },
        }
    }
}

pin_project_lite::pin_project! {
    /// Either the inner service's future or an immediate refusal.
    #[project = GuardFutureProj]
    pub enum GuardFuture<F> {
        Inner { #[pin] future: F },
        Refused { response: Option<Response> },
    }
}

impl<F, E> std::future::Future for GuardFuture<F>
where
    F: std::future::Future<Output = Result<Response, E>>,
{
    type Output = Result<Response, E>;

    fn poll(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Self::Output> {
        match self.project() {
            GuardFutureProj::Inner { future } => future.poll(cx),
            GuardFutureProj::Refused { response } => {
                Poll::Ready(Ok(response.take().expect("polled after completion")))
            }
        }
    }
}

/// Wraps `router` (every route, including the fallback) in the guard.
pub fn layer(router: axum::Router, guard: Arc<HostGuard>) -> axum::Router {
    if guard.allowed.any {
        return router;
    }
    router.layer(GuardLayer(guard))
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::http::HeaderValue;

    fn guard_with(raw: &str, check: HostCheck) -> Arc<HostGuard> {
        HostGuard::new(AllowedHosts::parse(raw).unwrap(), check)
    }

    #[test]
    fn accepts_names_an_attacker_cannot_rebind() {
        let g = guard_with("", HostCheck::Default);
        for host in [
            "127.0.0.1",
            "127.0.0.1:8080",
            "192.0.2.20:8080",
            "[::1]:8080",
            "[fe80::1]",
            "localhost",
            "LOCALHOST:8080",
            "localhost.",
            "app.localhost",
            "dash",
            "outpace-dash:8080",
            "nas.local:8080",
            "dash.home.arpa",
            "dash.internal",
            "box.lan",
            "box.localdomain",
        ] {
            assert!(g.allows(host.as_bytes()), "{host}");
        }
    }

    #[test]
    fn refuses_public_names_and_malformed_hosts() {
        let g = guard_with("", HostCheck::Default);
        for host in [
            "attacker.example",
            "attacker.example:8080",
            "ATTACKER.example.",
            "localhost.attacker.example",
            "127.0.0.1.nip.io",
            "user@localhost",
            "bad host",
            "[::1",
            "[nope]",
            "localhost:port",
            ":8080",
            "",
        ] {
            assert!(!g.allows(host.as_bytes()), "{host}");
        }
        assert!(!g.allows(b"\xff\xfe"));
    }

    #[test]
    fn strict_drops_resolver_dependent_rules() {
        let g = guard_with("dash.lan", HostCheck::Strict);
        for host in ["127.0.0.1", "[::1]", "localhost", "a.localhost", "dash.lan"] {
            assert!(g.allows(host.as_bytes()), "{host}");
        }
        for host in ["dash", "nas.local", "box.internal", "other.lan"] {
            assert!(!g.allows(host.as_bytes()), "{host}");
        }
    }

    #[test]
    fn allowed_hosts_entries() {
        let g = guard_with(" dash.example.com , *.home.example ,", HostCheck::Default);
        assert!(g.allows(b"dash.example.com:443"));
        assert!(g.allows(b"DASH.example.com"));
        assert!(g.allows(b"tv.home.example"));
        assert!(
            !g.allows(b"home.example"),
            "suffix entries match subdomains only"
        );
        assert!(!g.allows(b"other.example.com"));
        assert!(guard_with("*", HostCheck::Strict).allows(b"anything.example"));

        for bad in ["dash.example.com:8080", "http://x", "a..b", "*..", "x y"] {
            let err = AllowedHosts::parse(bad).unwrap_err();
            assert!(!err.contains(bad), "errors do not echo the value: {err}");
        }
        let many = (0..65)
            .map(|i| format!("h{i}.example"))
            .collect::<Vec<_>>()
            .join(",");
        assert!(AllowedHosts::parse(&many).is_err());
        assert_eq!(HostCheck::parse(" STRICT "), Ok(HostCheck::Strict));
        assert_eq!(HostCheck::parse(""), Ok(HostCheck::Default));
        assert!(HostCheck::parse("off").is_err());
    }

    fn headers(pairs: &[(&'static str, &'static str)]) -> HeaderMap {
        let mut map = HeaderMap::new();
        for (name, value) in pairs {
            map.append(*name, HeaderValue::from_static(value));
        }
        map
    }

    #[test]
    fn same_origin_rules() {
        assert!(same_origin(&headers(&[
            ("host", "127.0.0.1:8080"),
            ("origin", "http://127.0.0.1:8080")
        ])));
        assert!(same_origin(&headers(&[
            ("host", "Dash.Example.com"),
            ("origin", "https://dash.example.com")
        ])));
        assert!(same_origin(&headers(&[("sec-fetch-site", "same-origin")])));

        for refused in [
            headers(&[
                ("host", "127.0.0.1:8080"),
                ("origin", "http://evil.example"),
            ]),
            headers(&[
                ("host", "127.0.0.1:8080"),
                ("origin", "http://127.0.0.1:9090"),
            ]),
            headers(&[("host", "127.0.0.1:8080"), ("origin", "null")]),
            headers(&[
                ("host", "127.0.0.1:8080"),
                ("origin", "http://127.0.0.1:8080/x"),
            ]),
            headers(&[("origin", "http://127.0.0.1:8080")]),
            headers(&[("host", "127.0.0.1:8080")]),
            headers(&[("host", "127.0.0.1:8080"), ("sec-fetch-site", "cross-site")]),
            // A mismatching Origin wins over a same-origin fetch-site claim.
            headers(&[
                ("host", "127.0.0.1:8080"),
                ("origin", "http://evil.example"),
                ("sec-fetch-site", "same-origin"),
            ]),
        ] {
            assert!(!same_origin(&refused), "{refused:?}");
        }
    }
}
