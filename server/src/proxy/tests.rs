//! Proxy tests against in-process stand-in engines over real sockets.

use std::collections::VecDeque;
use std::net::SocketAddr;
use std::pin::Pin;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::task::{Context, Poll};
use std::time::{Duration, Instant};

use axum::Router;
use axum::body::{Body, Bytes};
use axum::extract::Request as AxumRequest;
use axum::http::{HeaderMap, Method, Request, StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::routing::{any, get};
use http_body_util::BodyExt;
use hyper::body::{Frame, Incoming, SizeHint};
use hyper_util::client::legacy::Client;
use hyper_util::client::legacy::connect::HttpConnector;
use hyper_util::rt::TokioExecutor;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

use super::*;
use crate::app::{self, Services};
use crate::assets::MemoryAssets;
use crate::config::parse_file;
use crate::engines::EnginesApi;
use crate::guard::HostGuard;
use crate::testutil;

/// A placeholder content id (identifier hygiene: never a real one).
const PLACEHOLDER_ID: &str = "0123456789abcdef0123456789abcdef01234567";
/// One TS-sized write: 7 packets of 188 bytes.
const TS_CHUNK: usize = 188 * 7;

// ---------------------------------------------------------------------------------------------
// Stand-in engine

/// A body that yields `chunk` `count` times (forever when `None`), one per `every` when set,
/// and raises `dropped` when it is dropped.
struct ChunkBody {
    chunk: Bytes,
    remaining: Option<u64>,
    every: Option<Pin<Box<tokio::time::Interval>>>,
    dropped: Option<Arc<AtomicBool>>,
    length: Option<u64>,
}

impl ChunkBody {
    fn new(chunk: Bytes, count: Option<u64>, every: Option<Duration>) -> Self {
        Self {
            chunk,
            remaining: count,
            every: every.map(|period| Box::pin(tokio::time::interval(period))),
            dropped: None,
            length: None,
        }
    }

    fn on_drop(mut self, flag: Arc<AtomicBool>) -> Self {
        self.dropped = Some(flag);
        self
    }
}

impl Drop for ChunkBody {
    fn drop(&mut self) {
        if let Some(flag) = &self.dropped {
            flag.store(true, Ordering::SeqCst);
        }
    }
}

impl hyper::body::Body for ChunkBody {
    type Data = Bytes;
    type Error = std::convert::Infallible;

    fn poll_frame(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
    ) -> Poll<Option<Result<Frame<Bytes>, Self::Error>>> {
        if self.remaining == Some(0) {
            return Poll::Ready(None);
        }
        if let Some(every) = &mut self.every
            && every.as_mut().poll_tick(cx).is_pending()
        {
            return Poll::Pending;
        }
        if let Some(remaining) = &mut self.remaining {
            *remaining -= 1;
        }
        Poll::Ready(Some(Ok(Frame::data(self.chunk.clone()))))
    }

    fn size_hint(&self) -> SizeHint {
        match self.length {
            Some(length) => SizeHint::with_exact(length),
            None => SizeHint::default(),
        }
    }
}

/// Echoes what the engine received as JSON.
async fn echo(request: AxumRequest) -> Response {
    let (parts, body) = request.into_parts();
    let headers: serde_json::Map<String, serde_json::Value> = parts
        .headers
        .iter()
        .map(|(name, value)| {
            (
                name.as_str().to_owned(),
                String::from_utf8_lossy(value.as_bytes()).into(),
            )
        })
        .collect();
    let body_len = axum::body::to_bytes(body, usize::MAX)
        .await
        .map(|bytes| bytes.len())
        .unwrap_or(usize::MAX);
    let body = serde_json::json!({
        "method": parts.method.as_str(),
        "path": parts.uri.path(),
        "query": parts.uri.query(),
        "headers": headers,
        "body_len": body_len,
    });
    (
        [(header::CONTENT_TYPE, "application/json")],
        body.to_string(),
    )
        .into_response()
}

struct FakeEngine {
    addr: SocketAddr,
    /// Set when the `/streams/forever` body is dropped (the proxy hung up).
    forever_dropped: Arc<AtomicBool>,
    /// Set when the `/streams/never` handler is dropped (the proxy hung up before headers).
    never_dropped: Arc<AtomicBool>,
}

/// Raises its flag when dropped.
struct DropFlag(Arc<AtomicBool>);

impl Drop for DropFlag {
    fn drop(&mut self) {
        self.0.store(true, Ordering::SeqCst);
    }
}

async fn fake_engine() -> FakeEngine {
    let forever_dropped = Arc::new(AtomicBool::new(false));
    let flag = forever_dropped.clone();
    let never_dropped = Arc::new(AtomicBool::new(false));
    let never_flag = never_dropped.clone();
    let router = Router::new()
        .route(
            "/streams/slow",
            get(|| async {
                Body::new(ChunkBody::new(
                    Bytes::from_static(b"chunk;"),
                    Some(3),
                    Some(Duration::from_millis(300)),
                ))
            }),
        )
        .route(
            "/streams/forever",
            get(move || {
                let flag = flag.clone();
                async move {
                    (
                        [(header::CONTENT_TYPE, "video/mp2t")],
                        Body::new(
                            ChunkBody::new(
                                Bytes::from(vec![0x47; TS_CHUNK]),
                                None,
                                Some(Duration::from_millis(20)),
                            )
                            .on_drop(flag),
                        ),
                    )
                }
            }),
        )
        .route(
            "/events",
            get(|| async {
                (
                    [(header::CONTENT_TYPE, "text/event-stream")],
                    Body::new(ChunkBody::new(
                        Bytes::from_static(b"event: tick\ndata: {}\n\n"),
                        None,
                        Some(Duration::from_millis(500)),
                    )),
                )
            }),
        )
        .route(
            "/streams/redirect-same",
            get(|| async {
                (
                    StatusCode::FOUND,
                    [(header::LOCATION, "/origin-hls/tok/0.m3u8?x=1")],
                )
            }),
        )
        .route(
            "/streams/redirect-relative",
            get(|| async { (StatusCode::FOUND, [(header::LOCATION, "seg/1.ts")]) }),
        )
        .route(
            "/streams/redirect-external",
            get(|| async {
                (
                    StatusCode::FOUND,
                    [(header::LOCATION, "https://cdn.example/live/0.m3u8")],
                )
            }),
        )
        .route(
            "/engine/cookies",
            get(|| async {
                let mut headers = HeaderMap::new();
                headers.append(header::SET_COOKIE, "a=b".parse().unwrap());
                headers.append(header::SET_COOKIE, "c=d".parse().unwrap());
                headers.insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*".parse().unwrap());
                headers.insert(header::CONNECTION, "x-hop".parse().unwrap());
                headers.insert("x-hop", "1".parse().unwrap());
                headers.insert("x-kept", "1".parse().unwrap());
                (headers, "ok")
            }),
        )
        .route(
            "/search/hang",
            get(|| async {
                std::future::pending::<()>().await;
            }),
        )
        .route(
            "/cast/targets/{target}/{command}",
            any(|| async {
                tokio::time::sleep(Duration::from_secs(40)).await;
                "slow renderer"
            }),
        )
        .route(
            "/streams/hang",
            get(|| async {
                tokio::time::sleep(Duration::from_millis(600)).await;
                "late but fine"
            }),
        )
        .route(
            "/support/stall",
            get(|| async {
                let mut body = ChunkBody::new(
                    Bytes::from_static(b"0123456789"),
                    None,
                    Some(Duration::from_secs(3600)),
                );
                body.length = Some(100);
                Body::new(body)
            }),
        )
        .route(
            "/support/prompt",
            get(|| async {
                let mut body = ChunkBody::new(Bytes::from(vec![1u8; 256 * 1024]), Some(8), None);
                body.length = Some(8 * 256 * 1024);
                Body::new(body)
            }),
        )
        .route(
            "/streams/never",
            get(move || {
                let guard = DropFlag(never_flag.clone());
                async move {
                    let _guard = guard;
                    std::future::pending::<()>().await;
                }
            }),
        )
        .route(
            "/ace/getstream",
            get(|| async { "the compat API must never be reachable" }),
        )
        .fallback(any(echo));
    FakeEngine {
        addr: testutil::serve(router).await,
        forever_dropped,
        never_dropped,
    }
}

// ---------------------------------------------------------------------------------------------
// Dashboard under test

struct Dash {
    addr: SocketAddr,
    client: Client<HttpConnector, Body>,
}

async fn dash_with(config: &str, tls: &crate::upstream::Tls, settings: Settings) -> Dash {
    let config = ConfigHandle::fixed(parse_file(config).unwrap());
    let router = app::router(Services {
        assets: Arc::new(MemoryAssets::default().with("index.html", "text/html", b"app")),
        engines: Arc::new(EnginesApi::new(config.clone(), tls)),
        proxy: Proxy::new(config.clone(), tls, settings),
        events: crate::events::Hub::new(config.clone(), tls, crate::events::Settings::default()),
        history: crate::history::History::unavailable("test".to_owned()),
        addresses: crate::addresses::Addresses::new(config, Err("test".to_owned())),
        geoip: crate::geoip::GeoIp::unavailable("test".to_owned()),
        host_guard: HostGuard::from_env(None, None).unwrap(),
    });
    Dash {
        addr: testutil::serve(router).await,
        client: Client::builder(TokioExecutor::new()).build_http(),
    }
}

async fn dash(engine: &FakeEngine) -> Dash {
    dash_settings(engine, Settings::default()).await
}

async fn dash_settings(engine: &FakeEngine, settings: Settings) -> Dash {
    let config = format!(
        "[[engine]]\nid = \"home\"\nurl = \"http://{}\"\n",
        engine.addr
    );
    dash_with(&config, &crate::upstream::default_tls(), settings).await
}

impl Dash {
    fn origin(&self) -> String {
        format!("http://{}", self.addr)
    }

    fn request(&self, method: Method, path: &str) -> axum::http::request::Builder {
        Request::builder()
            .method(method)
            .uri(format!("http://{}{path}", self.addr))
    }

    async fn send(&self, request: Request<Body>) -> axum::http::Response<Incoming> {
        self.client.request(request).await.unwrap()
    }

    async fn get(&self, path: &str) -> axum::http::Response<Incoming> {
        self.send(self.request(Method::GET, path).body(Body::empty()).unwrap())
            .await
    }
}

async fn json(response: axum::http::Response<Incoming>) -> serde_json::Value {
    let body = response.into_body().collect().await.unwrap().to_bytes();
    serde_json::from_slice(&body).unwrap_or_else(|_| panic!("{}", String::from_utf8_lossy(&body)))
}

async fn error_code(response: axum::http::Response<Incoming>) -> String {
    json(response).await["error"]["code"]
        .as_str()
        .unwrap()
        .to_owned()
}

// ---------------------------------------------------------------------------------------------
// Forwarding

#[tokio::test]
async fn forwards_path_and_query_verbatim() {
    let engine = fake_engine().await;
    let dash = dash(&engine).await;
    for (path, query) in [
        ("/streams", None),
        (
            "/streams/ace/stream.m3u8",
            Some(format!("id={PLACEHOLDER_ID}&b=%20x+y&&c")),
        ),
        ("/streams/ace/cid:abc~1/stream.m3u8", None),
        (
            "/streams/broadcast/key%2Fid/stream.m3u8",
            Some("a=%2F%3A".to_owned()),
        ),
        ("/streams/x%20y/", Some(String::new())),
        ("/networks", None),
        ("/healthz", None),
    ] {
        let uri = match &query {
            Some(query) => format!("/e/home{path}?{query}"),
            None => format!("/e/home{path}"),
        };
        let response = dash.get(&uri).await;
        assert_eq!(response.status(), StatusCode::OK, "{uri}");
        let echoed = json(response).await;
        assert_eq!(echoed["path"], path, "{uri}");
        assert_eq!(echoed["query"].as_str(), query.as_deref(), "{uri}");
        assert_eq!(echoed["method"], "GET");
    }
}

#[tokio::test]
async fn only_native_prefixes_are_proxied() {
    let engine = fake_engine().await;
    let dash = dash(&engine).await;
    for path in [
        "/e/home/ace/getstream?id=0123456789abcdef0123456789abcdef01234567",
        "/e/home/server/api?method=get_version",
        "/e/home/webui/api/service",
        "/e/home/debug/memstats",
        "/e/home/%73treams",
        "/e/home/streamsx",
    ] {
        let response = dash.get(path).await;
        assert_eq!(response.status(), StatusCode::NOT_FOUND, "{path}");
        assert_eq!(error_code(response).await, "route_not_proxied", "{path}");
    }
    for path in [
        "/e/home/search?q=x",
        "/e/home/support",
        "/e/home/broadcasts",
        "/e/home/cast/renderers",
        "/e/home/network-policy",
        "/e/home/engine",
        "/e/home/metrics",
        "/e/home/vod/ace/x",
        "/e/home/origin-hls/t/0.m3u8",
    ] {
        assert_eq!(dash.get(path).await.status(), StatusCode::OK, "{path}");
    }
}

#[tokio::test]
async fn unknown_engines_and_traversal_are_refused() {
    let engine = fake_engine().await;
    let dash = dash(&engine).await;
    let response = dash.get("/e/other/streams").await;
    assert_eq!(response.status(), StatusCode::NOT_FOUND);
    assert_eq!(error_code(response).await, "unknown_engine");
    let response = dash.get("/e/HOME/streams").await;
    assert_eq!(error_code(response).await, "unknown_engine");

    for path in [
        "/e/home/streams/../ace/getstream",
        "/e/home/streams/%2e%2e/ace/getstream",
        "/e/home/streams/%2E%2e/%2e%2E/server/api",
        "/e/home/streams/./x",
        "/e/home/streams//x",
        "/e/home/streams/a%5c..%5cb",
        "/e/home/streams/..%2F..%2Face%2Fgetstream",
        "/e/home/..",
    ] {
        let response = dash.get(path).await;
        assert_eq!(response.status(), StatusCode::BAD_REQUEST, "{path}");
        assert_eq!(error_code(response).await, "invalid_path", "{path}");
    }
}

#[tokio::test]
async fn engine_base_paths_are_joined() {
    let engine = fake_engine().await;
    let config = format!(
        "[[engine]]\nid = \"sub\"\nurl = \"http://{}/base/\"\n",
        engine.addr
    );
    let dash = dash_with(
        &config,
        &crate::upstream::default_tls(),
        Settings::default(),
    )
    .await;
    let echoed = json(dash.get("/e/sub/streams/ace/x:y?a=1").await).await;
    assert_eq!(echoed["path"], "/base/streams/ace/x:y");
    assert_eq!(echoed["query"], "a=1");
}

#[tokio::test]
async fn request_headers_are_filtered() {
    let engine = fake_engine().await;
    let dash = dash(&engine).await;
    let request = dash
        .request(Method::GET, "/e/home/streams")
        .header(header::COOKIE, "session=1")
        .header(header::AUTHORIZATION, "Bearer browser")
        .header(header::ORIGIN, dash.origin())
        .header(header::REFERER, format!("{}/streams", dash.origin()))
        .header("x-forwarded-for", "203.0.113.9")
        .header("x-forwarded-host", "evil.example")
        .header("forwarded", "for=203.0.113.9")
        .header(header::CONNECTION, "keep-alive, x-private")
        .header("x-private", "1")
        .header("proxy-authorization", "x")
        .header(header::ACCEPT, "application/json")
        .header(header::RANGE, "bytes=0-99")
        .body(Body::empty())
        .unwrap();
    let echoed = json(dash.send(request).await).await;
    let headers = echoed["headers"].as_object().unwrap();
    for gone in [
        "cookie",
        "authorization",
        "origin",
        "referer",
        "x-forwarded-host",
        "forwarded",
        "x-private",
        "proxy-authorization",
    ] {
        assert!(!headers.contains_key(gone), "{gone} leaked: {headers:?}");
    }
    assert_eq!(headers["host"], engine.addr.to_string());
    assert_eq!(headers["x-forwarded-for"], "127.0.0.1");
    assert_eq!(headers["x-forwarded-proto"], "http");
    assert_eq!(headers["accept"], "application/json");
    assert_eq!(headers["range"], "bytes=0-99");
}

#[tokio::test]
async fn the_engine_token_is_not_sent_yet() {
    let engine = fake_engine().await;
    let config = format!(
        "[[engine]]\nid = \"home\"\nurl = \"http://{}\"\ntoken = \"s3cret-token\"\n",
        engine.addr
    );
    let dash = dash_with(
        &config,
        &crate::upstream::default_tls(),
        Settings::default(),
    )
    .await;
    let echoed = json(dash.get("/e/home/streams").await).await;
    assert!(!echoed.to_string().contains("s3cret-token"));
    assert!(echoed["headers"].get("authorization").is_none());
}

#[tokio::test]
async fn response_headers_are_filtered() {
    let engine = fake_engine().await;
    let dash = dash(&engine).await;
    let response = dash.get("/e/home/engine/cookies").await;
    assert_eq!(response.status(), StatusCode::OK);
    let headers = response.headers();
    assert!(headers.get(header::SET_COOKIE).is_none());
    assert!(headers.get(header::ACCESS_CONTROL_ALLOW_ORIGIN).is_none());
    assert!(headers.get("x-hop").is_none());
    assert_eq!(headers["x-kept"], "1");
    // Engine content can never run as a page on the dashboard's origin.
    assert_eq!(headers[header::X_CONTENT_TYPE_OPTIONS], "nosniff");
    assert_eq!(
        headers[header::CONTENT_SECURITY_POLICY],
        "sandbox; default-src 'none'; media-src 'self'"
    );
}

#[tokio::test]
async fn methods_and_bodies_pass_through() {
    let engine = fake_engine().await;
    let dash = dash(&engine).await;
    for method in [Method::POST, Method::PUT, Method::DELETE] {
        let request = dash
            .request(method.clone(), "/e/home/cast/renderers/x/play")
            .header(header::ORIGIN, dash.origin())
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(r#"{"url":"x"}"#))
            .unwrap();
        let echoed = json(dash.send(request).await).await;
        assert_eq!(echoed["method"], method.as_str());
        assert_eq!(echoed["body_len"], 11);
        assert_eq!(echoed["headers"]["content-type"], "application/json");
    }
    let response = dash
        .send(
            dash.request(Method::HEAD, "/e/home/streams")
                .body(Body::empty())
                .unwrap(),
        )
        .await;
    assert_eq!(response.status(), StatusCode::OK);

    let response = dash
        .send(
            dash.request(Method::PATCH, "/e/home/streams")
                .body(Body::empty())
                .unwrap(),
        )
        .await;
    assert_eq!(response.status(), StatusCode::METHOD_NOT_ALLOWED);
    assert_eq!(
        response.headers()[header::ALLOW],
        "GET, HEAD, POST, PUT, DELETE"
    );
}

#[tokio::test]
async fn patch_is_forwarded_for_properties_only() {
    let engine = fake_engine().await;
    let dash = dash(&engine).await;
    let body = r#"{"set":{"engine.max_sessions":4},"if_revision":3}"#;
    let request = dash
        .request(Method::PATCH, "/e/home/properties")
        .header(header::ORIGIN, dash.origin())
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(body))
        .unwrap();
    let response = dash.send(request).await;
    assert_eq!(response.status(), StatusCode::OK);
    let echoed = json(response).await;
    assert_eq!(echoed["method"], "PATCH");
    assert_eq!(echoed["path"], "/properties");
    assert_eq!(echoed["body_len"], body.len());
    assert_eq!(echoed["headers"]["content-type"], "application/json");

    // Every other route, including the rest of the properties API, stays 405.
    for path in [
        "/e/home/properties/",
        "/e/home/properties/engine.max_sessions",
        "/e/home/properties/save",
        "/e/home/propertiesx",
        "/e/home/propertie%73",
        "/e/home/engine",
        "/e/home/streams/ace/x",
        "/e/properties",
        "/e/home/x/properties",
    ] {
        let response = dash
            .send(
                dash.request(Method::PATCH, path)
                    .header(header::ORIGIN, dash.origin())
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from("{}"))
                    .unwrap(),
            )
            .await;
        assert_eq!(response.status(), StatusCode::METHOD_NOT_ALLOWED, "{path}");
        assert_eq!(
            response.headers()[header::ALLOW],
            "GET, HEAD, POST, PUT, DELETE",
            "{path}"
        );
    }
    // Other methods outside the allowlist stay 405 on the properties route too.
    for method in [Method::OPTIONS, Method::TRACE, Method::CONNECT] {
        let response = dash
            .send(
                dash.request(method.clone(), "/e/home/properties")
                    .header(header::ORIGIN, dash.origin())
                    .body(Body::empty())
                    .unwrap(),
            )
            .await;
        assert_eq!(
            response.status(),
            StatusCode::METHOD_NOT_ALLOWED,
            "{method}"
        );
    }
}

/// A request body sent in pieces without a `Content-Length` (chunked).
struct Pieces(VecDeque<Bytes>);

impl hyper::body::Body for Pieces {
    type Data = Bytes;
    type Error = std::convert::Infallible;

    fn poll_frame(
        mut self: Pin<&mut Self>,
        _: &mut Context<'_>,
    ) -> Poll<Option<Result<Frame<Bytes>, Self::Error>>> {
        Poll::Ready(self.0.pop_front().map(|piece| Ok(Frame::data(piece))))
    }
}

fn pieces(total: usize) -> Body {
    let piece = Bytes::from(vec![7u8; 64 * 1024]);
    Body::new(Pieces(
        (0..total / piece.len()).map(|_| piece.clone()).collect(),
    ))
}

#[tokio::test]
async fn request_bodies_are_bounded_except_broadcast_ingest() {
    let engine = fake_engine().await;
    let dash = dash(&engine).await;
    let big = 2 * 1024 * 1024;

    // Declared too large: refused before the engine is contacted.
    let request = dash
        .request(Method::POST, "/e/home/cast/x")
        .header(header::ORIGIN, dash.origin())
        .body(Body::from(vec![0u8; big]))
        .unwrap();
    let response = dash.send(request).await;
    assert_eq!(response.status(), StatusCode::PAYLOAD_TOO_LARGE);
    assert_eq!(error_code(response).await, "body_too_large");

    // Streamed without a length: cut off at the limit.
    let request = dash
        .request(Method::PUT, "/e/home/broadcast/name/source")
        .header(header::ORIGIN, dash.origin())
        .body(pieces(big))
        .unwrap();
    let response = dash.send(request).await;
    assert_eq!(response.status(), StatusCode::PAYLOAD_TOO_LARGE);

    // Broadcast ingest streams through whatever its size.
    let request = dash
        .request(Method::PUT, "/e/home/broadcast/name")
        .header(header::ORIGIN, dash.origin())
        .body(pieces(big))
        .unwrap();
    let echoed = json(dash.send(request).await).await;
    assert_eq!(echoed["body_len"], big);
}

// ---------------------------------------------------------------------------------------------
// Streaming

#[tokio::test]
async fn slow_responses_arrive_incrementally() {
    let engine = fake_engine().await;
    let dash = dash(&engine).await;
    let started = Instant::now();
    let response = dash.get("/e/home/streams/slow").await;
    let mut body = response.into_body();
    let mut arrivals = Vec::new();
    while let Some(frame) = body.frame().await {
        if let Ok(data) = frame.unwrap().into_data() {
            arrivals.push((started.elapsed(), data));
        }
    }
    let text: Vec<u8> = arrivals.iter().flat_map(|(_, d)| d.to_vec()).collect();
    assert_eq!(text, b"chunk;chunk;chunk;");
    // The engine sends a chunk at 0, 300 and 600 ms: the first reaches the browser long before
    // the last is sent, so nothing waited for the whole body.
    assert!(arrivals[0].0 < Duration::from_millis(250), "{arrivals:?}");
    assert!(
        arrivals.last().unwrap().0 >= Duration::from_millis(550),
        "{arrivals:?}"
    );
    assert!(arrivals.len() >= 3, "{arrivals:?}");
}

#[tokio::test]
async fn sse_events_flush_one_by_one() {
    let engine = fake_engine().await;
    let dash = dash(&engine).await;
    let response = dash.get("/e/home/events").await;
    assert_eq!(
        response.headers()[header::CONTENT_TYPE],
        "text/event-stream"
    );
    let mut body = response.into_body();
    // Events come every 500 ms and the stream never ends: each one must arrive on its own.
    for _ in 0..2 {
        let frame = tokio::time::timeout(Duration::from_secs(2), body.frame())
            .await
            .expect("an event arrives without waiting for the stream to end")
            .unwrap()
            .unwrap();
        assert_eq!(frame.into_data().unwrap(), "event: tick\ndata: {}\n\n");
    }
}

#[tokio::test]
async fn browser_disconnect_closes_the_upstream() {
    let engine = fake_engine().await;
    let dash = dash(&engine).await;
    let mut browser = tokio::net::TcpStream::connect(dash.addr).await.unwrap();
    browser
        .write_all(
            format!(
                "GET /e/home/streams/forever HTTP/1.1\r\nHost: {}\r\n\r\n",
                dash.addr
            )
            .as_bytes(),
        )
        .await
        .unwrap();
    let mut buffer = vec![0u8; 16 * 1024];
    let mut read = 0;
    while read < 4 * TS_CHUNK {
        read += browser.read(&mut buffer).await.unwrap();
    }
    assert!(!engine.forever_dropped.load(Ordering::SeqCst));
    drop(browser);

    let deadline = Instant::now() + Duration::from_secs(5);
    while !engine.forever_dropped.load(Ordering::SeqCst) {
        assert!(
            Instant::now() < deadline,
            "the engine never saw the viewer leave"
        );
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
}

#[tokio::test]
async fn browser_disconnect_before_headers_cancels_the_upstream() {
    let engine = fake_engine().await;
    let dash = dash(&engine).await;
    let mut browser = tokio::net::TcpStream::connect(dash.addr).await.unwrap();
    browser
        .write_all(
            format!(
                "GET /e/home/streams/never HTTP/1.1\r\nHost: {}\r\n\r\n",
                dash.addr
            )
            .as_bytes(),
        )
        .await
        .unwrap();
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert!(!engine.never_dropped.load(Ordering::SeqCst));
    drop(browser);

    let deadline = Instant::now() + Duration::from_secs(5);
    while !engine.never_dropped.load(Ordering::SeqCst) {
        assert!(
            Instant::now() < deadline,
            "the engine request outlived the viewer"
        );
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
}

#[tokio::test]
async fn a_slow_reader_is_not_an_engine_stall() {
    let engine = fake_engine().await;
    let settings = Settings {
        idle_timeout: Duration::from_millis(300),
        ..Settings::default()
    };
    let dash = dash_settings(&engine, settings).await;
    let response = dash.get("/e/home/support/prompt").await;
    assert_eq!(response.status(), StatusCode::OK);
    let mut body = response.into_body();
    let first = body.frame().await.unwrap().unwrap().into_data().unwrap();
    // The browser pauses longer than the idle limit; the engine was never late.
    tokio::time::sleep(Duration::from_millis(900)).await;
    let rest = body
        .collect()
        .await
        .expect("backpressure is not a stall")
        .to_bytes();
    assert_eq!(first.len() + rest.len(), 8 * 256 * 1024);
}

/// Status code of `GET path` sent from the loopback address `from`.
async fn status_from(from: &str, dash: SocketAddr, path: &str) -> u16 {
    let socket = tokio::net::TcpSocket::new_v4().unwrap();
    socket.bind(format!("{from}:0").parse().unwrap()).unwrap();
    let mut stream = socket.connect(dash).await.unwrap();
    stream
        .write_all(
            format!("GET {path} HTTP/1.1\r\nHost: {dash}\r\nConnection: close\r\n\r\n").as_bytes(),
        )
        .await
        .unwrap();
    let mut head = [0u8; 12];
    stream.read_exact(&mut head).await.unwrap();
    std::str::from_utf8(&head[9..12]).unwrap().parse().unwrap()
}

#[tokio::test]
async fn per_client_connection_limit() {
    let engine = fake_engine().await;
    let settings = Settings {
        max_connections_per_client: 2,
        ..Settings::default()
    };
    let dash = dash_settings(&engine, settings).await;
    // One client holds its two slots with streams it never reads.
    let first = dash.get("/e/home/streams/forever").await;
    let second = dash.get("/e/home/streams/forever").await;
    assert_eq!(first.status(), StatusCode::OK);
    assert_eq!(second.status(), StatusCode::OK);
    let third = dash.get("/e/home/streams").await;
    assert_eq!(third.status(), StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(error_code(third).await, "too_many_connections");

    // Another client is unaffected.
    assert_eq!(
        status_from("127.0.0.2", dash.addr, "/e/home/streams").await,
        200
    );

    drop(first);
    let deadline = Instant::now() + Duration::from_secs(5);
    while status_from("127.0.0.1", dash.addr, "/e/home/streams").await != 200 {
        assert!(
            Instant::now() < deadline,
            "the client slot was never released"
        );
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    drop(second);
}

#[test]
fn settings_from_env() {
    assert_eq!(Settings::from_env(None, None).unwrap(), Settings::default());
    let settings = Settings::from_env(Some(" 64 "), Some("4")).unwrap();
    assert_eq!(settings.max_connections, 64);
    assert_eq!(settings.max_connections_per_client, 4);
    for bad in ["0", "-1", "x", "65537"] {
        assert!(Settings::from_env(Some(bad), None).is_err(), "{bad}");
        let err = Settings::from_env(None, Some(bad)).unwrap_err();
        assert!(err.contains(MAX_CONNECTIONS_PER_CLIENT_ENV), "{err}");
    }
}

#[tokio::test]
async fn connection_limit() {
    let engine = fake_engine().await;
    let settings = Settings {
        max_connections: 2,
        ..Settings::default()
    };
    let dash = dash_settings(&engine, settings).await;
    let first = dash.get("/e/home/streams/forever").await;
    let second = dash.get("/e/home/streams/forever").await;
    assert_eq!(first.status(), StatusCode::OK);
    assert_eq!(second.status(), StatusCode::OK);

    let third = dash.get("/e/home/streams").await;
    assert_eq!(third.status(), StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(third.headers()[header::RETRY_AFTER], "1");
    assert_eq!(error_code(third).await, "too_many_connections");
    // Non-proxy routes are not limited.
    assert_eq!(dash.get("/healthz").await.status(), StatusCode::OK);

    // A slot frees once a viewer leaves.
    drop(first);
    let deadline = Instant::now() + Duration::from_secs(5);
    loop {
        let response = dash.get("/e/home/streams").await;
        if response.status() == StatusCode::OK {
            break;
        }
        assert!(Instant::now() < deadline, "the slot was never released");
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    drop(second);
}

// ---------------------------------------------------------------------------------------------
// Redirects

#[tokio::test]
async fn same_engine_redirects_are_rewritten() {
    let engine = fake_engine().await;
    let dash = dash(&engine).await;
    let response = dash.get("/e/home/streams/redirect-same").await;
    assert_eq!(response.status(), StatusCode::FOUND);
    assert_eq!(
        response.headers()[header::LOCATION],
        "/e/home/origin-hls/tok/0.m3u8?x=1"
    );
    let response = dash.get("/e/home/streams/redirect-relative").await;
    assert_eq!(
        response.headers()[header::LOCATION],
        "/e/home/streams/seg/1.ts"
    );
}

#[tokio::test]
async fn external_redirects_are_refused() {
    let engine = fake_engine().await;
    let dash = dash(&engine).await;
    let response = dash.get("/e/home/streams/redirect-external").await;
    assert_eq!(response.status(), StatusCode::BAD_GATEWAY);
    assert!(response.headers().get(header::LOCATION).is_none());
    let text = json(response).await.to_string();
    assert!(text.contains("external_redirect"), "{text}");
    assert!(
        !text.contains("cdn.example"),
        "the target is not passed on: {text}"
    );
}

// ---------------------------------------------------------------------------------------------
// Guards

#[tokio::test]
async fn state_changing_requests_must_be_same_origin() {
    let engine = fake_engine().await;
    let dash = dash(&engine).await;
    let refused = [
        None,
        Some(("origin", "http://evil.example".to_owned())),
        Some(("origin", "null".to_owned())),
        Some(("sec-fetch-site", "cross-site".to_owned())),
    ];
    for (method, path) in [
        (Method::POST, "/e/home/streams/ace/x"),
        (Method::PUT, "/e/home/streams/ace/x"),
        (Method::DELETE, "/e/home/streams/ace/x"),
        (Method::PATCH, "/e/home/properties"),
    ] {
        for header in &refused {
            let mut request = dash.request(method.clone(), path);
            if let Some((name, value)) = header {
                request = request.header(*name, value);
            }
            let response = dash.send(request.body(Body::empty()).unwrap()).await;
            assert_eq!(
                response.status(),
                StatusCode::FORBIDDEN,
                "{method} {header:?}"
            );
            assert_eq!(error_code(response).await, "cross_origin");
        }
        for (name, value) in [
            ("origin", dash.origin()),
            ("sec-fetch-site", "same-origin".to_owned()),
        ] {
            let request = dash
                .request(method.clone(), path)
                .header(name, value)
                .body(Body::empty())
                .unwrap();
            assert_eq!(
                dash.send(request).await.status(),
                StatusCode::OK,
                "{method} {name}"
            );
        }
    }
    // Reads need no Origin.
    assert_eq!(dash.get("/e/home/streams").await.status(), StatusCode::OK);
}

#[tokio::test]
async fn host_guard_protects_the_proxy() {
    let engine = fake_engine().await;
    let dash = dash(&engine).await;
    for (host, status) in [
        ("attacker.example", StatusCode::FORBIDDEN),
        ("attacker.example:8080", StatusCode::FORBIDDEN),
        ("localhost:8080", StatusCode::OK),
        ("outpace-dash:8080", StatusCode::OK),
    ] {
        let request = dash
            .request(Method::GET, "/e/home/streams")
            .header(header::HOST, host)
            .body(Body::empty())
            .unwrap();
        assert_eq!(dash.send(request).await.status(), status, "{host}");
    }
}

// ---------------------------------------------------------------------------------------------
// Failures and timeouts

#[tokio::test]
async fn unreachable_engines_are_502() {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let closed = listener.local_addr().unwrap();
    drop(listener);
    let config = format!("[[engine]]\nid = \"down\"\nurl = \"http://{closed}\"\n");
    let dash = dash_with(
        &config,
        &crate::upstream::default_tls(),
        Settings::default(),
    )
    .await;
    let response = dash.get("/e/down/streams").await;
    assert_eq!(response.status(), StatusCode::BAD_GATEWAY);
    let body = json(response).await;
    assert_eq!(body["error"]["code"], "engine_unreachable");
    assert!(!body.to_string().contains(&closed.to_string()), "{body}");
}

#[tokio::test]
async fn api_timeouts_are_504_but_media_may_wait() {
    let engine = fake_engine().await;
    let settings = Settings {
        header_timeout: Duration::from_millis(300),
        idle_timeout: Duration::from_millis(300),
        ..Settings::default()
    };
    let dash = dash_settings(&engine, settings).await;
    let response = dash.get("/e/home/search/hang").await;
    assert_eq!(response.status(), StatusCode::GATEWAY_TIMEOUT);
    assert_eq!(error_code(response).await, "engine_timeout");

    // A stream start can take longer than the API header timeout.
    let response = dash.get("/e/home/streams/hang").await;
    assert_eq!(response.status(), StatusCode::OK);

    // A finite body that stalls is cut off instead of holding the slot forever.
    let response = dash.get("/e/home/support/stall").await;
    assert_eq!(response.status(), StatusCode::OK);
    let collected = tokio::time::timeout(Duration::from_secs(5), response.into_body().collect())
        .await
        .expect("the stalled body ends");
    assert!(
        collected.is_err(),
        "a truncated body is an error, not a short success"
    );
}

#[tokio::test]
async fn cast_play_may_outlast_the_api_timeout() {
    let engine = fake_engine().await;
    let dash = dash(&engine).await;
    // Open both keep-alive connections in real time: a paused clock could jump past the connect
    // timeout while a socket is still connecting.
    let response = dash.get("/e/home/healthz").await;
    response.into_body().collect().await.unwrap();
    tokio::time::pause();

    let send = async |method: Method, path: &str| {
        let request = dash
            .request(method, path)
            .header(header::ORIGIN, dash.origin())
            .body(Body::empty())
            .unwrap();
        let started = tokio::time::Instant::now();
        let response = dash.send(request).await;
        (response, started.elapsed().as_secs())
    };

    // The engine answers these after 40 s.
    let (response, waited) = send(Method::POST, "/e/home/cast/targets/tv/play").await;
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(waited, 40);
    response.into_body().collect().await.unwrap();

    // Any other API route, the rest of the cast API included, still ends at 30 s.
    let (response, waited) = send(Method::POST, "/e/home/cast/targets/tv/stop").await;
    assert_eq!(response.status(), StatusCode::GATEWAY_TIMEOUT);
    assert_eq!(waited, 30);
    assert_eq!(error_code(response).await, "engine_timeout");
}

#[tokio::test]
async fn cast_play_still_times_out() {
    let engine = fake_engine().await;
    let settings = Settings {
        cast_play_timeout: Duration::from_millis(300),
        ..Settings::default()
    };
    let dash = dash_settings(&engine, settings).await;
    let request = dash
        .request(Method::POST, "/e/home/cast/targets/tv/play")
        .header(header::ORIGIN, dash.origin())
        .body(Body::empty())
        .unwrap();
    let response = dash.send(request).await;
    assert_eq!(response.status(), StatusCode::GATEWAY_TIMEOUT);
    assert_eq!(error_code(response).await, "engine_timeout");
}

#[test]
fn only_the_exact_cast_play_route_waits_longer() {
    assert!(is_cast_play("/cast/targets/tv/play"));
    for other in [
        "/cast/targets",
        "/cast/targets/play",
        "/cast/targets//play",
        "/cast/targets/tv/stop",
        "/cast/targets/tv/x/play",
        "/cast/targets/tv/play/",
        "/search/tv/play",
    ] {
        assert!(!is_cast_play(other), "{other}");
    }
}

#[tokio::test]
async fn https_engines_work() {
    let router = Router::new().fallback(any(echo));
    let (addr, tls) = testutil::serve_tls(router).await;
    let config = format!(
        "[[engine]]\nid = \"tls\"\nurl = \"https://localhost:{}\"\n",
        addr.port()
    );
    let dash = dash_with(&config, &tls, Settings::default()).await;
    let response = dash.get("/e/tls/streams/ace/a:b~c?x=%2F").await;
    assert_eq!(response.status(), StatusCode::OK);
    let echoed = json(response).await;
    assert_eq!(echoed["path"], "/streams/ace/a:b~c");
    assert_eq!(echoed["query"], "x=%2F");
    assert_eq!(
        echoed["headers"]["host"],
        format!("localhost:{}", addr.port())
    );

    // The same engine without its certificate trusted is unreachable, not silently insecure.
    let dash = dash_with(
        &config,
        &crate::upstream::default_tls(),
        Settings::default(),
    )
    .await;
    let response = dash.get("/e/tls/streams").await;
    assert_eq!(response.status(), StatusCode::BAD_GATEWAY);
}

// ---------------------------------------------------------------------------------------------
// Measurement

/// Proxied versus direct throughput for a TS-like stream. Release mode, on demand:
/// `cargo test --release -p outpace-dash proxy_throughput_measurement -- --ignored --nocapture`
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "measurement; run in release with --ignored --nocapture"]
async fn proxy_throughput_measurement() {
    const TOTAL: u64 = 512 * 1024 * 1024;
    for chunk_size in [TS_CHUNK, 64 * 1024] {
        let count = TOTAL / chunk_size as u64;
        let chunk = Bytes::from(vec![0x47u8; chunk_size]);
        let router = Router::new().route(
            "/streams/bench",
            get(move || {
                let chunk = chunk.clone();
                async move { Body::new(ChunkBody::new(chunk, Some(count), None)) }
            }),
        );
        let engine_addr = testutil::serve(router).await;
        let config = format!("[[engine]]\nid = \"b\"\nurl = \"http://{engine_addr}\"\n");
        let dash = dash_with(
            &config,
            &crate::upstream::default_tls(),
            Settings::default(),
        )
        .await;

        let direct = format!("http://{engine_addr}/streams/bench");
        let proxied = format!("http://{}/e/b/streams/bench", dash.addr);
        for (label, url) in [
            ("direct", &direct),
            ("proxied", &proxied),
            ("direct", &direct),
            ("proxied", &proxied),
        ] {
            let started = Instant::now();
            let response = dash
                .client
                .request(Request::get(url.as_str()).body(Body::empty()).unwrap())
                .await
                .unwrap();
            let mut body = response.into_body();
            let (mut bytes, mut frames) = (0u64, 0u64);
            while let Some(frame) = body.frame().await {
                if let Ok(data) = frame.unwrap().into_data() {
                    bytes += data.len() as u64;
                    frames += 1;
                }
            }
            let elapsed = started.elapsed();
            assert_eq!(bytes, count * chunk_size as u64);
            eprintln!(
                "{label:>8} chunk {chunk_size:>6} B: {:>7.0} MiB/s, {:>6.0} ns per engine chunk, {frames} frames received",
                bytes as f64 / (1024.0 * 1024.0) / elapsed.as_secs_f64(),
                elapsed.as_nanos() as f64 / count as f64,
            );
        }
    }
}

#[test]
fn list_routes_admit_only_single_list_patches() {
    assert!(super::is_patch_route("/e/home/lists/0123456789abcdef"));
    for path in [
        "/e/home/lists",
        "/e/home/lists/../properties",
        "/e/home/lists/0123456789abcdef/refresh",
        "/e/home/channels",
    ] {
        assert!(!super::is_patch_route(path));
    }
}
