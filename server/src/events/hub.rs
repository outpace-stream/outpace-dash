//! The feed's shared state: connected browsers, their stream interest, the engine tasks and the
//! dashboard's message counter.
//!
//! One `std::sync::Mutex` guards it all; nothing awaits while holding it. A message is framed
//! once and its `Bytes` cloned (a reference count) into each matching browser's bounded queue
//! with `try_send`, so a slow browser never stalls an engine task or the other browsers: a
//! browser whose queue is full is dropped, and its feed ends with a final `lagged`.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock};

use axum::body::Bytes;
use http_body_util::Empty;
use hyper_util::client::legacy::Client;
use hyper_util::rt::TokioExecutor;
use serde::Serialize;
use serde_json::json;
use tokio::sync::{Notify, mpsc, watch};
use tokio::task::JoinHandle;
use tokio::time::Instant;

use super::body::Feed;
use super::streams::{Interest, Parsed};
use super::{Settings, envelope, frame, worker};
use crate::config::Engine;
use crate::config::MAX_ENGINES;
use crate::config::store::{ConfigHandle, Snapshot};
use crate::upstream::{self, Connector, Tls};

pub(crate) type HttpClient = Client<Connector, Empty<Bytes>>;

/// The engine's limit of streams per subscriber until its `hello` says otherwise.
pub const DEFAULT_ENGINE_MAX_STREAMS: usize = 8;
/// Idle keep-alive connections kept per engine (polling fallback).
const POOL_IDLE_PER_ENGINE: usize = 4;

/// Why a browser could not join.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum JoinError {
    Capacity,
    ShuttingDown,
}

/// An engine link's state, as `engine_status` reports it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Link {
    /// First attempt after the engine task started.
    Connecting,
    /// The engine's `/events` feed is open.
    Connected,
    /// The last attempt failed; retrying.
    Reconnecting,
    /// Several attempts in a row failed (or polls fail); still retrying.
    Unreachable,
    /// The engine has no `/events` (`404`): its JSON routes are polled instead.
    Unsupported,
}

/// How the dashboard reads the engine.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Mode {
    Sse,
    Poll,
}

/// The `data` of an `engine_status` message.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Status {
    pub state: Link,
    pub mode: Mode,
    /// Why the last attempt failed.
    pub error: Option<String>,
    /// When reconnecting: the delay before the next attempt.
    pub retry_ms: Option<u64>,
}

impl Status {
    pub fn new(state: Link, mode: Mode) -> Self {
        Self {
            state,
            mode,
            error: None,
            retry_ms: None,
        }
    }
}

/// Which browsers a message is for. The engine is the publishing one.
#[derive(Debug, Clone, Copy)]
pub(super) enum Scope<'a> {
    All,
    /// Browsers that named this stream on this engine with this spelling (`key`), its
    /// normalized form being `normalized`.
    Stream {
        normalized: &'a str,
        key: &'a str,
    },
    /// Browsers that named any stream on this engine (when the engine's echo of the stream list
    /// cannot be matched to the requested keys).
    AnyStream,
}

/// State a browser's response shares with the hub.
#[derive(Debug, Default)]
pub(super) struct Shared {
    /// Set when the browser was dropped for falling behind: its final frame.
    pub lagged: OnceLock<Bytes>,
    /// Bytes in the browser's queue.
    pub queued: AtomicUsize,
}

struct Browser {
    tx: mpsc::Sender<Bytes>,
    interests: Vec<Interest>,
    shared: Arc<Shared>,
}

struct Worker {
    engine: Arc<Engine>,
    epoch: u64,
    task: JoinHandle<()>,
    /// The streams the engine task should subscribe to.
    wanted: watch::Sender<Arc<[Arc<str>]>>,
    max_streams: usize,
    status: Status,
    /// The last `snapshot` payload, replayed to browsers that join.
    snapshot: Option<Bytes>,
}

impl Drop for Worker {
    fn drop(&mut self) {
        // Aborting drops the upstream connection, which tells the engine at once.
        self.task.abort();
    }
}

#[derive(Default)]
struct State {
    next_id: u64,
    next_browser: u64,
    next_epoch: u64,
    shutting_down: bool,
    browsers: HashMap<u64, Browser>,
    /// Per engine: requested streams (normalized) in first-requested order, with how many
    /// browsers want each.
    interest: HashMap<Arc<str>, Vec<(Arc<str>, usize)>>,
    workers: HashMap<Arc<str>, Worker>,
    supervisor: bool,
    idle_since: Option<Instant>,
}

/// The merged feed.
pub struct Hub {
    config: ConfigHandle,
    pub(super) client: HttpClient,
    pub(super) settings: Settings,
    state: Mutex<State>,
    wake: Notify,
    /// Set by [`Hub::shutdown`]; open feeds end at their next poll, queued frames or not.
    closing: AtomicBool,
}

impl Hub {
    pub fn new(config: ConfigHandle, tls: &Tls, mut settings: Settings) -> Arc<Self> {
        // `feed_hello` plus one cached snapshot per engine must fit in a fresh queue.
        settings.queue = settings.queue.max(MAX_ENGINES + 2);
        let client = Client::builder(TokioExecutor::new())
            .pool_max_idle_per_host(POOL_IDLE_PER_ENGINE)
            .build(upstream::connector(settings.connect_timeout, tls));
        Arc::new(Self {
            config,
            client,
            settings,
            state: Mutex::new(State {
                next_id: 1,
                ..State::default()
            }),
            wake: Notify::new(),
            closing: AtomicBool::new(false),
        })
    }

    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Open browser feeds.
    pub fn browsers(&self) -> usize {
        self.lock().browsers.len()
    }

    /// Engine tasks running.
    pub fn engine_tasks(&self) -> usize {
        self.lock().workers.len()
    }

    /// Ends every browser feed, stops the engine tasks and refuses new feeds, so open feeds do
    /// not hold the server's graceful shutdown.
    pub fn shutdown(&self) {
        self.closing.store(true, Ordering::SeqCst);
        let mut st = self.lock();
        st.shutting_down = true;
        st.browsers.clear();
        st.interest.clear();
        st.workers.clear();
        drop(st);
        self.wake.notify_one();
    }

    /// Whether [`Hub::shutdown`] ran.
    pub(super) fn closing(&self) -> bool {
        self.closing.load(Ordering::Relaxed)
    }

    /// Registers a browser and returns its response body.
    pub(super) fn join(self: &Arc<Self>, parsed: Parsed) -> Result<Feed, JoinError> {
        let Parsed { interests, ignored } = parsed;
        let config = self.config.snapshot();
        let mut st = self.lock();
        if st.shutting_down {
            return Err(JoinError::ShuttingDown);
        }
        if st.browsers.len() >= self.settings.max_subscribers {
            return Err(JoinError::Capacity);
        }
        if !st.supervisor {
            st.supervisor = true;
            self.reconcile(&mut st, &config);
            tokio::spawn(supervise(self.clone(), config.generation));
        }
        st.idle_since = None;

        for interest in &interests {
            let keys = st.interest.entry(interest.engine.clone()).or_default();
            match keys.iter_mut().find(|(key, _)| *key == interest.normalized) {
                Some((_, count)) => *count += 1,
                None => keys.push((interest.normalized.clone(), 1)),
            }
        }
        let mut engines: Vec<Arc<str>> = interests.iter().map(|i| i.engine.clone()).collect();
        engines.dedup();
        for engine in &engines {
            self.update_wanted(&mut st, engine);
        }

        let (tx, rx) = mpsc::channel(self.settings.queue);
        let id = st.next_browser;
        st.next_browser += 1;

        // The greeting: every engine's state and which of this browser's streams are followed.
        let engines_json: Vec<_> = config
            .config
            .engines
            .iter()
            .filter_map(|engine| {
                let worker = st.workers.get(engine.id.as_str())?;
                let wanted = worker.wanted.borrow().clone();
                Some(json!({
                    "engine": engine.id,
                    "status": worker.status,
                    "streams": keys_json(&wanted),
                }))
            })
            .collect();
        let streams_json: Vec<_> = interests
            .iter()
            .map(|interest| {
                let followed = st
                    .workers
                    .get(&interest.engine)
                    .is_some_and(|w| w.wanted.borrow().contains(&interest.normalized));
                json!({
                    "engine": &*interest.engine,
                    "stream": &*interest.key,
                    "followed": followed,
                })
            })
            .collect();
        let hello = json!({
            "heartbeat_ms": self.settings.heartbeat.as_millis() as u64,
            "retry_ms": super::RETRY_MS,
            "engines": engines_json,
            "streams": streams_json,
            "ignored": ignored
                .iter()
                .map(|(entry, why)| json!({ "entry": entry, "reason": why.as_str() }))
                .collect::<Vec<_>>(),
        })
        .to_string();
        let mut initial = vec![("feed_hello", Bytes::from(hello))];
        for engine in &config.config.engines {
            if let Some(snapshot) = st
                .workers
                .get(engine.id.as_str())
                .and_then(|w| w.snapshot.clone())
            {
                initial.push(("snapshot", snapshot));
            }
        }
        let shared = Arc::new(Shared::default());
        for (kind, payload) in initial {
            let id = st.next_id;
            st.next_id += 1;
            // The queue is fresh and holds at least MAX_ENGINES + 2 frames. The greeting counts
            // toward the byte bound but may exceed it on its own.
            let bytes = frame(id, kind, &payload);
            shared.queued.fetch_add(bytes.len(), Ordering::Relaxed);
            let _ = tx.try_send(bytes);
        }

        st.browsers.insert(
            id,
            Browser {
                tx,
                interests,
                shared: shared.clone(),
            },
        );
        drop(st);
        self.wake.notify_one();
        Ok(Feed::new(
            rx,
            shared,
            self.settings.heartbeat,
            self.clone(),
            id,
        ))
    }

    /// A browser's response ended (it left, or was dropped and has now closed).
    pub(super) fn leave(&self, id: u64) {
        let mut st = self.lock();
        self.remove_browser(&mut st, id);
        drop(st);
        self.wake.notify_one();
    }

    fn remove_browser(&self, st: &mut State, id: u64) {
        let Some(browser) = st.browsers.remove(&id) else {
            return;
        };
        let mut engines: Vec<Arc<str>> = Vec::new();
        for interest in &browser.interests {
            if let Some(keys) = st.interest.get_mut(&interest.engine) {
                if let Some(pos) = keys.iter().position(|(key, _)| *key == interest.normalized) {
                    keys[pos].1 -= 1;
                    if keys[pos].1 == 0 {
                        keys.remove(pos);
                    }
                }
                if keys.is_empty() {
                    st.interest.remove(&interest.engine);
                }
            }
            if !engines.contains(&interest.engine) {
                engines.push(interest.engine.clone());
            }
        }
        for engine in &engines {
            self.update_wanted(st, engine);
        }
        if st.browsers.is_empty() {
            st.idle_since = Some(Instant::now());
        }
    }

    /// Recomputes an engine's subscription: the first `max_streams` keys in first-requested
    /// order. Announces a change with `engine_streams`.
    fn update_wanted(&self, st: &mut State, engine: &str) {
        let Some(worker) = st.workers.get(engine) else {
            return;
        };
        let wanted: Arc<[Arc<str>]> = st
            .interest
            .get(engine)
            .map(|keys| {
                keys.iter()
                    .take(worker.max_streams)
                    .map(|(key, _)| key.clone())
                    .collect()
            })
            .unwrap_or_default();
        if **worker.wanted.borrow() == *wanted {
            return;
        }
        worker.wanted.send_replace(wanted.clone());
        let data = json!({ "streams": keys_json(&wanted) }).to_string();
        let payload = envelope(engine, None, false, data.as_bytes());
        self.broadcast(st, engine, "engine_streams", &payload, Scope::All);
    }

    /// Starts, restarts and stops engine tasks to match `config`.
    fn reconcile(self: &Arc<Self>, st: &mut State, config: &Snapshot) {
        let engines = &config.config.engines;
        let removed: Vec<Arc<str>> = st
            .workers
            .keys()
            .filter(|id| !engines.iter().any(|e| e.id.as_str() == &***id))
            .cloned()
            .collect();
        for id in removed {
            st.workers.remove(&id);
            let payload = envelope(&id, None, false, b"{}");
            self.broadcast(st, &id, "engine_removed", &payload, Scope::All);
        }
        for engine in engines {
            match st.workers.get_mut(engine.id.as_str()) {
                // A new URL or token restarts the task, so its requests use them.
                Some(worker)
                    if worker.engine.url == engine.url && worker.engine.token == engine.token =>
                {
                    worker.engine = engine.clone();
                    continue;
                }
                _ => {}
            }
            let id: Arc<str> = Arc::from(engine.id.as_str());
            st.next_epoch += 1;
            let epoch = st.next_epoch;
            let wanted: Arc<[Arc<str>]> = st
                .interest
                .get(&id)
                .map(|keys| {
                    keys.iter()
                        .take(DEFAULT_ENGINE_MAX_STREAMS)
                        .map(|(key, _)| key.clone())
                        .collect()
                })
                .unwrap_or_default();
            let (wanted_tx, wanted_rx) = watch::channel(wanted);
            let task = tokio::spawn(worker::run(self.clone(), engine.clone(), epoch, wanted_rx));
            let status = Status::new(Link::Connecting, Mode::Sse);
            st.workers.insert(
                id.clone(),
                Worker {
                    engine: engine.clone(),
                    epoch,
                    task,
                    wanted: wanted_tx,
                    max_streams: DEFAULT_ENGINE_MAX_STREAMS,
                    status: status.clone(),
                    snapshot: None,
                },
            );
            let payload = envelope(&id, None, false, &status_json(&status));
            self.broadcast(st, &id, "engine_status", &payload, Scope::All);
        }
    }

    /// Frames a message with the next id and queues it to every matching browser. Browsers with
    /// a full queue are dropped with a final `lagged`.
    fn broadcast(&self, st: &mut State, engine: &str, kind: &str, payload: &[u8], scope: Scope) {
        if st.browsers.is_empty() {
            return;
        }
        let id = st.next_id;
        st.next_id += 1;
        let bytes = frame(id, kind, payload);
        let mut dropped: Vec<u64> = Vec::new();
        for (browser_id, browser) in &st.browsers {
            let wants = match scope {
                Scope::All => true,
                Scope::Stream { normalized, key } => browser.interests.iter().any(|i| {
                    &*i.engine == engine && &*i.normalized == normalized && &*i.key == key
                }),
                Scope::AnyStream => browser.interests.iter().any(|i| &*i.engine == engine),
            };
            if !wants {
                continue;
            }
            // Counted before sending, so the reader's decrement can never come first.
            let queued = browser
                .shared
                .queued
                .fetch_add(bytes.len(), Ordering::Relaxed);
            let sent = if queued + bytes.len() > self.settings.queue_bytes {
                Err(mpsc::error::TrySendError::Full(bytes.clone()))
            } else {
                browser.tx.try_send(bytes.clone())
            };
            if sent.is_err() {
                browser
                    .shared
                    .queued
                    .fetch_sub(bytes.len(), Ordering::Relaxed);
            }
            match sent {
                Ok(()) => {}
                Err(mpsc::error::TrySendError::Full(_)) => {
                    let lagged = frame(st.next_id, "lagged", br#"{"reason":"slow_consumer"}"#);
                    st.next_id += 1;
                    let _ = browser.shared.lagged.set(lagged);
                    dropped.push(*browser_id);
                }
                Err(mpsc::error::TrySendError::Closed(_)) => dropped.push(*browser_id),
            }
        }
        for browser_id in dropped {
            // Dropping its sender ends the browser's response after what is queued.
            self.remove_browser(st, browser_id);
        }
    }

    /// The engine task's current worker entry, if `epoch` is still the live one.
    fn worker_mut<'a>(st: &'a mut State, engine: &str, epoch: u64) -> Option<&'a mut Worker> {
        st.workers.get_mut(engine).filter(|w| w.epoch == epoch)
    }

    /// Engine tasks report their state; a change is published as `engine_status`.
    pub(super) fn set_status(&self, engine: &str, epoch: u64, status: Status) {
        let mut st = self.lock();
        let Some(worker) = Self::worker_mut(&mut st, engine, epoch) else {
            return;
        };
        if worker.status == status {
            return;
        }
        // A snapshot outlives its link only while the engine is still followed: a browser joining
        // while the engine is down must not take an old snapshot for the current one.
        if !matches!(status.state, Link::Connected | Link::Unsupported) {
            worker.snapshot = None;
        }
        worker.status = status;
        let payload = envelope(engine, None, false, &status_json(&worker.status));
        self.broadcast(&mut st, engine, "engine_status", &payload, Scope::All);
    }

    /// Publishes an engine message (`payload` already wrapped by [`envelope`]).
    pub(super) fn publish(
        &self,
        engine: &str,
        epoch: u64,
        kind: &str,
        payload: Bytes,
        scope: Scope,
    ) {
        let mut st = self.lock();
        let Some(worker) = Self::worker_mut(&mut st, engine, epoch) else {
            return;
        };
        if kind == "snapshot" {
            worker.snapshot = Some(payload.clone());
        }
        self.broadcast(&mut st, engine, kind, &payload, scope);
    }

    /// Publishes detail about one stream (`data` is the engine's, unwrapped) to the browsers that
    /// named it, each with the `stream` key spelled as it asked. One frame per spelling.
    pub(super) fn publish_stream(
        &self,
        engine: &str,
        epoch: u64,
        kind: &str,
        data: &[u8],
        normalized: &str,
        poll: bool,
    ) {
        let mut st = self.lock();
        if Self::worker_mut(&mut st, engine, epoch).is_none() {
            return;
        }
        let mut spellings: Vec<Arc<str>> = Vec::new();
        for browser in st.browsers.values() {
            for interest in &browser.interests {
                if &*interest.engine == engine
                    && &*interest.normalized == normalized
                    && !spellings.contains(&interest.key)
                {
                    spellings.push(interest.key.clone());
                }
            }
        }
        for key in spellings {
            let payload = envelope(engine, Some(&key), poll, data);
            let scope = Scope::Stream {
                normalized,
                key: &key,
            };
            self.broadcast(&mut st, engine, kind, &payload, scope);
        }
    }

    /// The engine's `hello` announced its per-subscriber stream limit.
    pub(super) fn set_max_streams(&self, engine: &str, epoch: u64, max: usize) {
        let mut st = self.lock();
        let Some(worker) = Self::worker_mut(&mut st, engine, epoch) else {
            return;
        };
        let max = max.clamp(1, 64);
        if worker.max_streams != max {
            worker.max_streams = max;
            self.update_wanted(&mut st, engine);
        }
    }
}

fn keys_json(keys: &[Arc<str>]) -> Vec<&str> {
    keys.iter().map(|key| &**key).collect()
}

fn status_json(status: &Status) -> Vec<u8> {
    serde_json::to_vec(status).unwrap_or_else(|_| b"{}".to_vec())
}

/// Runs while browsers are connected (or within the idle grace): applies config reloads and
/// stops every engine task once the dashboard has been idle long enough.
async fn supervise(hub: Arc<Hub>, seen_generation: u64) {
    let mut config = hub.config.subscribe();
    let mut config_open = true;
    if config.borrow_and_update().generation != seen_generation {
        let snapshot = config.borrow().clone();
        let mut st = hub.lock();
        hub.reconcile(&mut st, &snapshot);
    }
    loop {
        let deadline = {
            let st = hub.lock();
            if st.shutting_down {
                return;
            }
            st.idle_since.map(|since| since + hub.settings.idle_grace)
        };
        let far = Instant::now() + std::time::Duration::from_secs(86_400);
        tokio::select! {
            changed = config.changed(), if config_open => match changed {
                Ok(()) => {
                    let snapshot = config.borrow_and_update().clone();
                    let mut st = hub.lock();
                    if !st.shutting_down {
                        hub.reconcile(&mut st, &snapshot);
                    }
                }
                // A fixed configuration never changes.
                Err(_) => config_open = false,
            },
            () = tokio::time::sleep_until(deadline.unwrap_or(far)), if deadline.is_some() => {
                let mut st = hub.lock();
                let expired = st
                    .idle_since
                    .is_some_and(|since| since + hub.settings.idle_grace <= Instant::now());
                if st.browsers.is_empty() && expired {
                    st.workers.clear();
                    st.supervisor = false;
                    st.idle_since = None;
                    return;
                }
            }
            () = hub.wake.notified() => {}
        }
    }
}
