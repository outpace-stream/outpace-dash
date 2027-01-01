//! Records what every configured engine plays, from an always-on `/events` subscription per
//! engine (no `?streams=`, so only `snapshot` and the discrete events arrive).
//!
//! - `stream_started` is a play ([`Change::Played`]).
//! - The first `snapshot` after each `hello` lists streams already running. They are inserted
//!   when missing (they started while the dashboard was down or the feed was reconnecting) but
//!   their `last_played` is never moved ([`Change::Seen`]).
//! - Later snapshots only fill in a name once the descriptor title is known. A known name is
//!   never replaced with nothing.
//!
//! Some streams never get a title. After the first snapshot and after each play without a known
//! name, [`super::names`] looks for one in the engine's channel lists.
//!
//! The supervisor follows config reloads: engines added get a task, removed ones lose it, and a
//! new URL or token restarts it. Reconnects back off like the browser feed's engine tasks.
//!
//! Cost on the engine: an engine does no snapshot work while nobody subscribes; with the
//! recorder it builds one snapshot per second for as long as the dashboard runs, and the
//! subscription takes one of its feed connections.

use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;

use hyper_util::client::legacy::Client;
use hyper_util::rt::TokioExecutor;
use serde::Deserialize;
use tokio::sync::Notify;
use tokio::task::JoinHandle;
use tokio::time::Instant;

use super::names;
use super::{Change, History, Sighting, now_ms, valid_stream_part};
use crate::config::Engine;
use crate::config::store::{ConfigHandle, Snapshot};
use crate::events::backoff::{self, Jitter};
use crate::events::hub::HttpClient;
use crate::events::worker::{OpenError, open_feed};
use crate::upstream::{self, Tls};

const CONNECT_TIMEOUT: Duration = Duration::from_secs(5);
const HEADER_TIMEOUT: Duration = Duration::from_secs(10);
/// The engine sends a snapshot every second and a heartbeat after 15 s of silence.
const READ_TIMEOUT: Duration = Duration::from_secs(35);
const BACKOFF_BASE: Duration = Duration::from_secs(1);
const BACKOFF_MAX: Duration = Duration::from_secs(60);
/// A feed that stayed up this long resets the backoff.
const STABLE_AFTER: Duration = Duration::from_secs(10);
/// An engine without `/events` is asked again this often.
const REPROBE: Duration = Duration::from_secs(300);
/// Snapshots carry the stream list but no peer lists, so they stay small.
const MAX_EVENT_BYTES: usize = 1024 * 1024;
/// Streams tracked per engine; an engine runs far fewer sessions.
const MAX_TRACKED: usize = 512;
/// Longest name kept.
const MAX_NAME_BYTES: usize = 256;

/// Starts the recorder. Dropping or aborting the returned task stops every engine task.
pub fn spawn(config: ConfigHandle, tls: &Tls, history: Arc<History>) -> JoinHandle<()> {
    let client: HttpClient = Client::builder(TokioExecutor::new())
        .pool_max_idle_per_host(1)
        .build(upstream::connector(CONNECT_TIMEOUT, tls));
    tokio::spawn(supervise(config, client, history))
}

/// Aborts its task when dropped.
struct Task {
    engine: Arc<Engine>,
    handle: JoinHandle<()>,
}

impl Drop for Task {
    fn drop(&mut self) {
        self.handle.abort();
    }
}

async fn supervise(config: ConfigHandle, client: HttpClient, history: Arc<History>) {
    if !history.is_available() {
        return;
    }
    let mut tasks: HashMap<String, Task> = HashMap::new();
    let mut changes = config.subscribe();
    loop {
        let snapshot: Arc<Snapshot> = changes.borrow_and_update().clone();
        reconcile(&mut tasks, &snapshot, &client, &history);
        if changes.changed().await.is_err() {
            // A fixed configuration never changes: keep the tasks running.
            std::future::pending::<()>().await;
        }
    }
}

fn reconcile(
    tasks: &mut HashMap<String, Task>,
    snapshot: &Snapshot,
    client: &HttpClient,
    history: &Arc<History>,
) {
    let engines = &snapshot.config.engines;
    tasks.retain(|id, _| engines.iter().any(|e| &e.id == id));
    for engine in engines {
        if let Some(task) = tasks.get(&engine.id)
            && task.engine.url == engine.url
            && task.engine.token == engine.token
        {
            continue;
        }
        let (client, history, followed) = (client.clone(), history.clone(), engine.clone());
        let handle = tokio::spawn(async move {
            let unnamed = Notify::new();
            tokio::join!(
                run(&client, &followed, &history, &unnamed),
                names::run(&client, &followed, &history, &unnamed),
            );
        });
        tasks.insert(
            engine.id.clone(),
            Task {
                engine: engine.clone(),
                handle,
            },
        );
    }
}

/// Follows one engine's feed forever, reconnecting with backoff.
/// Signals `unnamed` when there may be rows to name from the engine's channel lists.
async fn run(client: &HttpClient, engine: &Engine, history: &History, unnamed: &Notify) {
    let salt = engine
        .id
        .bytes()
        .fold(0u64, |h, b| h.rotate_left(5) ^ u64::from(b));
    let mut jitter = Jitter::from_clock(salt);
    let mut failures = 0u32;
    let mut reported_unsupported = false;
    loop {
        let retry_after = match open_feed(
            client,
            engine,
            "/events",
            HEADER_TIMEOUT,
            MAX_EVENT_BYTES,
        )
        .await
        {
            Ok(mut conn) => {
                reported_unsupported = false;
                let opened = Instant::now();
                let mut tracker = Tracker::new(&engine.id);
                while let Ok(Some(event)) = conn.next(READ_TIMEOUT).await {
                    if event.kind == "lagged" {
                        break;
                    }
                    let first = !tracker.seen_snapshot;
                    let mut look_up = false;
                    for change in tracker.on_event(&event.kind, &event.data, now_ms()) {
                        look_up |= matches!(&change, Change::Played(s) if s.name.is_none());
                        history.record(change);
                    }
                    if look_up || (first && tracker.seen_snapshot) {
                        unnamed.notify_one();
                    }
                }
                if opened.elapsed() >= STABLE_AFTER {
                    failures = 0;
                }
                None
            }
            Err(OpenError::Unsupported) => {
                if !reported_unsupported {
                    eprintln!(
                        "outpace-dash: history: engine {} has no /events; its plays are not recorded",
                        engine.id
                    );
                    reported_unsupported = true;
                }
                tokio::time::sleep(REPROBE).await;
                continue;
            }
            Err(OpenError::Rejected(_)) => None,
            Err(OpenError::Failed { retry_after, .. }) => retry_after,
        };
        let delay = backoff::delay(failures, BACKOFF_BASE, BACKOFF_MAX, jitter.draw())
            .max(retry_after.unwrap_or_default());
        failures = failures.saturating_add(1);
        tokio::time::sleep(delay).await;
    }
}

#[derive(Deserialize)]
struct StreamRef {
    network: String,
    id: String,
}

#[derive(Deserialize)]
struct SnapshotData {
    #[serde(default)]
    streams: Vec<SnapshotStream>,
}

#[derive(Deserialize)]
struct SnapshotStream {
    network: String,
    id: String,
    #[serde(default)]
    metadata: Option<Metadata>,
}

#[derive(Deserialize)]
struct Metadata {
    #[serde(default)]
    title: Option<String>,
}

/// One feed connection's view of an engine's running streams. Pure: turns engine events into
/// history changes.
struct Tracker {
    engine: String,
    /// Running streams by `(network, id)`, with the name last recorded.
    running: HashMap<(String, String), Option<String>>,
    seen_snapshot: bool,
}

impl Tracker {
    fn new(engine: &str) -> Self {
        Self {
            engine: engine.to_owned(),
            running: HashMap::new(),
            seen_snapshot: false,
        }
    }

    fn sighting(&self, key: &(String, String), name: Option<String>, at_ms: i64) -> Sighting {
        Sighting {
            engine: self.engine.clone(),
            network: key.0.clone(),
            id: key.1.clone(),
            name,
            at_ms,
        }
    }

    fn on_event(&mut self, kind: &str, data: &[u8], at_ms: i64) -> Vec<Change> {
        match kind {
            "stream_started" => {
                let Ok(stream) = serde_json::from_slice::<StreamRef>(data) else {
                    return Vec::new();
                };
                if !recordable(&stream.network, &stream.id) {
                    return Vec::new();
                }
                let key = (stream.network, stream.id);
                let name = self.running.get(&key).cloned().flatten();
                if !self.running.contains_key(&key) && self.running.len() < MAX_TRACKED {
                    self.running.insert(key.clone(), None);
                }
                vec![Change::Played(self.sighting(&key, name, at_ms))]
            }
            "stream_stopped" => {
                if let Ok(stream) = serde_json::from_slice::<StreamRef>(data) {
                    self.running.remove(&(stream.network, stream.id));
                }
                Vec::new()
            }
            "snapshot" => {
                let Ok(snapshot) = serde_json::from_slice::<SnapshotData>(data) else {
                    return Vec::new();
                };
                let first = !self.seen_snapshot;
                self.seen_snapshot = true;
                let mut changes = Vec::new();
                let mut running = HashMap::with_capacity(snapshot.streams.len());
                for stream in snapshot
                    .streams
                    .into_iter()
                    .filter(|s| recordable(&s.network, &s.id))
                    .take(MAX_TRACKED)
                {
                    let key = (stream.network, stream.id);
                    let name = stream
                        .metadata
                        .and_then(|m| m.title)
                        .map(|t| clamp(t.trim()))
                        .filter(|t| !t.is_empty());
                    let known = self.running.get(&key);
                    let record = match known {
                        // Already running before this snapshot: only a new name is news.
                        Some(old) if !first => name.is_some() && *old != name,
                        // Running at the start of the feed, or appeared without a
                        // `stream_started` (the event was lost): insert if missing.
                        _ => true,
                    };
                    let kept = if name.is_some() {
                        name.clone()
                    } else {
                        known.cloned().flatten()
                    };
                    if record {
                        changes.push(Change::Seen(self.sighting(&key, name, at_ms)));
                    }
                    running.insert(key, kept);
                }
                self.running = running;
                changes
            }
            _ => Vec::new(),
        }
    }
}

/// Whether a stream can be stored. One whose id or network `DELETE /api/history` would refuse
/// (too long, control characters) is skipped rather than truncated: a cut id would no longer
/// name the engine's stream.
fn recordable(network: &str, id: &str) -> bool {
    valid_stream_part(network) && valid_stream_part(id)
}

/// `text` cut to at most [`MAX_NAME_BYTES`] on a character boundary.
pub(super) fn clamp(text: &str) -> String {
    let mut end = text.len().min(MAX_NAME_BYTES);
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    text[..end].to_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    const ID: &str = "cid:0123456789abcdef0123456789abcdef01234567";

    fn started() -> String {
        format!(r#"{{"network":"ace","id":"{ID}"}}"#)
    }

    fn snapshot(title: Option<&str>) -> String {
        let metadata = match title {
            Some(t) => format!(r#"{{"title":"{t}","bitrate":1,"categories":[]}}"#),
            None => r#"{"title":null}"#.to_owned(),
        };
        format!(
            r#"{{"engine":{{}},"streams":[{{"network":"ace","id":"{ID}","metadata":{metadata}}}]}}"#
        )
    }

    fn kinds(changes: &[Change]) -> Vec<(&'static str, Option<&str>)> {
        changes
            .iter()
            .map(|c| match c {
                Change::Played(s) => ("played", s.name.as_deref()),
                Change::Seen(s) => ("seen", s.name.as_deref()),
                Change::Named(s) => ("named", s.name.as_deref()),
            })
            .collect()
    }

    #[test]
    fn first_snapshot_seeds_without_a_play() {
        let mut t = Tracker::new("home");
        let changes = t.on_event("snapshot", snapshot(Some("Synthetic")).as_bytes(), 1);
        assert_eq!(kinds(&changes), [("seen", Some("Synthetic"))]);
        // Unchanged afterwards: nothing to write.
        assert!(
            t.on_event("snapshot", snapshot(Some("Synthetic")).as_bytes(), 2)
                .is_empty()
        );
        assert!(
            t.on_event("snapshot", snapshot(None).as_bytes(), 3)
                .is_empty()
        );
    }

    #[test]
    fn start_is_a_play_and_the_title_follows() {
        let mut t = Tracker::new("home");
        assert!(t.on_event("snapshot", br#"{"streams":[]}"#, 1).is_empty());
        let changes = t.on_event("stream_started", started().as_bytes(), 2);
        assert_eq!(kinds(&changes), [("played", None)]);
        if let Change::Played(s) = &changes[0] {
            assert_eq!(
                (
                    s.engine.as_str(),
                    s.network.as_str(),
                    s.id.as_str(),
                    s.at_ms
                ),
                ("home", "ace", ID, 2)
            );
        }
        // Title unknown yet: nothing; once known: a name fill.
        assert!(
            t.on_event("snapshot", snapshot(None).as_bytes(), 3)
                .is_empty()
        );
        let changes = t.on_event("snapshot", snapshot(Some("Synthetic")).as_bytes(), 4);
        assert_eq!(kinds(&changes), [("seen", Some("Synthetic"))]);
        assert!(
            t.on_event("snapshot", snapshot(Some("Synthetic")).as_bytes(), 5)
                .is_empty()
        );
    }

    #[test]
    fn restart_after_stop_is_a_new_play_with_the_known_name_dropped() {
        let mut t = Tracker::new("home");
        t.on_event("snapshot", snapshot(Some("Synthetic")).as_bytes(), 1);
        t.on_event("stream_stopped", started().as_bytes(), 2);
        let changes = t.on_event("stream_started", started().as_bytes(), 3);
        assert_eq!(kinds(&changes), [("played", None)]);
    }

    #[test]
    fn stream_without_start_event_is_inserted() {
        let mut t = Tracker::new("home");
        t.on_event("snapshot", br#"{"streams":[]}"#, 1);
        let changes = t.on_event("snapshot", snapshot(None).as_bytes(), 2);
        assert_eq!(kinds(&changes), [("seen", None)]);
    }

    #[test]
    fn malformed_and_other_events_are_ignored() {
        let mut t = Tracker::new("home");
        assert!(t.on_event("stream_started", b"{", 1).is_empty());
        assert!(t.on_event("snapshot", b"[]", 1).is_empty());
        assert!(
            t.on_event("peer_joined", started().as_bytes(), 1)
                .is_empty()
        );
    }

    #[test]
    fn streams_a_delete_would_refuse_are_not_recorded() {
        let long = "a".repeat(super::super::MAX_STREAM_ID_LEN + 1);
        let mut t = Tracker::new("home");
        t.on_event("snapshot", br#"{"streams":[]}"#, 1);
        for (network, id) in [("ace", long.as_str()), ("ace", "a\\nb"), ("", "x")] {
            let event = format!(r#"{{"network":"{network}","id":"{id}"}}"#);
            assert!(t.on_event("stream_started", event.as_bytes(), 2).is_empty());
            let snapshot = format!(r#"{{"streams":[{{"network":"{network}","id":"{id}"}}]}}"#);
            assert!(t.on_event("snapshot", snapshot.as_bytes(), 3).is_empty());
        }
        // The longest id a delete accepts is still recorded.
        let longest = "a".repeat(super::super::MAX_STREAM_ID_LEN);
        let event = format!(r#"{{"network":"ace","id":"{longest}"}}"#);
        assert_eq!(t.on_event("stream_started", event.as_bytes(), 4).len(), 1);
    }

    #[test]
    fn names_are_clamped_on_a_char_boundary() {
        let long = "é".repeat(200);
        assert!(clamp(&long).len() <= MAX_NAME_BYTES);
        assert!(clamp(&long).chars().all(|c| c == 'é'));
    }
}

#[cfg(test)]
mod feed_tests {
    use axum::Router;
    use axum::http::header;
    use axum::routing::get;

    use super::*;
    use crate::config::{Config, EngineUrl, Source};
    use crate::persistence::sqlite::Sqlite;

    const ID: &str = "cid:0123456789abcdef0123456789abcdef01234567";

    /// An untitled stream that starts now, and one played before the dashboard knew its name,
    /// both get their names from the engine's channel lists.
    #[tokio::test]
    async fn names_untitled_streams_from_the_channel_lists() {
        let started = "event: hello\ndata: {}\n\n\
             event: snapshot\ndata: {\"streams\":[]}\n\n\
             event: stream_started\ndata: {\"network\":\"tvbus\",\"id\":\"NewId\"}\n\n";
        let channels = r#"[{"network":"tvbus","id":"NewId","name":"New channel","group":"A"},
            {"network":"tvbus","id":"OldId","name":"Old channel","group":"A"}]"#;
        let router = Router::new()
            .route(
                "/events",
                get(
                    move || async move { ([(header::CONTENT_TYPE, "text/event-stream")], started) },
                ),
            )
            .route("/channels", get(move || async move { channels }));
        let addr = crate::testutil::serve(router).await;
        let config = ConfigHandle::fixed(Config {
            source: Source::File,
            listen: None,
            engines: vec![engine(addr)],
        });
        let history = History::new(Arc::new(Sqlite::open_in_memory().unwrap()));
        history.record(Change::Played(Sighting {
            engine: "home".to_owned(),
            network: "tvbus".to_owned(),
            id: "OldId".to_owned(),
            name: None,
            at_ms: 1,
        }));
        let task = spawn(config, &upstream::default_tls(), history.clone());
        let mut entries = Vec::new();
        for _ in 0..400 {
            entries = history.list(None, 10).await.unwrap();
            if entries.len() == 2 && entries.iter().all(|e| e.name.is_some()) {
                break;
            }
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
        task.abort();
        let named: Vec<_> = entries
            .iter()
            .map(|e| (e.id.as_str(), e.name.as_deref()))
            .collect();
        assert_eq!(
            named,
            [
                ("NewId", Some("New channel")),
                ("OldId", Some("Old channel"))
            ]
        );
        assert_eq!(entries[1].last_played, 1);
    }

    fn engine(addr: std::net::SocketAddr) -> Arc<Engine> {
        Arc::new(Engine {
            id: "home".to_owned(),
            name: "Home".to_owned(),
            url: EngineUrl::parse(&format!("http://{addr}")).unwrap(),
            public_url: None,
            addresses: Vec::new(),
            token: None,
            direct_video: false,
        })
    }

    #[tokio::test]
    async fn records_a_start_from_a_real_feed() {
        let body = format!(
            "event: hello\nid: 1\ndata: {{}}\n\n\
             event: snapshot\nid: 2\ndata: {{\"streams\":[]}}\n\n\
             event: stream_started\nid: 3\ndata: {{\"network\":\"ace\",\"id\":\"{ID}\"}}\n\n\
             event: snapshot\nid: 4\ndata: {{\"streams\":[{{\"network\":\"ace\",\"id\":\"{ID}\",\"metadata\":{{\"title\":\"Synthetic\"}}}}]}}\n\n"
        );
        let router = Router::new().route(
            "/events",
            get(move || {
                let body = body.clone();
                async move { ([(header::CONTENT_TYPE, "text/event-stream")], body) }
            }),
        );
        let addr = crate::testutil::serve(router).await;
        let config = ConfigHandle::fixed(Config {
            source: Source::File,
            listen: None,
            engines: vec![engine(addr)],
        });
        let history = History::new(Arc::new(Sqlite::open_in_memory().unwrap()));
        let task = spawn(config, &upstream::default_tls(), history.clone());
        let mut entries = Vec::new();
        for _ in 0..400 {
            entries = history.list(None, 10).await.unwrap();
            if entries.first().is_some_and(|e| e.name.is_some()) {
                break;
            }
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
        task.abort();
        assert_eq!(entries.len(), 1);
        assert_eq!(
            (entries[0].engine.as_str(), entries[0].id.as_str()),
            ("home", ID)
        );
        assert_eq!(entries[0].name.as_deref(), Some("Synthetic"));
        assert_eq!(entries[0].plays, 1);
    }
}
