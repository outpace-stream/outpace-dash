//! One task per engine: subscribes to the engine's `/events` and forwards every message to the
//! hub, tagged with the engine id.
//!
//! - **Subscription.** `?streams=` carries the streams the hub wants (the union of what browsers
//!   named, capped at the engine's per-subscriber limit). When that set changes, the task waits
//!   for it to settle ([`super::Settings::debounce`]), opens the new subscription while still
//!   reading the old one, and switches when the new one's `hello` arrives. Engine ids come from
//!   one engine-wide counter, so the old feed is read on until it reaches the new `hello`'s id
//!   (bounded by [`super::Settings::switch_drain`]): nothing published in between is lost or
//!   repeated.
//! - **Stream ids.** The hub asks for ids already normalized the way the engine does it
//!   ([`super::streams::normalize`]), deduplicated, so the engine's echo in `hello` matches the
//!   list one to one. Stream detail is matched to that list (through the echo, or by normalizing
//!   the event's own id) and the hub delivers it under each browser's own spelling. Detail that
//!   matches nothing goes to every browser following a stream on that engine.
//! - **Settling.** A changing stream list is applied once it has been quiet for
//!   [`super::Settings::debounce`], and never later than [`super::Settings::settle_max`] after
//!   its first change. An open already under way for the latest list is never cancelled.
//! - **Failures.** Reconnects use exponential backoff with jitter ([`super::backoff`]); after
//!   [`super::Settings::unreachable_after`] failures in a row the engine is reported
//!   `unreachable`. The count starts over only once a feed stayed up for
//!   [`super::Settings::stable_after`], so a feed that fails right after `hello` backs off too. `503` honours `Retry-After`. `404` (or a `200` that is not an event
//!   stream) means an engine without `/events`: its JSON routes are polled instead, and
//!   `/events` is tried again every [`super::Settings::reprobe_interval`].

use std::collections::VecDeque;
use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;
use std::time::Duration;

use axum::body::Bytes;
use axum::http::{HeaderValue, Request, StatusCode, header};
use http_body_util::{BodyExt, Empty, Limited};
use hyper::body::Incoming;
use serde::Deserialize;
use serde::de::IgnoredAny;
use serde_json::{Value, json};
use tokio::sync::watch;
use tokio::time::Instant;

use super::backoff::{self, Jitter};
use super::hub::{HttpClient, Hub, Link, Mode, Scope, Status};
use super::sse::{Event, Parser};
use super::streams::{events_route, normalize, stream_route};
use super::{envelope, valid_kind};
use crate::config::Engine;
use crate::upstream::root_cause;

type Streams = Arc<[Arc<str>]>;

/// Engine messages about one named stream, sent only to browsers that named it.
const STREAM_KINDS: &[&str] = &["stream", "peer_joined", "peer_dropped", "peers_changed"];

struct Ctx {
    hub: Arc<Hub>,
    engine: Arc<Engine>,
    epoch: u64,
}

/// Why opening a feed failed.
pub(crate) enum OpenError {
    /// No `/events` on this engine.
    Unsupported,
    /// `400`: the engine refused the stream list.
    Rejected(String),
    Failed {
        error: String,
        retry_after: Option<Duration>,
    },
}

/// An open engine feed.
pub(crate) struct Conn {
    body: Incoming,
    parser: Parser,
    queue: VecDeque<Event>,
}

impl Conn {
    /// The next event; `Ok(None)` when the engine ended the response. Cancel-safe: events
    /// already parsed stay queued.
    pub(crate) async fn next(&mut self, read_timeout: Duration) -> Result<Option<Event>, String> {
        loop {
            if let Some(event) = self.queue.pop_front() {
                return Ok(Some(event));
            }
            let frame = match tokio::time::timeout(read_timeout, self.body.frame()).await {
                Err(_) => return Err("the engine's event feed went silent".to_owned()),
                Ok(None) => return Ok(None),
                Ok(Some(Err(err))) => return Err(root_cause(&err)),
                Ok(Some(Ok(frame))) => frame,
            };
            if let Ok(data) = frame.into_data() {
                let queue = &mut self.queue;
                self.parser
                    .feed(&data, &mut |event| queue.push_back(event))
                    .map_err(|err| err.to_string())?;
            }
        }
    }
}

/// Maps the engine's spelling of stream ids back to the (normalized) keys subscribed.
#[derive(Debug, Default)]
struct Alias {
    /// The engine's echo, paired with the keys asked for, when it matched one to one.
    map: Vec<(String, Arc<str>)>,
    /// The keys asked for.
    keys: Streams,
}

impl Alias {
    fn lookup(&self, network: &str, id: &str) -> Option<&Arc<str>> {
        let echoed = self.map.iter().find(|(echo, _)| {
            echo.split_once(':')
                .is_some_and(|(n, i)| n == network && i == id)
        });
        if let Some((_, key)) = echoed {
            return Some(key);
        }
        let normalized = format!("{network}:{}", normalize(network, id)?);
        self.keys.iter().find(|key| ***key == *normalized)
    }
}

#[derive(Deserialize)]
struct HelloData {
    max_streams: Option<usize>,
    #[serde(default)]
    streams: Vec<StreamRef>,
}

#[derive(Deserialize)]
struct StreamRef {
    network: String,
    id: String,
}

#[derive(PartialEq, Eq)]
enum Forwarded {
    Ok,
    Lagged,
}

/// The engine task. Runs until the hub aborts it (engine removed or changed, dashboard idle).
pub(super) async fn run(
    hub: Arc<Hub>,
    engine: Arc<Engine>,
    epoch: u64,
    mut wanted: watch::Receiver<Streams>,
) {
    let ctx = Ctx { hub, engine, epoch };
    let settings = ctx.hub.settings.clone();
    let mut jitter = Jitter::from_clock(epoch);
    let mut failures: u32 = 0;
    // A stream list the engine refused with 400: subscribe without streams until it changes.
    let mut rejected: Option<Streams> = None;
    loop {
        let requested = wanted.borrow_and_update().clone();
        let streams = if rejected.as_ref() == Some(&requested) {
            Streams::from([])
        } else {
            rejected = None;
            requested.clone()
        };
        let (error, retry_after) = match ctx.open(&streams).await {
            Ok(conn) => match ctx.handshake(conn, &streams).await {
                Ok((conn, hello, alias)) => {
                    ctx.status(Status::new(Link::Connected, Mode::Sse));
                    ctx.forward(&hello, &alias);
                    let up = Instant::now();
                    let why = ctx
                        .session(conn, alias, streams, &mut wanted, &mut jitter)
                        .await;
                    // Only a feed that stayed up resets the backoff: one that fails right
                    // after `hello` (an upstream `lagged` loop) keeps backing off.
                    if up.elapsed() >= settings.stable_after {
                        failures = 0;
                    }
                    (why, None)
                }
                Err(error) => (error, None),
            },
            Err(OpenError::Unsupported) => {
                ctx.poll_mode(&mut wanted).await;
                failures = 0;
                continue;
            }
            Err(OpenError::Rejected(error)) => {
                if !streams.is_empty() {
                    rejected = Some(requested);
                }
                (error, None)
            }
            Err(OpenError::Failed { error, retry_after }) => (error, retry_after),
        };
        let delay = backoff::delay(
            failures,
            settings.backoff_base,
            settings.backoff_max,
            jitter.draw(),
        )
        .max(retry_after.unwrap_or_default());
        failures = failures.saturating_add(1);
        let state = if failures >= settings.unreachable_after {
            Link::Unreachable
        } else {
            Link::Reconnecting
        };
        ctx.status(Status {
            state,
            mode: Mode::Sse,
            error: Some(error),
            retry_ms: Some(delay.as_millis() as u64),
        });
        tokio::time::sleep(delay).await;
    }
}

impl Ctx {
    fn status(&self, status: Status) {
        self.hub.set_status(&self.engine.id, self.epoch, status);
    }

    /// Opens `/events` for `streams` and checks the response.
    async fn open(&self, streams: &[Arc<str>]) -> Result<Conn, OpenError> {
        let settings = &self.hub.settings;
        open_feed(
            &self.hub.client,
            &self.engine,
            &events_route(streams),
            settings.header_timeout,
            settings.max_event_bytes,
        )
        .await
    }

    /// Waits for the feed's `hello` and builds the id map from its echo of `streams`.
    async fn handshake(
        &self,
        mut conn: Conn,
        streams: &[Arc<str>],
    ) -> Result<(Conn, Event, Alias), String> {
        let timeout = self.hub.settings.header_timeout;
        let hello = match conn.next(timeout).await? {
            Some(event) if event.kind == "hello" => event,
            Some(_) => return Err("the engine's event feed did not start with hello".to_owned()),
            None => return Err("the engine closed the event feed".to_owned()),
        };
        let data: HelloData = serde_json::from_slice(&hello.data)
            .map_err(|_| "the engine sent a malformed hello".to_owned())?;
        if let Some(max) = data.max_streams {
            self.hub.set_max_streams(&self.engine.id, self.epoch, max);
        }
        let mut alias = Alias {
            map: Vec::new(),
            keys: Streams::from(streams),
        };
        if data.streams.len() == streams.len() {
            alias.map = data
                .streams
                .into_iter()
                .zip(streams.iter())
                .map(|(r, key)| (format!("{}:{}", r.network, r.id), key.clone()))
                .collect();
        }
        Ok((conn, hello, alias))
    }

    /// Forwards events until the feed ends; re-subscribes when the wanted streams change.
    /// Returns why the feed ended.
    async fn session(
        &self,
        mut conn: Conn,
        mut alias: Alias,
        mut subscribed: Streams,
        wanted: &mut watch::Receiver<Streams>,
        jitter: &mut Jitter,
    ) -> String {
        type Pending<'a> = Pin<
            Box<dyn Future<Output = Result<(Conn, Event, Alias, Streams), String>> + Send + 'a>,
        >;
        let settings = &self.hub.settings;
        // When the pending change must be applied (quiet for `debounce`, capped by `settle_max`).
        let mut settle: Option<Instant> = None;
        // The first change not applied yet.
        let mut diverged: Option<Instant> = None;
        let mut pending: Option<Pending<'_>> = None;
        // The list the open in flight subscribes to.
        let mut pending_for: Option<Streams> = None;
        let mut resubscribe_failures: u32 = 0;
        loop {
            let far = Instant::now() + Duration::from_secs(86_400);
            tokio::select! {
                event = conn.next(settings.read_timeout) => match event {
                    Ok(Some(event)) => {
                        if self.forward(&event, &alias) == Forwarded::Lagged {
                            return "the engine dropped the feed for falling behind".to_owned();
                        }
                    }
                    Ok(None) => return "the engine closed the event feed".to_owned(),
                    Err(error) => return error,
                },
                changed = wanted.changed() => {
                    if changed.is_err() {
                        return "stopped".to_owned();
                    }
                    let latest = wanted.borrow().clone();
                    let now = Instant::now();
                    if pending_for.as_ref() == Some(&latest) {
                        // The open in flight already asks for this list.
                        settle = None;
                    } else if pending.is_none() && latest == subscribed {
                        settle = None;
                        diverged = None;
                    } else {
                        let cap = *diverged.get_or_insert(now) + settings.settle_max;
                        // Past the cap an open in flight is left to finish; the switch checks
                        // the list again. Otherwise a list that never stops changing could
                        // starve the re-subscription.
                        if now < cap {
                            pending = None;
                            pending_for = None;
                        }
                        settle = Some((now + settings.debounce).min(cap));
                    }
                }
                () = tokio::time::sleep_until(settle.unwrap_or(far)), if settle.is_some() => {
                    settle = None;
                    if pending.is_some() {
                        continue;
                    }
                    let next = wanted.borrow_and_update().clone();
                    if next == subscribed {
                        diverged = None;
                        continue;
                    }
                    pending_for = Some(next.clone());
                    pending = Some(Box::pin(async move {
                        let conn = self.open(&next).await.map_err(|err| match err {
                            OpenError::Unsupported => "the engine no longer has /events".to_owned(),
                            OpenError::Rejected(error) | OpenError::Failed { error, .. } => error,
                        })?;
                        let (conn, hello, alias) = self.handshake(conn, &next).await?;
                        Ok((conn, hello, alias, next))
                    }));
                }
                result = async { pending.as_mut().expect("guarded").await }, if pending.is_some() => {
                    pending = None;
                    pending_for = None;
                    match result {
                        Ok((new_conn, hello, new_alias, streams)) => {
                            resubscribe_failures = 0;
                            // Read the old feed up to the new one's starting point. Without
                            // an id on the new hello there is no point to read up to: draining
                            // would forward events the new feed also carries, so switch at once.
                            if let Some(start) = hello.id {
                                let until = Instant::now() + settings.switch_drain;
                                while let Ok(Ok(Some(event))) = tokio::time::timeout_at(
                                    until,
                                    conn.next(settings.read_timeout),
                                )
                                .await
                                {
                                    if event.id.is_some_and(|id| id >= start) {
                                        break;
                                    }
                                    if self.forward(&event, &alias) == Forwarded::Lagged {
                                        break;
                                    }
                                }
                            }
                            conn = new_conn;
                            alias = new_alias;
                            subscribed = streams;
                            self.forward(&hello, &alias);
                            // The list may have moved on while this open was under way.
                            diverged = None;
                            if *wanted.borrow() != subscribed {
                                let now = Instant::now();
                                diverged = Some(now);
                                settle = Some(now + settings.debounce);
                            }
                        }
                        Err(_) => {
                            // Keep the current feed and try again later.
                            let delay = backoff::delay(
                                resubscribe_failures,
                                settings.backoff_base,
                                settings.backoff_max,
                                jitter.draw(),
                            );
                            resubscribe_failures = resubscribe_failures.saturating_add(1);
                            settle = Some(Instant::now() + delay);
                        }
                    }
                }
            }
        }
    }

    /// Wraps one engine event and hands it to the hub.
    fn forward(&self, event: &Event, alias: &Alias) -> Forwarded {
        if event.kind == "lagged" {
            return Forwarded::Lagged;
        }
        if !valid_kind(&event.kind) || std::str::from_utf8(&event.data).is_err() {
            return Forwarded::Ok;
        }
        if serde_json::from_slice::<IgnoredAny>(&event.data).is_err() {
            return Forwarded::Ok;
        }
        // Valid JSON has line breaks only between tokens, where a space is equivalent; the
        // browser's `data:` line must not contain one.
        let data: std::borrow::Cow<'_, [u8]> = if event.data.contains(&b'\n') {
            event
                .data
                .iter()
                .map(|&b| if b == b'\n' || b == b'\r' { b' ' } else { b })
                .collect::<Vec<u8>>()
                .into()
        } else {
            (&event.data[..]).into()
        };
        let stream_kind = STREAM_KINDS.contains(&event.kind.as_str());
        if stream_kind {
            #[derive(Deserialize)]
            struct Ref<'a> {
                #[serde(borrow)]
                network: std::borrow::Cow<'a, str>,
                #[serde(borrow)]
                id: std::borrow::Cow<'a, str>,
            }
            let key = serde_json::from_slice::<Ref>(&data)
                .ok()
                .and_then(|r| alias.lookup(&r.network, &r.id).cloned());
            if let Some(key) = key {
                self.hub.publish_stream(
                    &self.engine.id,
                    self.epoch,
                    &event.kind,
                    &data,
                    &key,
                    false,
                );
                return Forwarded::Ok;
            }
        }
        let payload = envelope(&self.engine.id, None, false, &data);
        let scope = if stream_kind {
            Scope::AnyStream
        } else {
            Scope::All
        };
        self.hub.publish(
            &self.engine.id,
            self.epoch,
            &event.kind,
            Bytes::from(payload),
            scope,
        );
        Forwarded::Ok
    }

    /// The fallback for engines without `/events`: poll `/streams`, `/engine` and the wanted
    /// streams' `/status` and `/peers`, one poll at a time, and publish `snapshot` and `stream`
    /// messages like the feed's. Returns when `/events` answers again.
    async fn poll_mode(&self, wanted: &mut watch::Receiver<Streams>) {
        let settings = self.hub.settings.clone();
        let mut next_probe = Instant::now() + settings.reprobe_interval;
        loop {
            let streams = wanted.borrow_and_update().clone();
            match self.poll_once(&streams).await {
                Ok(()) => self.status(Status::new(Link::Unsupported, Mode::Poll)),
                Err(error) => self.status(Status {
                    state: Link::Unreachable,
                    mode: Mode::Poll,
                    error: Some(error),
                    retry_ms: Some(settings.poll_interval.as_millis() as u64),
                }),
            }
            tokio::select! {
                () = tokio::time::sleep(settings.poll_interval) => {}
                changed = wanted.changed() => {
                    if changed.is_err() {
                        return;
                    }
                    tokio::time::sleep(settings.debounce).await;
                }
            }
            if Instant::now() >= next_probe {
                next_probe = Instant::now() + settings.reprobe_interval;
                if self.open(&[]).await.is_ok() {
                    return;
                }
            }
        }
    }

    async fn poll_once(&self, streams: &[Arc<str>]) -> Result<(), String> {
        let list = self
            .get_json("/streams")
            .await?
            .ok_or_else(|| "the engine answered /streams with HTTP 404".to_owned())?;
        // `/engine` is missing on engines up to 1.5.1.
        let sessions = match self.get_json("/engine").await {
            Ok(Some(summary)) => summary.get("sessions").cloned().unwrap_or(Value::Null),
            _ => Value::Null,
        };
        let list = list.get("streams").cloned().unwrap_or_else(|| json!([]));
        let snapshot = json!({ "engine": sessions, "streams": list }).to_string();
        self.publish_polled("snapshot", snapshot.as_bytes());

        for key in streams {
            let Some((network, id)) = key.split_once(':') else {
                continue;
            };
            let fetch = |leaf: &'static str| {
                let route = stream_route(key, leaf);
                async move {
                    match route {
                        Some(route) => self.get_json(&route).await.ok().flatten(),
                        None => None,
                    }
                }
            };
            let status = fetch("status").await.unwrap_or(Value::Null);
            // `/peers` is newer than `/status`; older engines answer 404.
            let peers = fetch("peers")
                .await
                .and_then(|body| body.get("peers").cloned())
                .unwrap_or_else(|| json!([]));
            let data = json!({ "network": network, "id": id, "status": status, "peers": peers })
                .to_string();
            self.hub.publish_stream(
                &self.engine.id,
                self.epoch,
                "stream",
                data.as_bytes(),
                key,
                true,
            );
        }
        Ok(())
    }

    fn publish_polled(&self, kind: &str, data: &[u8]) {
        let payload = envelope(&self.engine.id, None, true, data);
        self.hub.publish(
            &self.engine.id,
            self.epoch,
            kind,
            Bytes::from(payload),
            Scope::All,
        );
    }

    /// `GET route` as JSON: `Ok(None)` on `404`, an error on anything but `2xx`.
    async fn get_json(&self, route: &str) -> Result<Option<Value>, String> {
        let settings = &self.hub.settings;
        let request = engine_get(&self.engine, route, "application/json")?;
        let work = async {
            let response = self
                .hub
                .client
                .request(request)
                .await
                .map_err(|err| root_cause(&err))?;
            let status = response.status();
            if status == StatusCode::NOT_FOUND {
                return Ok(None);
            }
            if !status.is_success() {
                return Err(format!(
                    "the engine answered {route} with HTTP {}",
                    status.as_u16()
                ));
            }
            let body = Limited::new(response.into_body(), settings.max_event_bytes)
                .collect()
                .await
                .map_err(|_| format!("the engine's {route} answer was too large or cut short"))?
                .to_bytes();
            serde_json::from_slice(&body)
                .map(Some)
                .map_err(|_| format!("the engine's {route} answer is not JSON"))
        };
        match tokio::time::timeout(settings.request_timeout, work).await {
            Ok(result) => result,
            Err(_) => Err("the engine did not answer in time".to_owned()),
        }
    }
}

/// A `GET` for `route` on `engine`, with its credential.
pub(crate) fn engine_get(
    engine: &Engine,
    route: &str,
    accept: &'static str,
) -> Result<Request<Empty<Bytes>>, String> {
    let uri = engine.url.join(route)?;
    let mut request = Request::new(Empty::new());
    *request.uri_mut() = uri;
    let headers = request.headers_mut();
    headers.insert(header::ACCEPT, HeaderValue::from_static(accept));
    crate::proxy::authorize(engine, headers);
    Ok(request)
}

/// Opens the engine feed at `route` (`/events...`) and checks the response: `404`, or a `200`
/// that is not an event stream, is [`OpenError::Unsupported`]; `503` honours `Retry-After`.
pub(crate) async fn open_feed(
    client: &HttpClient,
    engine: &Engine,
    route: &str,
    header_timeout: Duration,
    max_event_bytes: usize,
) -> Result<Conn, OpenError> {
    let request =
        engine_get(engine, route, "text/event-stream").map_err(|error| OpenError::Failed {
            error,
            retry_after: None,
        })?;
    let response = match tokio::time::timeout(header_timeout, client.request(request)).await {
        Err(_) => {
            return Err(OpenError::Failed {
                error: "the engine did not answer in time".to_owned(),
                retry_after: None,
            });
        }
        Ok(Err(err)) => {
            return Err(OpenError::Failed {
                error: root_cause(&err),
                retry_after: None,
            });
        }
        Ok(Ok(response)) => response,
    };
    let status = response.status();
    let event_stream = response
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v.trim_start().starts_with("text/event-stream"));
    match status {
        StatusCode::OK if event_stream => Ok(Conn {
            body: response.into_body(),
            parser: Parser::new(max_event_bytes),
            queue: VecDeque::new(),
        }),
        StatusCode::OK | StatusCode::NOT_FOUND => Err(OpenError::Unsupported),
        StatusCode::BAD_REQUEST => Err(OpenError::Rejected(
            "the engine refused the requested stream list".to_owned(),
        )),
        status => {
            let retry_after = response
                .headers()
                .get(header::RETRY_AFTER)
                .and_then(|v| v.to_str().ok())
                .and_then(|v| v.trim().parse::<u64>().ok())
                .map(|secs| Duration::from_secs(secs.min(300)));
            Err(OpenError::Failed {
                error: format!("the engine answered /events with HTTP {}", status.as_u16()),
                retry_after,
            })
        }
    }
}
