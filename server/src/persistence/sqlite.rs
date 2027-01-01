//! SQLite persistence backend with one shared connection and a database-wide schema version.

mod addresses;
mod history;

use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use rusqlite::{Connection, TransactionBehavior};
use tokio::task::JoinHandle;

use super::Persistence;

const SCHEMA_VERSION: i64 = 2;

pub(crate) struct Sqlite {
    conn: Arc<Mutex<Connection>>,
}

impl Sqlite {
    /// Opens or creates the database and its parent directory.
    pub(crate) fn open(path: &Path) -> Result<Self, String> {
        if let Some(dir) = path.parent().filter(|dir| !dir.as_os_str().is_empty()) {
            std::fs::create_dir_all(dir).map_err(|err| err.to_string())?;
        }
        let conn = Connection::open(path).map_err(|err| err.to_string())?;
        Self::init(conn)
    }

    #[cfg(test)]
    pub(crate) fn open_in_memory() -> Result<Self, String> {
        Self::init(Connection::open_in_memory().map_err(|err| err.to_string())?)
    }

    fn init(mut conn: Connection) -> Result<Self, String> {
        conn.busy_timeout(Duration::from_secs(5))
            .map_err(|err| err.to_string())?;
        migrate(&mut conn)?;
        conn.query_row("PRAGMA journal_mode = WAL", [], |_| Ok(()))
            .map_err(|err| err.to_string())?;
        conn.pragma_update(None, "synchronous", "NORMAL")
            .map_err(|err| err.to_string())?;
        Ok(Self {
            conn: Arc::new(Mutex::new(conn)),
        })
    }

    fn run<T: Send + 'static>(
        &self,
        operation: impl FnOnce(&mut Connection) -> T + Send + 'static,
    ) -> JoinHandle<T> {
        let conn = self.conn.clone();
        tokio::task::spawn_blocking(move || {
            let mut conn = conn.lock().unwrap_or_else(|err| err.into_inner());
            operation(&mut conn)
        })
    }
}

impl Persistence for Sqlite {}

/// Each schema upgrade and its version marker commit together.
fn migrate(conn: &mut Connection) -> Result<(), String> {
    let fail = |err: rusqlite::Error| err.to_string();
    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(fail)?;
    let version = tx
        .pragma_query_value(None, "user_version", |row| row.get::<_, i64>(0))
        .map_err(fail)?;
    if !(0..=SCHEMA_VERSION).contains(&version) {
        return Err(format!(
            "unsupported SQLite schema version {version}; this dashboard supports up to {SCHEMA_VERSION}"
        ));
    }
    if version == 0 {
        tx.execute_batch(
            "CREATE TABLE IF NOT EXISTS history (
                 engine TEXT NOT NULL,
                 network TEXT NOT NULL,
                 stream TEXT NOT NULL,
                 name TEXT,
                 last_played INTEGER NOT NULL,
                 plays INTEGER NOT NULL DEFAULT 1,
                 PRIMARY KEY (engine, network, stream)
             ) WITHOUT ROWID;
             CREATE INDEX IF NOT EXISTS history_last_played ON history (last_played DESC);",
        )
        .map_err(fail)?;
    }
    if version < 2 {
        tx.execute_batch(
            "CREATE TABLE link_addresses (
                 engine TEXT NOT NULL,
                 url TEXT NOT NULL,
                 name TEXT NOT NULL,
                 PRIMARY KEY (engine, url)
             ) WITHOUT ROWID;",
        )
        .map_err(fail)?;
    }
    if version < SCHEMA_VERSION {
        tx.pragma_update(None, "user_version", SCHEMA_VERSION)
            .map_err(fail)?;
    }
    tx.commit().map_err(fail)
}
