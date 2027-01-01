//! Merged feed tests against in-process fake engines on loopback. They run in real time with
//! millisecond settings: paused time does not mix with real sockets (the clock jumps while a task
//! waits on I/O). The backoff schedule itself is tested with no clock at all in `backoff.rs`.

use std::collections::VecDeque;
use std::convert::Infallible;
use std::net::SocketAddr;
use std::pin::Pin;
use std::sync::Arc;
use std::sync::atomic::{AtomicU16, Ordering};
use std::task::{Context, Poll};
use std::time::Duration;

use axum::Router;
use axum::body::{Body, Bytes};
use axum::extract::State;
use axum::http::{Method, Request, StatusCode, Uri, header};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use http_body_util::{BodyExt, Empty};
use hyper::body::{Frame, Incoming};
use hyper_util::client::legacy::Client;
use hyper_util::client::legacy::connect::HttpConnector;
use hyper_util::rt::TokioExecutor;
use serde_json::{Value, json};
use tokio::sync::mpsc;

use super::sse::{Event, Parser};
use super::streams::{Interest, Parsed};
use super::*;
use crate::app::{self, Services};
use crate::assets::MemoryAssets;
use crate::config::store::ConfigHandle;
use crate::config::{Config, parse_file};
use crate::engines::EnginesApi;
use crate::guard::HostGuard;
use crate::proxy::{self, Proxy};
use crate::testutil;

const HEX: &str = "0123456789abcdef0123456789abcdef01234567";
const WAIT: Duration = Duration::from_secs(5);

fn fast() -> Settings {
    Settings {
        heartbeat: Duration::from_secs(5),
        debounce: Duration::from_millis(50),
        settle_max: Duration::from_millis(200),
        stable_after: Duration::from_secs(2),
        backoff_base: Duration::from_millis(20),
        backoff_max: Duration::from_millis(200),
        unreachable_after: 2,
        connect_timeout: Duration::from_secs(1),
        header_timeout: Duration::from_secs(2),
        read_timeout: Duration::from_secs(5),
        poll_interval: Duration::from_millis(100),
        reprobe_interval: Duration::from_secs(3600),
        request_timeout: Duration::from_secs(1),
        switch_drain: Duration::from_millis(500),
        ..Settings::default()
    }
}

// ---------------------------------------------------------------------------------------------
// Fake engine

/// A response body fed by the test.
struct ChanBody(mpsc::UnboundedReceiver<Bytes>);

impl hyper::body::Body for ChanBody {
    type Data = Bytes;
    type Error = Infallible;
    fn poll_frame(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
    ) -> Poll<Option<Result<Frame<Bytes>, Infallible>>> {
        self.0
            .poll_recv(cx)
            .map(|chunk| chunk.map(|bytes| Ok(Frame::data(bytes))))
    }
}

/// One `/events` subscription the fake engine received.
struct Sub {
    query: Option<String>,
    tx: mpsc::UnboundedSender<Bytes>,
}

impl Sub {
    fn send(&self, id: u64, kind: &str, data: &str) {
        // A line break in `data` becomes a second `data:` line, as SSE writers do.
        let data = data.replace('\n', "\ndata: ");
        let frame = format!("id: {id}\nevent: {kind}\ndata: {data}\nretry: 3000\n\n");
        let _ = self.tx.send(Bytes::from(frame));
    }

    fn hello(&self, id: u64, streams: &[(&str, &str)]) {
        let streams: Vec<Value> = streams
            .iter()
            .map(|(network, id)| json!({"network": network, "id": id}))
            .collect();
        let data = json!({"interval_ms": 1000, "heartbeat_ms": 15000, "max_streams": 8,
                          "streams": streams});
        self.send(id, "hello", &data.to_string());
    }

    /// The requested `streams` value, or "" for none.
    fn streams(&self) -> String {
        self.query
            .as_deref()
            .and_then(|q| q.strip_prefix("streams="))
            .unwrap_or_default()
            .to_owned()
    }

    /// Resolves once the dashboard has dropped this subscription.
    async fn closed(&self) {
        tokio::time::timeout(WAIT, async {
            // Writing is what reveals a closed connection.
            while self.tx.send(Bytes::from_static(b": ping\n\n")).is_ok() {
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        })
        .await
        .expect("the dashboard kept the subscription open");
    }
}

#[derive(Clone)]
struct FakeState {
    subs: mpsc::UnboundedSender<Sub>,
    /// Status `/events` answers with; 200 streams.
    status: Arc<AtomicU16>,
}

struct FakeEngine {
    addr: SocketAddr,
    subs: mpsc::UnboundedReceiver<Sub>,
    status: Arc<AtomicU16>,
}

impl FakeEngine {
    async fn start() -> Self {
        let (tx, subs) = mpsc::unbounded_channel();
        let status = Arc::new(AtomicU16::new(200));
        let state = FakeState {
            subs: tx,
            status: status.clone(),
        };
        let stream_status = json!({"phase": "playing", "peers": 3}).to_string();
        let peers = json!({"peers": [{"address": "192.0.2.9:8621"}]}).to_string();
        let router = Router::new()
            .route("/events", get(fake_events))
            .route(
                "/streams",
                get(|| async { json_body(json!({"streams": [{"network": "ace", "id": format!("cid:{HEX}"), "clients": 1}]})) }),
            )
            .route(
                "/engine",
                get(|| async { json_body(json!({"version": "1.5.0", "sessions": {"active_sessions": 1, "viewers": 1}})) }),
            )
            .route(
                &format!("/streams/ace/cid:{HEX}/status"),
                get(move || async move { json_body(serde_json::from_str(&stream_status).unwrap()) }),
            )
            .route(
                &format!("/streams/ace/cid:{HEX}/peers"),
                get(move || async move { json_body(serde_json::from_str(&peers).unwrap()) }),
            )
            .with_state(state);
        Self {
            addr: testutil::serve(router).await,
            subs,
            status,
        }
    }

    fn url(&self) -> String {
        format!("http://{}", self.addr)
    }

    async fn sub(&mut self) -> Sub {
        tokio::time::timeout(WAIT, self.subs.recv())
            .await
            .expect("no subscription arrived")
            .unwrap()
    }

    /// No new subscription arrives within `wait`.
    async fn no_sub(&mut self, wait: Duration) {
        if let Ok(Some(sub)) = tokio::time::timeout(wait, self.subs.recv()).await {
            panic!("unexpected subscription {:?}", sub.query);
        }
    }
}

fn json_body(value: Value) -> Response {
    (
        [(header::CONTENT_TYPE, "application/json")],
        value.to_string(),
    )
        .into_response()
}

async fn fake_events(State(state): State<FakeState>, uri: Uri) -> Response {
    let status = state.status.load(Ordering::SeqCst);
    if status != 200 {
        return StatusCode::from_u16(status).unwrap().into_response();
    }
    let (tx, rx) = mpsc::unbounded_channel();
    let _ = state.subs.send(Sub {
        query: uri.query().map(str::to_owned),
        tx,
    });
    let mut response = Response::new(Body::new(ChanBody(rx)));
    response
        .headers_mut()
        .insert(header::CONTENT_TYPE, "text/event-stream".parse().unwrap());
    response
}

// ---------------------------------------------------------------------------------------------
// Dashboard and browser

fn config_for(engines: &[(&str, String)]) -> Config {
    let text: String = engines
        .iter()
        .map(|(id, url)| format!("[[engine]]\nid = \"{id}\"\nurl = \"{url}\"\n"))
        .collect();
    parse_file(&text).unwrap()
}

struct Dash {
    addr: SocketAddr,
    hub: Arc<Hub>,
}

async fn dash(config: ConfigHandle, settings: Settings) -> Dash {
    let tls = crate::upstream::default_tls();
    let hub = Hub::new(config.clone(), &tls, settings);
    let router = app::router(Services {
        assets: Arc::new(MemoryAssets::default()),
        engines: Arc::new(EnginesApi::new(config.clone(), &tls)),
        proxy: Proxy::new(config.clone(), &tls, proxy::Settings::default()),
        events: hub.clone(),
        history: crate::history::History::unavailable("test".to_owned()),
        addresses: crate::addresses::Addresses::new(config, Err("test".to_owned())),
        geoip: crate::geoip::GeoIp::unavailable("test".to_owned()),
        host_guard: HostGuard::from_env(None, None).unwrap(),
    });
    Dash {
        addr: testutil::serve(router).await,
        hub,
    }
}

async fn dash_fixed(engines: &[(&str, String)], settings: Settings) -> Dash {
    dash(ConfigHandle::fixed(config_for(engines)), settings).await
}

async fn request(addr: SocketAddr, method: Method, path: &str) -> Response<Incoming> {
    let client: Client<HttpConnector, Empty<Bytes>> =
        Client::builder(TokioExecutor::new()).build_http();
    let request = Request::builder()
        .method(method)
        .uri(format!("http://{addr}{path}"))
        .body(Empty::new())
        .unwrap();
    client.request(request).await.unwrap()
}

/// A browser reading `/api/events`.
struct Browser {
    body: Incoming,
    parser: Parser,
    queue: VecDeque<Event>,
}

impl Browser {
    async fn open(dash: &Dash, query: &str) -> Self {
        let response = request(dash.addr, Method::GET, &format!("/api/events{query}")).await;
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(
            response.headers()[header::CONTENT_TYPE],
            "text/event-stream"
        );
        assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
        Self {
            body: response.into_body(),
            parser: Parser::new(1 << 24),
            queue: VecDeque::new(),
        }
    }

    async fn try_next(&mut self, wait: Duration) -> Option<Event> {
        tokio::time::timeout(wait, async {
            loop {
                if let Some(event) = self.queue.pop_front() {
                    return Some(event);
                }
                let frame = self.body.frame().await?.ok()?;
                if let Ok(data) = frame.into_data() {
                    let queue = &mut self.queue;
                    self.parser
                        .feed(&data, &mut |e| queue.push_back(e))
                        .unwrap();
                }
            }
        })
        .await
        .ok()
        .flatten()
    }

    async fn next(&mut self) -> Event {
        self.try_next(WAIT).await.expect("feed ended or went quiet")
    }

    /// The next event of `kind`, skipping others.
    async fn next_of(&mut self, kind: &str) -> (Event, Value) {
        loop {
            let event = self.next().await;
            if event.kind == kind {
                let value = serde_json::from_slice(&event.data).unwrap();
                return (event, value);
            }
        }
    }

    /// The next `engine_status` for `engine` with `state`.
    async fn status(&mut self, engine: &str, state: &str) -> Value {
        loop {
            let (_, value) = self.next_of("engine_status").await;
            if value["engine"] == engine && value["data"]["state"] == state {
                return value;
            }
        }
    }
}

async fn eventually(what: &str, mut check: impl FnMut() -> bool) {
    tokio::time::timeout(WAIT, async {
        while !check() {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .unwrap_or_else(|_| panic!("timed out waiting for {what}"));
}

// ---------------------------------------------------------------------------------------------
// Tests

#[tokio::test]
async fn tags_every_message_and_keeps_merge_order() {
    let mut a = FakeEngine::start().await;
    let mut b = FakeEngine::start().await;
    let dash = dash_fixed(&[("a", a.url()), ("b", b.url())], fast()).await;
    let mut browser = Browser::open(&dash, "").await;

    let (hello, value) = browser.next_of("feed_hello").await;
    assert_eq!(hello.id, Some(1));
    let engines: Vec<&str> = value["engines"]
        .as_array()
        .unwrap()
        .iter()
        .map(|e| e["engine"].as_str().unwrap())
        .collect();
    assert_eq!(engines, ["a", "b"]);

    let sub_a = a.sub().await;
    let sub_b = b.sub().await;
    assert_eq!(sub_a.query, None);
    sub_a.hello(10, &[]);
    sub_b.hello(500, &[]);
    browser.status("a", "connected").await;
    browser.status("b", "connected").await;

    // Interleave the engines; each message is delivered before the next is sent.
    let mut last_id = 0;
    for (i, (sub, engine)) in [(&sub_a, "a"), (&sub_b, "b"), (&sub_a, "a"), (&sub_b, "b")]
        .into_iter()
        .enumerate()
    {
        let data = json!({"engine": {"viewers": i}, "streams": []}).to_string();
        sub.send(20 + i as u64, "snapshot", &data);
        let (event, value) = browser.next_of("snapshot").await;
        assert_eq!(value["engine"], engine);
        assert_eq!(value["data"]["engine"]["viewers"], i);
        assert!(value.get("source").is_none());
        let id = event.id.unwrap();
        assert!(id > last_id, "{id} after {last_id}");
        last_id = id;
    }

    // Discrete events pass through with their type; a multi-line data payload stays one line.
    sub_b.send(
        600,
        "stream_stopped",
        &format!(
            "{{\"network\":\"ace\",\n\"id\":\"cid:{HEX}\",\"reason\":\"idle\",\"error\":null}}"
        ),
    );
    let (_, value) = browser.next_of("stream_stopped").await;
    assert_eq!(value["engine"], "b");
    assert_eq!(value["data"]["reason"], "idle");
    // Invalid JSON and odd event names are dropped, not passed on.
    sub_a.send(30, "stream_started", "{not json");
    sub_a.send(31, "bad kind", "{}");
    sub_a.send(32, "stream_started", r#"{"network":"ace","id":"x"}"#);
    let event = browser.next().await;
    assert_eq!(event.kind, "stream_started");
    let value: Value = serde_json::from_slice(&event.data).unwrap();
    assert_eq!(value["data"]["id"], "x");
}

#[tokio::test]
async fn stream_detail_reaches_only_interested_browsers() {
    let mut engine = FakeEngine::start().await;
    let dash = dash_fixed(&[("home", engine.url())], fast()).await;
    let mut watcher = Browser::open(&dash, &format!("?streams=home:ace:{HEX}")).await;
    let (_, hello) = watcher.next_of("feed_hello").await;
    assert_eq!(
        hello["streams"],
        json!([{"engine": "home", "stream": format!("ace:{HEX}"), "followed": true}])
    );
    // The engine is asked for the id as it spells it.
    let sub = engine.sub().await;
    assert_eq!(sub.streams(), format!("ace:cid:{HEX}"));
    let mut other = Browser::open(&dash, "").await;
    other.next_of("feed_hello").await;
    // Another spelling of the same stream shares the upstream entry: no re-subscription.
    let upper = format!("ace:cid:{}", HEX.to_ascii_uppercase());
    let mut shouting = Browser::open(&dash, &format!("?streams=home:{upper}")).await;
    let (_, hello) = shouting.next_of("feed_hello").await;
    assert_eq!(hello["streams"][0]["followed"], true);
    engine.no_sub(Duration::from_millis(150)).await;

    // Each browser gets the detail under its own spelling.
    sub.hello(1, &[("ace", &format!("cid:{HEX}"))]);
    let normalized = format!("cid:{HEX}");
    sub.send(
        2,
        "stream",
        &json!({"network": "ace", "id": normalized, "status": null, "peers": []}).to_string(),
    );
    sub.send(
        3,
        "peer_joined",
        &json!({"network": "ace", "id": normalized, "peer": {}}).to_string(),
    );
    sub.send(4, "snapshot", r#"{"engine":{},"streams":[]}"#);

    let (_, value) = watcher.next_of("stream").await;
    assert_eq!(value["stream"], format!("ace:{HEX}"));
    assert_eq!(value["data"]["id"], normalized);
    let (_, value) = watcher.next_of("peer_joined").await;
    assert_eq!(value["stream"], format!("ace:{HEX}"));
    watcher.next_of("snapshot").await;
    let (_, value) = shouting.next_of("stream").await;
    assert_eq!(value["stream"], upper);
    assert_eq!(value["data"]["id"], normalized);
    let (_, value) = shouting.next_of("peer_joined").await;
    assert_eq!(value["stream"], upper);

    // The other browser gets the snapshot but none of the stream detail before it.
    loop {
        let event = other.next().await;
        assert!(
            event.kind != "stream" && event.kind != "peer_joined",
            "{}",
            event.kind
        );
        if event.kind == "snapshot" {
            break;
        }
    }
}

#[tokio::test]
async fn union_changes_resubscribe_without_losing_events() {
    let mut engine = FakeEngine::start().await;
    let dash = dash_fixed(&[("home", engine.url())], fast()).await;
    let mut first = Browser::open(&dash, "?streams=home:ace:one").await;
    let old = engine.sub().await;
    assert_eq!(old.streams(), "ace:one");
    old.hello(10, &[("ace", "one")]);
    first.status("home", "connected").await;

    // A second browser adds a stream: one re-subscription for the union, after the debounce.
    let mut second = Browser::open(&dash, "?streams=home:ace:two,home:ace:one").await;
    let (_, hello) = second.next_of("feed_hello").await;
    assert_eq!(hello["streams"][0]["followed"], true);
    let new = engine.sub().await;
    assert_eq!(new.streams(), "ace:one,ace:two");
    let (_, streams) = first.next_of("engine_streams").await;
    assert_eq!(streams["data"]["streams"], json!(["ace:one", "ace:two"]));

    // The old feed is read until it reaches the new feed's starting id.
    new.hello(100, &[("ace", "one"), ("ace", "two")]);
    old.send(99, "stream_started", r#"{"network":"ace","id":"before"}"#);
    old.send(
        100,
        "stream_started",
        r#"{"network":"ace","id":"duplicate"}"#,
    );
    new.send(101, "stream_started", r#"{"network":"ace","id":"after"}"#);
    let mut seen = Vec::new();
    while seen.len() < 2 {
        let (_, value) = first.next_of("stream_started").await;
        seen.push(value["data"]["id"].as_str().unwrap().to_owned());
    }
    assert_eq!(seen, ["before", "after"]);
    old.closed().await;

    // Both browsers' streams are detailed on the new feed.
    new.send(
        102,
        "stream",
        r#"{"network":"ace","id":"two","status":null,"peers":[]}"#,
    );
    let (_, value) = second.next_of("stream").await;
    assert_eq!(value["stream"], "ace:two");

    // Leaving shrinks the union again.
    drop(second);
    let shrunk = engine.sub().await;
    assert_eq!(shrunk.streams(), "ace:one");
    shrunk.hello(200, &[("ace", "one")]);
    new.closed().await;
}

#[tokio::test]
async fn resubscribing_without_a_hello_id_switches_at_once() {
    let mut engine = FakeEngine::start().await;
    let settings = Settings {
        switch_drain: Duration::from_secs(3),
        ..fast()
    };
    let dash = dash_fixed(&[("home", engine.url())], settings).await;
    let mut first = Browser::open(&dash, "?streams=home:ace:one").await;
    let old = engine.sub().await;
    old.hello(10, &[("ace", "one")]);
    first.status("home", "connected").await;

    let _second = Browser::open(&dash, "?streams=home:ace:two").await;
    let new = engine.sub().await;
    assert_eq!(new.streams(), "ace:one,ace:two");
    // A hello without an id gives no point to read the old feed up to, so the old feed must
    // not be drained (its events would overlap the new feed's) until `switch_drain` runs out.
    let hello = json!({"interval_ms": 1000, "heartbeat_ms": 15000, "max_streams": 8,
                       "streams": [{"network": "ace", "id": "one"}, {"network": "ace", "id": "two"}]});
    let _ = new
        .tx
        .send(Bytes::from(format!("event: hello\ndata: {hello}\n\n")));
    new.send(101, "stream_started", r#"{"network":"ace","id":"after"}"#);
    let (_, value) =
        tokio::time::timeout(Duration::from_millis(1500), first.next_of("stream_started"))
            .await
            .expect("the new feed's events waited for the old feed's drain");
    assert_eq!(value["data"]["id"], "after");
    old.closed().await;
}

#[tokio::test]
async fn union_is_capped_at_the_engines_limit() {
    let mut engine = FakeEngine::start().await;
    let dash = dash_fixed(&[("home", engine.url())], fast()).await;
    let mut browser = Browser::open(&dash, "?streams=home:ace:1,home:ace:2,home:ace:3").await;
    let sub = engine.sub().await;
    assert_eq!(sub.streams(), "ace:1,ace:2,ace:3");
    // This engine allows two: the first two requested are kept.
    sub.send(
        1,
        "hello",
        r#"{"max_streams":2,"streams":[{"network":"ace","id":"1"},{"network":"ace","id":"2"},{"network":"ace","id":"3"}]}"#,
    );
    let (_, value) = browser.next_of("engine_streams").await;
    assert_eq!(value["data"]["streams"], json!(["ace:1", "ace:2"]));
    let capped = engine.sub().await;
    assert_eq!(capped.streams(), "ace:1,ace:2");
}

#[tokio::test]
async fn reconnects_with_backoff_and_reports_state() {
    let mut engine = FakeEngine::start().await;
    let dash = dash_fixed(&[("home", engine.url())], fast()).await;
    let mut browser = Browser::open(&dash, "").await;
    let sub = engine.sub().await;
    sub.hello(1, &[]);
    browser.status("home", "connected").await;

    // The engine ends the feed: reconnecting, then a fresh subscription.
    drop(sub);
    let status = browser.status("home", "reconnecting").await;
    let retry = status["data"]["retry_ms"].as_u64().unwrap();
    assert!((10..=20).contains(&retry), "{retry}");
    assert_eq!(status["data"]["mode"], "sse");
    let sub = engine.sub().await;
    sub.hello(2, &[]);
    browser.status("home", "connected").await;

    // A lagged notice from the engine also means reconnect, and is not passed on. The feed
    // did not stay up for `stable_after`, so this is the second failure in a row.
    sub.send(3, "lagged", r#"{"reason":"slow_consumer"}"#);
    browser.status("home", "unreachable").await;
    engine.sub().await;
}

#[tokio::test]
async fn unreachable_engine_does_not_affect_others() {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let closed = format!("http://{}", listener.local_addr().unwrap());
    drop(listener);
    let mut up = FakeEngine::start().await;
    let dash = dash_fixed(&[("dead", closed), ("up", up.url())], fast()).await;
    let mut browser = Browser::open(&dash, "").await;
    let first = browser.status("dead", "reconnecting").await;
    assert!(first["data"]["error"].as_str().unwrap().len() > 3);
    let unreachable = browser.status("dead", "unreachable").await;
    // Backoff grows: the second delay is drawn from [20, 40] ms.
    let retry = unreachable["data"]["retry_ms"].as_u64().unwrap();
    assert!((20..=40).contains(&retry), "{retry}");

    let sub = up.sub().await;
    sub.hello(1, &[]);
    sub.send(2, "snapshot", r#"{"engine":{},"streams":[]}"#);
    let (_, value) = browser.next_of("snapshot").await;
    assert_eq!(value["engine"], "up");
}

#[tokio::test]
async fn engines_without_events_are_polled() {
    let mut engine = FakeEngine::start().await;
    engine.status.store(404, Ordering::SeqCst);
    let dash = dash_fixed(&[("old", engine.url())], fast()).await;
    let mut browser = Browser::open(&dash, &format!("?streams=old:ace:{HEX}")).await;
    let status = browser.status("old", "unsupported").await;
    assert_eq!(status["data"]["mode"], "poll");

    let (_, snapshot) = browser.next_of("snapshot").await;
    assert_eq!(snapshot["engine"], "old");
    assert_eq!(snapshot["source"], "poll");
    assert_eq!(snapshot["data"]["engine"]["viewers"], 1);
    assert_eq!(snapshot["data"]["streams"][0]["clients"], 1);

    let (_, stream) = browser.next_of("stream").await;
    assert_eq!(stream["stream"], format!("ace:{HEX}"));
    assert_eq!(stream["source"], "poll");
    assert_eq!(stream["data"]["status"]["phase"], "playing");
    assert_eq!(stream["data"]["peers"][0]["address"], "192.0.2.9:8621");

    // Polls repeat at the interval, and no feed was opened.
    browser.next_of("snapshot").await;
    engine.no_sub(Duration::from_millis(100)).await;

    // A newly joined browser gets the last polled snapshot at once.
    let mut late = Browser::open(&dash, "").await;
    late.next_of("feed_hello").await;
    assert_eq!(late.next().await.kind, "snapshot", "replayed snapshot");
}

#[tokio::test]
async fn poll_mode_switches_back_when_events_appears() {
    let mut engine = FakeEngine::start().await;
    engine.status.store(404, Ordering::SeqCst);
    let settings = Settings {
        reprobe_interval: Duration::from_millis(150),
        ..fast()
    };
    let dash = dash_fixed(&[("home", engine.url())], settings).await;
    let mut browser = Browser::open(&dash, "").await;
    browser.status("home", "unsupported").await;
    engine.status.store(200, Ordering::SeqCst);
    // The probe opens (and drops) one feed, then the task subscribes for real.
    engine.sub().await;
    let sub = engine.sub().await;
    sub.hello(1, &[]);
    let status = browser.status("home", "connected").await;
    assert_eq!(status["data"]["mode"], "sse");
}

#[tokio::test]
async fn slow_browsers_are_dropped_with_lagged() {
    let mut engine = FakeEngine::start().await;
    let dash = dash_fixed(&[("home", engine.url())], fast()).await;
    // A browser whose body is never read: its queue fills up.
    let mut feed = dash.hub.join(Parsed::default()).unwrap();
    let mut reader = Browser::open(&dash, "").await;
    let sub = engine.sub().await;
    sub.hello(1, &[]);
    let queue = dash.hub.settings.queue;
    for i in 0..(queue as u64 + 10) {
        sub.send(2 + i, "stream_started", r#"{"network":"ace","id":"x"}"#);
    }
    eventually("the slow browser to be dropped", || {
        dash.hub.browsers() == 1
    })
    .await;

    // What was queued is still delivered, then `lagged`, then the end.
    let mut last = None;
    let mut count = 0;
    while let Some(frame) = feed.frame().await {
        let bytes = frame.unwrap().into_data().unwrap();
        last = Some(String::from_utf8(bytes.to_vec()).unwrap());
        count += 1;
    }
    assert_eq!(count, queue + 1);
    let last = last.unwrap();
    assert!(last.contains("event: lagged\n"), "{last}");
    assert!(
        last.contains(r#"data: {"reason":"slow_consumer"}"#),
        "{last}"
    );

    // A browser that keeps reading is unaffected.
    for _ in 0..(queue + 10) {
        reader.next_of("stream_started").await;
    }
}

#[tokio::test]
async fn idle_dashboard_disconnects_from_engines() {
    let mut engine = FakeEngine::start().await;
    let settings = Settings {
        idle_grace: Duration::from_millis(200),
        ..fast()
    };
    let dash = dash_fixed(&[("home", engine.url())], settings).await;
    assert_eq!(dash.hub.engine_tasks(), 0, "nothing runs before a browser");
    let browser = Browser::open(&dash, "").await;
    let sub = engine.sub().await;
    sub.hello(1, &[]);
    drop(browser);
    eventually("the browser to leave", || dash.hub.browsers() == 0).await;
    // Still subscribed within the grace period.
    tokio::time::sleep(Duration::from_millis(50)).await;
    assert_eq!(dash.hub.engine_tasks(), 1);
    sub.closed().await;
    assert_eq!(dash.hub.engine_tasks(), 0);

    // A browser coming back starts again.
    let mut browser = Browser::open(&dash, "").await;
    let sub = engine.sub().await;
    sub.hello(5, &[]);
    browser.status("home", "connected").await;
}

#[tokio::test]
async fn config_reload_adds_and_removes_engines() {
    let mut a = FakeEngine::start().await;
    let mut b = FakeEngine::start().await;
    let (tx, config) = ConfigHandle::for_test(config_for(&[("a", a.url())]));
    let dash = dash(config.clone(), fast()).await;
    let mut browser = Browser::open(&dash, "").await;
    let sub_a = a.sub().await;
    sub_a.hello(1, &[]);
    browser.status("a", "connected").await;

    let next = |engines: &[(&str, String)], generation| {
        let current = config.snapshot();
        Arc::new(crate::config::store::Snapshot {
            generation,
            config: Arc::new(config_for(engines)),
            path: current.path.clone(),
            loaded_at_ms: current.loaded_at_ms,
            error: None,
        })
    };
    tx.send_replace(next(&[("a", a.url()), ("b", b.url())], 2));
    let status = browser.status("b", "connecting").await;
    assert_eq!(status["data"]["mode"], "sse");
    let sub_b = b.sub().await;
    sub_b.hello(1, &[]);
    browser.status("b", "connected").await;
    a.no_sub(Duration::from_millis(100)).await;

    tx.send_replace(next(&[("b", b.url())], 3));
    let (_, removed) = browser.next_of("engine_removed").await;
    assert_eq!(removed["engine"], "a");
    sub_a.closed().await;
    assert_eq!(dash.hub.engine_tasks(), 1);

    // A changed URL under the same id restarts that engine's subscription.
    tx.send_replace(next(&[("b", a.url())], 4));
    browser.status("b", "connecting").await;
    sub_b.closed().await;
    a.sub().await;
}

#[tokio::test]
async fn route_checks() {
    let dash = dash_fixed(
        &[],
        Settings {
            max_subscribers: 1,
            ..fast()
        },
    )
    .await;
    for method in [Method::HEAD, Method::POST, Method::DELETE] {
        let response = request(dash.addr, method.clone(), "/api/events").await;
        assert_eq!(
            response.status(),
            StatusCode::METHOD_NOT_ALLOWED,
            "{method}"
        );
        assert_eq!(response.headers()[header::ALLOW], "GET");
    }
    // Invalid entries are ignored and reported, never a reason to refuse the feed.
    let mut browser = Browser::open(&dash, "?streams=nope,home:ace:cid:12,home:ace:fine").await;
    let (_, hello) = browser.next_of("feed_hello").await;
    assert_eq!(
        hello["ignored"],
        json!([
            {"entry": "nope", "reason": "invalid"},
            {"entry": "home:ace:cid:12", "reason": "invalid"},
        ])
    );
    assert_eq!(hello["streams"][0]["stream"], "ace:fine");
    drop(browser);
    eventually("the slot to free", || dash.hub.browsers() == 0).await;

    let browser = Browser::open(&dash, "").await;
    let response = request(dash.addr, Method::GET, "/api/events").await;
    assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(response.headers()[header::RETRY_AFTER], "5");
    drop(browser);
    eventually("the slot to free", || dash.hub.browsers() == 0).await;

    let mut browser = Browser::open(&dash, "").await;
    browser.next_of("feed_hello").await;
    dash.hub.shutdown();
    assert!(
        browser.try_next(WAIT).await.is_none(),
        "feed ends at shutdown"
    );
    let response = request(dash.addr, Method::GET, "/api/events").await;
    assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
}

#[tokio::test]
async fn heartbeats_keep_quiet_feeds_alive() {
    let dash = dash_fixed(
        &[],
        Settings {
            heartbeat: Duration::from_millis(50),
            ..fast()
        },
    )
    .await;
    let response = request(dash.addr, Method::GET, "/api/events").await;
    let mut body = response.into_body();
    let mut text = String::new();
    while !text.contains(": keep-alive\n\n") {
        let frame = tokio::time::timeout(WAIT, body.frame())
            .await
            .unwrap()
            .unwrap()
            .unwrap();
        text.push_str(std::str::from_utf8(&frame.into_data().unwrap()).unwrap());
    }
    assert!(
        text.starts_with("id: 1\nevent: feed_hello\ndata: {"),
        "{text}"
    );
    assert!(text.contains("\nretry: 3000\n\n"));
    let _ = Interest {
        engine: Arc::from("x"),
        key: Arc::from("y"),
        normalized: Arc::from("y"),
    };
}

#[tokio::test]
async fn backoff_survives_feeds_that_fail_right_after_hello() {
    let mut engine = FakeEngine::start().await;
    let dash = dash_fixed(&[("home", engine.url())], fast()).await;
    let mut browser = Browser::open(&dash, "").await;
    // Each feed says hello and then drops the dashboard with `lagged`: the delay keeps growing
    // (backoff 20 ms doubling: drawn from [10, 20], [20, 40], [40, 80]).
    let mut retries = Vec::new();
    for i in 0..3 {
        let sub = engine.sub().await;
        sub.hello(10 * i + 1, &[]);
        browser.status("home", "connected").await;
        sub.send(10 * i + 2, "lagged", r#"{"reason":"slow_consumer"}"#);
        let status = loop {
            let (_, value) = browser.next_of("engine_status").await;
            if value["engine"] == "home" && value["data"]["state"] != "connected" {
                break value;
            }
        };
        retries.push(status["data"]["retry_ms"].as_u64().unwrap());
    }
    assert!(retries[0] <= 20, "{retries:?}");
    assert!(retries[2] >= 40, "{retries:?}");
    engine.sub().await;
}

#[tokio::test]
async fn churning_stream_lists_still_resubscribe() {
    let mut engine = FakeEngine::start().await;
    let dash = dash_fixed(&[("home", engine.url())], fast()).await;
    let mut first = Browser::open(&dash, "?streams=home:ace:one").await;
    let old = engine.sub().await;
    old.hello(10, &[("ace", "one")]);
    first.status("home", "connected").await;
    let _second = Browser::open(&dash, "?streams=home:ace:two").await;

    // A third browser comes and goes faster than the debounce, for much longer than settle_max.
    let churn = {
        let addr = dash.addr;
        tokio::spawn(async move {
            loop {
                let response =
                    request(addr, Method::GET, "/api/events?streams=home:ace:three").await;
                tokio::time::sleep(Duration::from_millis(20)).await;
                drop(response);
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        })
    };
    // Re-subscribed within settle_max (200 ms) plus slack, although the list never settles.
    let new = tokio::time::timeout(Duration::from_millis(1500), engine.sub())
        .await
        .expect("the re-subscription starved");
    assert!(
        new.streams().starts_with("ace:one,ace:two"),
        "{}",
        new.streams()
    );
    // The open under way is not cancelled by later changes: its hello completes the switch.
    tokio::time::sleep(Duration::from_millis(100)).await;
    let keys = new.streams();
    let ids: Vec<(&str, &str)> = keys
        .split(',')
        .map(|k| k.split_once(':').unwrap())
        .collect();
    new.hello(100, &ids);
    old.closed().await;
    churn.abort();
}

#[tokio::test]
async fn stale_snapshots_are_not_replayed() {
    let mut engine = FakeEngine::start().await;
    let dash = dash_fixed(&[("home", engine.url())], fast()).await;
    let mut browser = Browser::open(&dash, "").await;
    let sub = engine.sub().await;
    sub.hello(1, &[]);
    sub.send(2, "snapshot", r#"{"engine":{},"streams":[]}"#);
    browser.next_of("snapshot").await;
    let mut late = Browser::open(&dash, "").await;
    late.next_of("feed_hello").await;
    assert_eq!(
        late.next().await.kind,
        "snapshot",
        "replayed while connected"
    );

    // The engine goes away: a browser joining now gets no snapshot from before.
    engine.status.store(503, Ordering::SeqCst);
    drop(sub);
    browser.status("home", "reconnecting").await;
    let mut later = Browser::open(&dash, "").await;
    later.next_of("feed_hello").await;
    if let Some(event) = later.try_next(Duration::from_millis(100)).await {
        assert_ne!(event.kind, "snapshot");
    }
}

#[tokio::test]
async fn browser_queues_are_bounded_in_bytes() {
    let mut engine = FakeEngine::start().await;
    let settings = Settings {
        queue_bytes: 64 * 1024,
        ..fast()
    };
    let dash = dash_fixed(&[("home", engine.url())], settings).await;
    let mut feed = dash.hub.join(Parsed::default()).unwrap();
    let sub = engine.sub().await;
    sub.hello(1, &[]);
    // Far fewer messages than the queue's length, but more bytes than its byte bound.
    let big = format!(r#"{{"network":"ace","id":"{}"}}"#, "x".repeat(16 * 1024));
    for i in 0..8 {
        sub.send(2 + i, "stream_started", &big);
    }
    eventually("the browser to be dropped", || dash.hub.browsers() == 0).await;
    let mut last = String::new();
    let mut bytes = 0;
    while let Some(frame) = feed.frame().await {
        let data = frame.unwrap().into_data().unwrap();
        bytes += data.len();
        last = String::from_utf8(data.to_vec()).unwrap();
    }
    assert!(last.contains("event: lagged\n"), "{last}");
    assert!(bytes <= 64 * 1024 + 1024, "{bytes}");
}

#[tokio::test]
async fn token_changes_restart_the_engine_task() {
    let mut engine = FakeEngine::start().await;
    let url = engine.url();
    let (tx, config) = ConfigHandle::for_test(config_for(&[("home", url.clone())]));
    let dash = dash(config.clone(), fast()).await;
    let mut browser = Browser::open(&dash, "").await;
    let sub = engine.sub().await;
    sub.hello(1, &[]);
    browser.status("home", "connected").await;

    let current = config.snapshot();
    let text = format!("[[engine]]\nid = \"home\"\nurl = \"{url}\"\ntoken = \"t0ken-value\"\n");
    tx.send_replace(Arc::new(crate::config::store::Snapshot {
        generation: 2,
        config: Arc::new(parse_file(&text).unwrap()),
        path: current.path.clone(),
        loaded_at_ms: current.loaded_at_ms,
        error: None,
    }));
    browser.status("home", "connecting").await;
    sub.closed().await;
    engine.sub().await;
}

#[tokio::test]
async fn feeds_end_at_once_at_shutdown() {
    let dash = dash_fixed(&[], fast()).await;
    let mut feed = dash.hub.join(Parsed::default()).unwrap();
    // `feed_hello` is still queued, but the feed ends without it.
    dash.hub.shutdown();
    assert!(feed.frame().await.is_none());
}

#[tokio::test]
async fn shutdown_does_not_wait_for_a_browser_that_stopped_reading() {
    use tokio::io::AsyncWriteExt;

    let mut engine = FakeEngine::start().await;
    let config = ConfigHandle::fixed(config_for(&[("home", engine.url())]));
    let tls = crate::upstream::default_tls();
    let hub = Hub::new(config.clone(), &tls, fast());
    let router = app::router(Services {
        assets: Arc::new(MemoryAssets::default()),
        engines: Arc::new(EnginesApi::new(config.clone(), &tls)),
        proxy: Proxy::new(config.clone(), &tls, proxy::Settings::default()),
        events: hub.clone(),
        history: crate::history::History::unavailable("test".to_owned()),
        addresses: crate::addresses::Addresses::new(config, Err("test".to_owned())),
        geoip: crate::geoip::GeoIp::unavailable("test".to_owned()),
        host_guard: HostGuard::from_env(None, None).unwrap(),
    });
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let (stop_tx, stop_rx) = tokio::sync::oneshot::channel::<()>();
    let stop_hub = hub.clone();
    let server = tokio::spawn(crate::serve::serve(
        listener,
        router,
        crate::serve::HEADER_READ_TIMEOUT,
        Duration::from_millis(300),
        async move {
            let _ = stop_rx.await;
            stop_hub.shutdown();
        },
    ));

    // A browser that opens the feed and never reads it, while the engine is busy.
    let mut stream = tokio::net::TcpStream::connect(addr).await.unwrap();
    stream
        .write_all(b"GET /api/events HTTP/1.1\r\nHost: localhost\r\n\r\n")
        .await
        .unwrap();
    let sub = engine.sub().await;
    sub.hello(1, &[]);
    let big = format!(
        r#"{{"engine":{{}},"streams":[],"pad":"{}"}}"#,
        "x".repeat(256 * 1024)
    );
    for i in 0..64 {
        sub.send(2 + i, "snapshot", &big);
    }
    eventually("the browser to fall behind", || hub.browsers() == 0).await;

    // The response can never finish (the socket is full); the drain deadline closes it.
    stop_tx.send(()).unwrap();
    tokio::time::timeout(WAIT, server)
        .await
        .expect("shutdown waited on the unread feed")
        .unwrap()
        .unwrap();
    assert_eq!(hub.engine_tasks(), 0);
    drop(stream);
}
