//! The SQLite history adapter: one table, one row per engine and stream.

use std::path::Path;

use rusqlite::{Connection, OptionalExtension, params};

use super::{Change, Entry, MAX_ROWS, Store, Target};

const SCHEMA_VERSION: i64 = 1;

pub struct SqliteStore {
    conn: Connection,
}

impl SqliteStore {
    /// Opens (or creates) the database at `path`, creating its directory.
    pub fn open(path: &Path) -> Result<Self, String> {
        if let Some(dir) = path.parent().filter(|d| !d.as_os_str().is_empty()) {
            std::fs::create_dir_all(dir).map_err(|err| err.to_string())?;
        }
        let conn = Connection::open(path).map_err(|err| err.to_string())?;
        Self::init(conn)
    }

    /// A private in-memory database, for tests.
    pub fn open_in_memory() -> Result<Self, String> {
        Self::init(Connection::open_in_memory().map_err(|err| err.to_string())?)
    }

    fn init(conn: Connection) -> Result<Self, String> {
        let fail = |err: rusqlite::Error| err.to_string();
        conn.busy_timeout(std::time::Duration::from_secs(5))
            .map_err(fail)?;
        // WAL keeps a list query from waiting on a write; NORMAL is durable enough for history.
        let _: Option<String> = conn
            .query_row("PRAGMA journal_mode = WAL", [], |row| row.get(0))
            .optional()
            .map_err(fail)?;
        conn.execute_batch(
            "PRAGMA synchronous = NORMAL;
             CREATE TABLE IF NOT EXISTS history (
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
        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .map_err(fail)?;
        if version > SCHEMA_VERSION {
            return Err(format!(
                "the database has schema version {version}, newer than this dashboard ({SCHEMA_VERSION})"
            ));
        }
        conn.pragma_update(None, "user_version", SCHEMA_VERSION)
            .map_err(fail)?;
        Ok(Self { conn })
    }
}

impl Store for SqliteStore {
    fn apply(&mut self, changes: &[Change]) -> Result<(), String> {
        let fail = |err: rusqlite::Error| err.to_string();
        let tx = self.conn.transaction().map_err(fail)?;
        {
            let mut played = tx
                .prepare_cached(
                    "INSERT INTO history (engine, network, stream, name, last_played, plays)
                     VALUES (?1, ?2, ?3, ?4, ?5, 1)
                     ON CONFLICT DO UPDATE SET
                         last_played = max(last_played, excluded.last_played),
                         plays = plays + 1,
                         name = coalesce(excluded.name, name)",
                )
                .map_err(fail)?;
            let mut seen = tx
                .prepare_cached(
                    "INSERT INTO history (engine, network, stream, name, last_played, plays)
                     VALUES (?1, ?2, ?3, ?4, ?5, 1)
                     ON CONFLICT DO UPDATE SET name = coalesce(excluded.name, name)",
                )
                .map_err(fail)?;
            for change in changes {
                let (statement, s) = match change {
                    Change::Played(s) => (&mut played, s),
                    Change::Seen(s) => (&mut seen, s),
                };
                statement
                    .execute(params![s.engine, s.network, s.id, s.name, s.at_ms])
                    .map_err(fail)?;
            }
            tx.execute(
                "DELETE FROM history WHERE (engine, network, stream) IN (
                     SELECT engine, network, stream FROM history
                     ORDER BY last_played DESC LIMIT -1 OFFSET ?1)",
                params![MAX_ROWS as i64],
            )
            .map_err(fail)?;
        }
        tx.commit().map_err(fail)
    }

    fn list(&mut self, engine: Option<&str>, limit: usize) -> Result<Vec<Entry>, String> {
        let fail = |err: rusqlite::Error| err.to_string();
        let mut statement = self
            .conn
            .prepare_cached(
                "SELECT engine, network, stream, name, last_played, plays FROM history
                 WHERE ?1 IS NULL OR engine = ?1
                 ORDER BY last_played DESC, engine, network, stream LIMIT ?2",
            )
            .map_err(fail)?;
        let rows = statement
            .query_map(params![engine, limit as i64], |row| {
                Ok(Entry {
                    engine: row.get(0)?,
                    network: row.get(1)?,
                    id: row.get(2)?,
                    name: row.get(3)?,
                    last_played: row.get(4)?,
                    plays: row.get::<_, i64>(5)?.max(0) as u64,
                })
            })
            .map_err(fail)?;
        rows.collect::<Result<_, _>>().map_err(fail)
    }

    fn delete(&mut self, engine: &str, target: Option<&Target>) -> Result<usize, String> {
        let fail = |err: rusqlite::Error| err.to_string();
        match target {
            None => self
                .conn
                .execute("DELETE FROM history WHERE engine = ?1", params![engine]),
            Some(target) => self.conn.execute(
                "DELETE FROM history
                 WHERE engine = ?1 AND stream = ?2 AND (?3 IS NULL OR network = ?3)",
                params![engine, target.id, target.network],
            ),
        }
        .map_err(fail)
    }
}

#[cfg(test)]
mod tests {
    use super::super::tests::sighting;
    use super::*;

    fn store() -> SqliteStore {
        SqliteStore::open_in_memory().unwrap()
    }

    #[test]
    fn played_bumps_and_seen_only_fills_the_name() {
        let mut store = store();
        store
            .apply(&[Change::Played(sighting("a", None, 10))])
            .unwrap();
        store
            .apply(&[
                Change::Seen(sighting("a", Some("Synthetic"), 50)),
                Change::Seen(sighting("a", None, 60)),
            ])
            .unwrap();
        let rows = store.list(None, 10).unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(
            (rows[0].name.as_deref(), rows[0].last_played, rows[0].plays),
            (Some("Synthetic"), 10, 1)
        );
        store
            .apply(&[Change::Played(sighting("a", None, 100))])
            .unwrap();
        let rows = store.list(None, 10).unwrap();
        assert_eq!(
            (rows[0].name.as_deref(), rows[0].last_played, rows[0].plays),
            (Some("Synthetic"), 100, 2)
        );
    }

    #[test]
    fn seen_inserts_a_missing_stream() {
        let mut store = store();
        store
            .apply(&[Change::Seen(sighting("b", None, 7))])
            .unwrap();
        assert_eq!(store.list(None, 10).unwrap()[0].last_played, 7);
    }

    #[test]
    fn list_orders_filters_and_limits() {
        let mut store = store();
        let mut other = sighting("c", None, 30);
        other.engine = "laptop".to_owned();
        store
            .apply(&[
                Change::Played(sighting("a", None, 10)),
                Change::Played(sighting("b", None, 20)),
                Change::Played(other),
            ])
            .unwrap();
        let ids: Vec<_> = store
            .list(None, 10)
            .unwrap()
            .into_iter()
            .map(|e| e.id)
            .collect();
        assert_eq!(ids, ["c", "b", "a"]);
        let home = store.list(Some("home"), 1).unwrap();
        assert_eq!(home.len(), 1);
        assert_eq!(home[0].id, "b");
    }

    #[test]
    fn rows_are_capped() {
        let mut store = store();
        let changes: Vec<_> = (0..MAX_ROWS as i64 + 5)
            .map(|i| Change::Played(sighting(&format!("s{i}"), None, i)))
            .collect();
        store.apply(&changes).unwrap();
        let rows = store.list(None, MAX_ROWS).unwrap();
        assert_eq!(rows.len(), MAX_ROWS);
        assert_eq!(rows.last().unwrap().last_played, 5);
    }

    #[test]
    fn delete_removes_one_entry_or_clears_an_engine() {
        let mut store = store();
        let mut other_engine = sighting("a", None, 30);
        other_engine.engine = "laptop".to_owned();
        let mut other_network = sighting("a", None, 40);
        other_network.network = "bt".to_owned();
        store
            .apply(&[
                Change::Played(sighting("a", None, 10)),
                Change::Played(sighting("b", None, 20)),
                Change::Played(other_engine),
                Change::Played(other_network),
            ])
            .unwrap();
        let target = |network: Option<&str>, id: &str| Target {
            network: network.map(str::to_owned),
            id: id.to_owned(),
        };
        // One network only, then a miss.
        assert_eq!(
            store
                .delete("home", Some(&target(Some("ace"), "a")))
                .unwrap(),
            1
        );
        assert_eq!(
            store
                .delete("home", Some(&target(Some("ace"), "a")))
                .unwrap(),
            0
        );
        assert_eq!(store.list(Some("home"), 10).unwrap().len(), 2);
        // Without a network the id goes on every network.
        assert_eq!(store.delete("home", Some(&target(None, "a"))).unwrap(), 1);
        // Clearing leaves other engines alone.
        assert_eq!(store.delete("home", None).unwrap(), 1);
        assert!(store.list(Some("home"), 10).unwrap().is_empty());
        assert_eq!(store.delete("home", None).unwrap(), 0);
        let rest = store.list(None, 10).unwrap();
        assert_eq!(rest.len(), 1);
        assert_eq!(rest[0].engine, "laptop");
    }

    #[test]
    fn file_database_survives_reopen() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("nested/history.sqlite3");
        SqliteStore::open(&path)
            .unwrap()
            .apply(&[Change::Played(sighting("a", Some("Synthetic"), 1))])
            .unwrap();
        let rows = SqliteStore::open(&path).unwrap().list(None, 10).unwrap();
        assert_eq!(rows[0].name.as_deref(), Some("Synthetic"));
    }
}
