//! `GET /api/events`: one Server-Sent Events feed for the browser that merges every configured
//! engine's `GET /events`, so the All engines view needs one connection instead of one per
//! engine (browsers allow about six per origin over HTTP/1.1).
//!
//! - [`hub`] owns the browsers, the dashboard's own message ids and the engine tasks. Every
//!   message gets its id and is queued to the browsers under one lock, so ids always increase
//!   and every browser sees the same merge order.
//! - [`worker`] runs one task per engine: one upstream subscription asking for the union of the
//!   streams the connected browsers named (capped at the engine's per-subscriber limit), with
//!   reconnects on exponential backoff with jitter, and a polling fallback for engines that
//!   answer `/events` with `404`.
//! - [`sse`] parses upstream feeds incrementally with a bounded event size.
//! - [`body`] is a browser's response: its bounded queue, heartbeats and the final `lagged`.
//!
//! Nothing runs while no browser is connected: the first browser starts the engine tasks, and
//! they stop [`Settings::idle_grace`] after the last one leaves.
//!
//! # Messages to the browser
//!
//! Every message has `id:` (the dashboard's own counter), `event:`, one `data:` line holding a
//! JSON object, and `retry:`. Engine messages keep their type and are wrapped as
//! `{"engine":"<id>","data":<the engine's data>}`, plus `"stream":"<network>:<id>"` (as the
//! browser spelled it) on stream detail and `"source":"poll"` on messages the polling fallback
//! built. The dashboard adds `feed_hello` (first, once), `engine_status`, `engine_streams`,
//! `engine_removed` and a final `lagged`.

pub mod backoff;
mod body;
pub mod hub;
pub mod sse;
pub mod streams;
pub(crate) mod worker;

use std::sync::Arc;
use std::time::Duration;

use axum::body::Body;
use axum::extract::Request;
use axum::http::{HeaderValue, Method, StatusCode, header};
use axum::response::Response;

use crate::proxy::error_response;
pub use hub::Hub;

/// Environment variable for [`Settings::max_subscribers`].
pub const MAX_SUBSCRIBERS_ENV: &str = "OUTPACE_DASH_MAX_EVENT_SUBSCRIBERS";
/// Default for [`Settings::max_subscribers`].
pub const DEFAULT_MAX_SUBSCRIBERS: usize = 64;
const MAX_MAX_SUBSCRIBERS: usize = 4096;
/// `retry:` sent on every message, in milliseconds.
pub const RETRY_MS: u64 = 3000;

/// Limits and timings of the merged feed. Everything is injectable for tests.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Settings {
    /// Open browser feeds at once; more get `503 capacity`.
    pub max_subscribers: usize,
    /// Messages queued per browser. A browser whose queue is full is dropped with `lagged`.
    pub queue: usize,
    /// Bytes queued per browser (the frames are shared, so this bounds what one stalled browser
    /// pins, not a copy). Past it the browser is dropped with `lagged`, like a full queue.
    pub queue_bytes: usize,
    /// Comment sent to a browser after this long without a message.
    pub heartbeat: Duration,
    /// Engine tasks keep running this long after the last browser leaves.
    pub idle_grace: Duration,
    /// Wait for the stream union to settle before re-subscribing an engine.
    pub debounce: Duration,
    /// Longest wait from the first change of the stream union to the re-subscription, however
    /// often it keeps changing.
    pub settle_max: Duration,
    /// An engine feed must stay up this long before its reconnect backoff starts over, so a feed
    /// that fails right after `hello` (for example an upstream `lagged`) still backs off.
    pub stable_after: Duration,
    /// First reconnect delay; doubles per failed attempt.
    pub backoff_base: Duration,
    /// Longest reconnect delay.
    pub backoff_max: Duration,
    /// Failed attempts in a row before an engine is reported `unreachable` (not
    /// `reconnecting`).
    pub unreachable_after: u32,
    /// TCP connect plus TLS handshake.
    pub connect_timeout: Duration,
    /// Wait for response headers, and for the first message of a new feed.
    pub header_timeout: Duration,
    /// Longest silence on an open engine feed (it sends a snapshot every second and a heartbeat
    /// after 15 s) before the dashboard reconnects.
    pub read_timeout: Duration,
    /// Polling fallback: time between polls.
    pub poll_interval: Duration,
    /// Polling fallback: how often to try `/events` again (the engine may have been upgraded).
    pub reprobe_interval: Duration,
    /// Polling fallback: timeout of each request.
    pub request_timeout: Duration,
    /// On a re-subscription, how long the old feed is still read after the new one's `hello`,
    /// so events published in between are not lost.
    pub switch_drain: Duration,
    /// Largest engine message accepted (a stream's peer list can be large).
    pub max_event_bytes: usize,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            max_subscribers: DEFAULT_MAX_SUBSCRIBERS,
            queue: 256,
            queue_bytes: 8 * 1024 * 1024,
            heartbeat: Duration::from_secs(15),
            idle_grace: Duration::from_secs(30),
            debounce: Duration::from_millis(300),
            settle_max: Duration::from_secs(2),
            stable_after: Duration::from_secs(10),
            backoff_base: Duration::from_millis(500),
            backoff_max: Duration::from_secs(30),
            unreachable_after: 3,
            connect_timeout: Duration::from_secs(5),
            header_timeout: Duration::from_secs(10),
            read_timeout: Duration::from_secs(35),
            poll_interval: Duration::from_secs(3),
            reprobe_interval: Duration::from_secs(300),
            request_timeout: Duration::from_secs(5),
            switch_drain: Duration::from_secs(2),
            max_event_bytes: 4 * 1024 * 1024,
        }
    }
}

impl Settings {
    /// Defaults, with [`MAX_SUBSCRIBERS_ENV`] applied when set.
    pub fn from_env(max_subscribers: Option<&str>) -> Result<Self, String> {
        let mut settings = Self::default();
        if let Some(raw) = max_subscribers.map(str::trim).filter(|raw| !raw.is_empty()) {
            settings.max_subscribers = raw
                .parse()
                .ok()
                .filter(|n| (1..=MAX_MAX_SUBSCRIBERS).contains(n))
                .ok_or_else(|| {
                    format!(
                        "{MAX_SUBSCRIBERS_ENV} must be a number from 1 to {MAX_MAX_SUBSCRIBERS}"
                    )
                })?;
        }
        Ok(settings)
    }
}

/// Handles `/api/events`.
pub async fn handle(hub: Arc<Hub>, request: Request) -> Response {
    if request.method() != Method::GET {
        let mut response = error_response(
            StatusCode::METHOD_NOT_ALLOWED,
            "method_not_allowed",
            "the event feed answers GET only",
        );
        response
            .headers_mut()
            .insert(header::ALLOW, HeaderValue::from_static("GET"));
        return response;
    }
    // Invalid entries are skipped (and listed in `feed_hello`), never a reason to refuse.
    let parsed = streams::parse_query(request.uri().query());
    let feed = match hub.join(parsed) {
        Ok(feed) => feed,
        Err(hub::JoinError::Capacity) => {
            let mut response = error_response(
                StatusCode::SERVICE_UNAVAILABLE,
                "capacity",
                "too many event feeds are open",
            );
            response
                .headers_mut()
                .insert(header::RETRY_AFTER, HeaderValue::from_static("5"));
            return response;
        }
        Err(hub::JoinError::ShuttingDown) => {
            return error_response(
                StatusCode::SERVICE_UNAVAILABLE,
                "shutting_down",
                "the dashboard is stopping",
            );
        }
    };
    let mut response = Response::new(Body::new(feed));
    let headers = response.headers_mut();
    headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("text/event-stream"),
    );
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    headers.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    // Ask reverse proxies not to buffer the stream.
    headers.insert("x-accel-buffering", HeaderValue::from_static("no"));
    response
}

/// `{"engine":"<id>"[,"stream":"<key>"][,"source":"poll"],"data":<data>}`. `data` must be
/// valid JSON without raw line breaks.
pub(crate) fn envelope(engine: &str, stream: Option<&str>, poll: bool, data: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(data.len() + engine.len() + 64);
    out.extend_from_slice(b"{\"engine\":");
    json_string(&mut out, engine);
    if let Some(stream) = stream {
        out.extend_from_slice(b",\"stream\":");
        json_string(&mut out, stream);
    }
    if poll {
        out.extend_from_slice(b",\"source\":\"poll\"");
    }
    out.extend_from_slice(b",\"data\":");
    out.extend_from_slice(data);
    out.push(b'}');
    out
}

fn json_string(out: &mut Vec<u8>, text: &str) {
    // Serializing a `str` cannot fail.
    let _ = serde_json::to_writer(&mut *out, text);
}

/// One SSE frame with the dashboard's id and `retry:`.
pub(crate) fn frame(id: u64, kind: &str, payload: &[u8]) -> axum::body::Bytes {
    let mut out = Vec::with_capacity(payload.len() + kind.len() + 48);
    out.extend_from_slice(b"id: ");
    out.extend_from_slice(id.to_string().as_bytes());
    out.extend_from_slice(b"\nevent: ");
    out.extend_from_slice(kind.as_bytes());
    out.extend_from_slice(b"\ndata: ");
    out.extend_from_slice(payload);
    out.extend_from_slice(b"\nretry: ");
    out.extend_from_slice(RETRY_MS.to_string().as_bytes());
    out.extend_from_slice(b"\n\n");
    out.into()
}

/// Upstream event types are forwarded only when they are plain identifiers.
pub(crate) fn valid_kind(kind: &str) -> bool {
    !kind.is_empty()
        && kind.len() <= 64
        && kind
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

#[cfg(test)]
mod tests;
