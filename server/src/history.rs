//! Play history: every stream each configured engine plays, with its name and when it was last
//! played, served as `GET /api/history`.
//!
//! - **Recording.** [`recorder`] keeps one `/events` subscription per configured engine, always
//!   on (independent of the browser feed), and turns `stream_started` events and snapshot stream
//!   lists into [`Change`]s. Plays from VLC or any other client are recorded too.
//! - **Storage.** Behind the [`Store`] trait; only the SQLite adapter ([`sqlite`]) ships. SQLite is
//!   synchronous, so changes go through a bounded queue to one writer task that applies them in
//!   batches on the blocking pool: a slow disk never stalls an engine feed.
//! - **Bounds.** One row per engine and stream (a replay updates it), at most [`MAX_ROWS`] rows;
//!   the oldest are pruned. A full queue drops changes instead of growing.
//! - **Failure.** When the database cannot be opened the server still runs: nothing is recorded
//!   and `GET /api/history` answers `503 history_unavailable` with the reason.
//! - **Removal.** `DELETE /api/history?engine=<id>[&network=<n>][&id=<stream>]` removes one
//!   engine's entry, or clears every entry of that engine; `engine` is required, so no request
//!   clears every engine at once. Like the proxy's state-changing requests it must come from the
//!   dashboard's own origin ([`crate::guard::same_origin`]).

pub mod recorder;
pub mod sqlite;

use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

use axum::http::{HeaderMap, HeaderValue, StatusCode, Uri, header};
use axum::response::{IntoResponse, Response};
use serde::Serialize;
use serde_json::json;
use tokio::sync::mpsc;

/// Environment variable naming the history database. `off` disables history.
pub const DB_ENV: &str = "OUTPACE_DASH_HISTORY_DB";
/// File name under the state directory when [`DB_ENV`] is not set.
pub const DEFAULT_FILE: &str = "outpace-dash/history.sqlite3";
/// Rows kept; older ones are pruned.
pub const MAX_ROWS: usize = 1000;
/// Rows `GET /api/history` returns without `limit`.
pub const DEFAULT_LIMIT: usize = 200;
/// Changes waiting for the writer. A burst larger than this (hundreds of streams starting in
/// the same moment) drops the excess.
const QUEUE: usize = 256;
/// Changes applied in one transaction.
const BATCH: usize = 64;
const MAX_ENGINE_ID_LEN: usize = 63;
/// Longest stream id or network recorded or deleted; real ids are far shorter. The recorder
/// skips streams past it, so every stored row can be deleted one at a time.
pub(crate) const MAX_STREAM_ID_LEN: usize = 256;
const NO_STORE: HeaderValue = HeaderValue::from_static("no-store");

/// A stream seen on an engine.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Sighting {
    pub engine: String,
    pub network: String,
    pub id: String,
    /// The descriptor title, once the engine knows it.
    pub name: Option<String>,
    /// Unix milliseconds.
    pub at_ms: i64,
}

/// One write to the history.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Change {
    /// The stream started: insert it, or bump its `last_played` and play count.
    Played(Sighting),
    /// The stream is running: insert it if it is missing (it started while the dashboard was
    /// down), otherwise only fill in its name. Never moves `last_played`.
    Seen(Sighting),
}

/// One history row.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Entry {
    pub engine: String,
    pub network: String,
    pub id: String,
    pub name: Option<String>,
    /// Unix milliseconds.
    pub last_played: i64,
    pub plays: u64,
}

/// A history storage adapter. Calls are synchronous and run on the blocking pool.
pub trait Store: Send + 'static {
    /// Applies `changes` in order, atomically, then prunes past [`MAX_ROWS`].
    fn apply(&mut self, changes: &[Change]) -> Result<(), String>;
    /// The most recently played rows first, of one engine or all.
    fn list(&mut self, engine: Option<&str>, limit: usize) -> Result<Vec<Entry>, String>;
    /// Removes the rows of `engine` matching `target` (every row when `None`) and returns how
    /// many went.
    fn delete(&mut self, engine: &str, target: Option<&Target>) -> Result<usize, String>;
}

/// One stream of an engine, for a delete. Without `network` it matches the id on any network.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Target {
    pub network: Option<String>,
    pub id: String,
}

type Shared = Arc<Mutex<Box<dyn Store>>>;

/// The history as the rest of the server sees it.
pub struct History {
    inner: Result<(Shared, mpsc::Sender<Change>), String>,
}

impl History {
    /// History backed by `store`, with its writer task running.
    pub fn new(store: Box<dyn Store>) -> Arc<Self> {
        let shared: Shared = Arc::new(Mutex::new(store));
        let (tx, rx) = mpsc::channel(QUEUE);
        tokio::spawn(write_loop(shared.clone(), rx));
        Arc::new(Self {
            inner: Ok((shared, tx)),
        })
    }

    /// History that records nothing, because of `reason`.
    pub fn unavailable(reason: String) -> Arc<Self> {
        Arc::new(Self { inner: Err(reason) })
    }

    /// Opens the history named by [`DB_ENV`] (or the default path). Never fails: a database
    /// that cannot be opened yields [`History::unavailable`] and a log line.
    pub fn from_env(env: Option<&str>, state_home: Option<&str>, home: Option<&str>) -> Arc<Self> {
        let path = match resolve_path(env, state_home, home) {
            Ok(path) => path,
            Err(reason) => {
                eprintln!("outpace-dash: history: {reason}");
                return Self::unavailable(reason);
            }
        };
        match sqlite::SqliteStore::open(&path) {
            Ok(store) => {
                eprintln!(
                    "outpace-dash: history: recording plays to {}",
                    path.display()
                );
                Self::new(Box::new(store))
            }
            Err(err) => {
                let reason = format!("cannot open {}: {err}", path.display());
                eprintln!("outpace-dash: history: {reason}; plays are not recorded");
                Self::unavailable(reason)
            }
        }
    }

    pub fn is_available(&self) -> bool {
        self.inner.is_ok()
    }

    /// Queues `change` for the writer. Returns false when it was dropped (no history, or the
    /// queue is full).
    pub fn record(&self, change: Change) -> bool {
        match &self.inner {
            Ok((_, tx)) => tx.try_send(change).is_ok(),
            Err(_) => false,
        }
    }

    /// The most recently played rows first.
    pub async fn list(&self, engine: Option<String>, limit: usize) -> Result<Vec<Entry>, String> {
        let shared = match &self.inner {
            Ok((shared, _)) => shared.clone(),
            Err(reason) => return Err(reason.clone()),
        };
        tokio::task::spawn_blocking(move || lock(&shared).list(engine.as_deref(), limit))
            .await
            .map_err(|_| "the history query failed".to_owned())?
    }

    /// Removes one entry of `engine`, or all of them; returns how many rows went.
    pub async fn delete(&self, engine: String, target: Option<Target>) -> Result<usize, String> {
        let shared = match &self.inner {
            Ok((shared, _)) => shared.clone(),
            Err(reason) => return Err(reason.clone()),
        };
        tokio::task::spawn_blocking(move || lock(&shared).delete(&engine, target.as_ref()))
            .await
            .map_err(|_| "the history delete failed".to_owned())?
    }
}

fn lock(shared: &Shared) -> std::sync::MutexGuard<'_, Box<dyn Store>> {
    shared.lock().unwrap_or_else(|e| e.into_inner())
}

/// Applies queued changes in batches until every sender is gone.
async fn write_loop(shared: Shared, mut rx: mpsc::Receiver<Change>) {
    let mut batch = Vec::with_capacity(BATCH);
    loop {
        if rx.recv_many(&mut batch, BATCH).await == 0 {
            return;
        }
        let changes = std::mem::take(&mut batch);
        let store = shared.clone();
        let result = tokio::task::spawn_blocking(move || {
            let result = lock(&store).apply(&changes);
            (result, changes)
        })
        .await;
        match result {
            Ok((result, mut changes)) => {
                if let Err(err) = result {
                    eprintln!("outpace-dash: history: write failed: {err}");
                }
                changes.clear();
                batch = changes;
            }
            Err(_) => eprintln!("outpace-dash: history: write failed"),
        }
    }
}

/// The database path: [`DB_ENV`] when set (`off` disables history), else [`DEFAULT_FILE`] under
/// `$XDG_STATE_HOME`, else under `$HOME/.local/state`.
pub fn resolve_path(
    env: Option<&str>,
    state_home: Option<&str>,
    home: Option<&str>,
) -> Result<PathBuf, String> {
    if let Some(value) = nonempty(env) {
        if value.eq_ignore_ascii_case("off") {
            return Err(format!("disabled ({DB_ENV}=off)"));
        }
        return Ok(PathBuf::from(value));
    }
    // XDG: a relative XDG_STATE_HOME is invalid and ignored.
    if let Some(dir) = nonempty(state_home).filter(|d| d.starts_with('/')) {
        return Ok(PathBuf::from(dir).join(DEFAULT_FILE));
    }
    if let Some(dir) = nonempty(home).filter(|d| d.starts_with('/')) {
        return Ok(PathBuf::from(dir).join(".local/state").join(DEFAULT_FILE));
    }
    Err(format!(
        "no database path: set {DB_ENV}, or HOME for the default; plays are not recorded"
    ))
}

fn nonempty(value: Option<&str>) -> Option<&str> {
    value.map(str::trim).filter(|v| !v.is_empty())
}

/// Unix milliseconds now.
pub fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as i64)
}

/// `GET /api/history[?engine=<id>][&limit=<n>]`.
pub async fn handle(history: Arc<History>, uri: Uri) -> Response {
    let (engine, limit) = match parse_query(uri.query().unwrap_or_default()) {
        Ok(query) => query,
        Err(message) => return error(StatusCode::BAD_REQUEST, "invalid_query", &message),
    };
    match history.list(engine, limit).await {
        Ok(entries) => json_response(StatusCode::OK, &json!({ "entries": entries })),
        Err(reason) => failure(&history, reason),
    }
}

fn parse_query(query: &str) -> Result<(Option<String>, usize), String> {
    let mut engine = None;
    let mut limit = DEFAULT_LIMIT;
    for pair in query.split('&').filter(|p| !p.is_empty()) {
        let (key, value) = pair.split_once('=').unwrap_or((pair, ""));
        match key {
            "engine" => engine = Some(engine_id(value)?),
            "limit" => {
                limit = value
                    .parse::<usize>()
                    .ok()
                    .filter(|n| (1..=MAX_ROWS).contains(n))
                    .ok_or_else(|| format!("limit must be between 1 and {MAX_ROWS}"))?;
            }
            _ => {}
        }
    }
    Ok((engine, limit))
}

/// An engine id: lowercase letters, digits and `-`, as in the config file.
fn engine_id(value: &str) -> Result<String, String> {
    let valid = !value.is_empty()
        && value.len() <= MAX_ENGINE_ID_LEN
        && value
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-');
    if valid {
        Ok(value.to_owned())
    } else {
        Err("engine must be an engine id".to_owned())
    }
}

/// Whether `text` can be a stream id or network in the history: non-empty, at most
/// [`MAX_STREAM_ID_LEN`] bytes, no control characters. The recorder and `DELETE` share it.
pub(crate) fn valid_stream_part(text: &str) -> bool {
    !text.is_empty() && text.len() <= MAX_STREAM_ID_LEN && !text.chars().any(char::is_control)
}

/// A percent-decoded `id` or `network` value (see [`valid_stream_part`]).
fn stream_part(name: &str, value: &str) -> Result<String, String> {
    let decoded = crate::events::streams::percent_decode(value)
        .ok_or_else(|| format!("{name} is not valid percent-encoded text"))?;
    if !valid_stream_part(&decoded) {
        return Err(format!(
            "{name} must be 1 to {MAX_STREAM_ID_LEN} bytes of printable text"
        ));
    }
    Ok(decoded)
}

/// The engine and optional target of a `DELETE /api/history`. `engine` is required; `network`
/// needs `id`.
fn parse_delete_query(query: &str) -> Result<(String, Option<Target>), String> {
    let mut engine = None;
    let mut network = None;
    let mut id = None;
    for pair in query.split('&').filter(|p| !p.is_empty()) {
        let (key, value) = pair.split_once('=').unwrap_or((pair, ""));
        match key {
            "engine" => engine = Some(engine_id(value)?),
            "network" => network = Some(stream_part("network", value)?),
            "id" => id = Some(stream_part("id", value)?),
            _ => {}
        }
    }
    let engine = engine.ok_or("engine is required")?;
    let target = match (network, id) {
        (network, Some(id)) => Some(Target { network, id }),
        (Some(_), None) => return Err("network needs id".to_owned()),
        (None, None) => None,
    };
    Ok((engine, target))
}

/// `DELETE /api/history?engine=<id>[&network=<n>][&id=<stream>]`: `204` when done, `404` when
/// the named entry does not exist (clearing an empty history is still `204`).
pub async fn handle_delete(history: Arc<History>, headers: HeaderMap, uri: Uri) -> Response {
    if !crate::guard::same_origin(&headers) {
        return error(
            StatusCode::FORBIDDEN,
            "cross_origin",
            "state-changing requests must come from the dashboard's own origin",
        );
    }
    let (engine, target) = match parse_delete_query(uri.query().unwrap_or_default()) {
        Ok(query) => query,
        Err(message) => return error(StatusCode::BAD_REQUEST, "invalid_query", &message),
    };
    let single = target.is_some();
    match history.delete(engine, target).await {
        Ok(0) if single => error(StatusCode::NOT_FOUND, "not_found", "no such history entry"),
        Ok(_) => (StatusCode::NO_CONTENT, [(header::CACHE_CONTROL, NO_STORE)]).into_response(),
        Err(reason) => failure(&history, reason),
    }
}

/// `503` when history is off, else `500`.
fn failure(history: &History, reason: String) -> Response {
    if history.is_available() {
        error(StatusCode::INTERNAL_SERVER_ERROR, "history_failed", &reason)
    } else {
        error(
            StatusCode::SERVICE_UNAVAILABLE,
            "history_unavailable",
            &format!("history is unavailable: {reason}"),
        )
    }
}

fn error(status: StatusCode, code: &str, message: &str) -> Response {
    json_response(status, &json!({ "error": code, "message": message }))
}

fn json_response(status: StatusCode, body: &serde_json::Value) -> Response {
    (
        status,
        [
            (
                header::CONTENT_TYPE,
                HeaderValue::from_static("application/json"),
            ),
            (header::CACHE_CONTROL, NO_STORE),
        ],
        body.to_string(),
    )
        .into_response()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn path_prefers_env_then_xdg_then_home() {
        assert_eq!(
            resolve_path(Some("/data/h.db"), Some("/s"), Some("/h")).unwrap(),
            PathBuf::from("/data/h.db")
        );
        assert_eq!(
            resolve_path(None, Some("/s"), Some("/h")).unwrap(),
            PathBuf::from("/s/outpace-dash/history.sqlite3")
        );
        assert_eq!(
            resolve_path(Some(" "), Some("relative"), Some("/h")).unwrap(),
            PathBuf::from("/h/.local/state/outpace-dash/history.sqlite3")
        );
        assert!(resolve_path(Some("OFF"), Some("/s"), Some("/h")).is_err());
        assert!(resolve_path(None, None, None).is_err());
    }

    #[test]
    fn query_is_validated() {
        assert_eq!(parse_query("").unwrap(), (None, DEFAULT_LIMIT));
        assert_eq!(
            parse_query("engine=home&limit=5").unwrap(),
            (Some("home".to_owned()), 5)
        );
        assert!(parse_query("engine=Home").is_err());
        assert!(parse_query("limit=0").is_err());
        assert!(parse_query("limit=1001").is_err());
    }

    #[test]
    fn delete_query_requires_an_engine() {
        assert_eq!(
            parse_delete_query("engine=home").unwrap(),
            ("home".to_owned(), None)
        );
        assert_eq!(
            parse_delete_query("engine=home&network=ace&id=cid%3A0123").unwrap(),
            (
                "home".to_owned(),
                Some(Target {
                    network: Some("ace".to_owned()),
                    id: "cid:0123".to_owned(),
                })
            )
        );
        assert_eq!(
            parse_delete_query("id=x&engine=home").unwrap().1,
            Some(Target {
                network: None,
                id: "x".to_owned()
            })
        );
        for bad in [
            "",
            "id=x",
            "engine=",
            "engine=Home",
            "engine=home&id=",
            "engine=home&id",
            "engine=home&id=%ZZ",
            "engine=home&id=%0A",
            "engine=home&network=ace",
        ] {
            assert!(parse_delete_query(bad).is_err(), "{bad}");
        }
        let longest = format!("engine=home&id={}", "a".repeat(MAX_STREAM_ID_LEN));
        assert_eq!(
            parse_delete_query(&longest).unwrap().1.unwrap().id.len(),
            MAX_STREAM_ID_LEN
        );
        let long = format!("engine=home&id={}", "a".repeat(MAX_STREAM_ID_LEN + 1));
        assert!(parse_delete_query(&long).is_err());
        // `%20` is a space; `+` stays a plus, as the web encodes ids with encodeURIComponent.
        assert_eq!(
            parse_delete_query("engine=home&id=a%20b+c")
                .unwrap()
                .1
                .unwrap()
                .id,
            "a b+c"
        );
    }

    #[tokio::test]
    async fn unavailable_history_answers_503() {
        let history = History::unavailable("disabled".to_owned());
        assert!(!history.record(Change::Seen(sighting("a", None, 1))));
        let response = handle(history, Uri::from_static("/api/history")).await;
        assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
    }

    #[tokio::test]
    async fn recorded_changes_are_listed() {
        let store = sqlite::SqliteStore::open_in_memory().unwrap();
        let history = History::new(Box::new(store));
        assert!(history.record(Change::Played(sighting("a", None, 10))));
        assert!(history.record(Change::Seen(sighting("a", Some("Synthetic"), 20))));
        // The writer is asynchronous: wait until it applied both changes.
        let mut entries = Vec::new();
        for _ in 0..200 {
            entries = history.list(None, 10).await.unwrap();
            if entries.first().is_some_and(|e| e.name.is_some()) {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(5)).await;
        }
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].name.as_deref(), Some("Synthetic"));
        assert_eq!(entries[0].last_played, 10);
        let response = handle(history, Uri::from_static("/api/history?engine=home")).await;
        assert_eq!(response.status(), StatusCode::OK);
    }

    pub(super) fn sighting(id: &str, name: Option<&str>, at_ms: i64) -> Sighting {
        Sighting {
            engine: "home".to_owned(),
            network: "ace".to_owned(),
            id: id.to_owned(),
            name: name.map(str::to_owned),
            at_ms,
        }
    }
}
