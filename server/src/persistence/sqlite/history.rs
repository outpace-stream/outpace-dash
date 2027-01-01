//! SQLite operations for playback history.

use rusqlite::{Connection, params};

use super::Sqlite;
use crate::history::{Change, Entry, HistoryStore, MAX_ROWS, StoreFuture, Target};

impl HistoryStore for Sqlite {
    fn apply<'a>(&'a self, changes: &'a mut Vec<Change>) -> StoreFuture<'a, ()> {
        Box::pin(async move {
            let batch = std::mem::take(changes);
            let (batch, result) = self
                .run(move |conn| {
                    let result = apply(conn, &batch);
                    (batch, result)
                })
                .await
                .map_err(|_| "SQLite history write task failed".to_owned())?;
            *changes = batch;
            result
        })
    }

    fn list(&self, engine: Option<String>, limit: usize) -> StoreFuture<'_, Vec<Entry>> {
        Box::pin(async move {
            self.run(move |conn| list(conn, engine.as_deref(), limit))
                .await
                .map_err(|_| "the history query failed".to_owned())?
        })
    }

    fn delete(&self, engine: String, target: Option<Target>) -> StoreFuture<'_, usize> {
        Box::pin(async move {
            self.run(move |conn| delete(conn, &engine, target.as_ref()))
                .await
                .map_err(|_| "the history delete failed".to_owned())?
        })
    }
}

fn apply(conn: &mut Connection, changes: &[Change]) -> Result<(), String> {
    let fail = |err: rusqlite::Error| err.to_string();
    let tx = conn.transaction().map_err(fail)?;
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
        let mut named = tx
            .prepare_cached(
                "UPDATE history SET name = ?4
                 WHERE engine = ?1 AND network = ?2 AND stream = ?3 AND name IS NULL",
            )
            .map_err(fail)?;
        for change in changes {
            let (statement, s) = match change {
                Change::Played(s) => (&mut played, s),
                Change::Seen(s) => (&mut seen, s),
                Change::Named(s) => {
                    named
                        .execute(params![s.engine, s.network, s.id, s.name])
                        .map_err(fail)?;
                    continue;
                }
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

fn list(conn: &Connection, engine: Option<&str>, limit: usize) -> Result<Vec<Entry>, String> {
    let fail = |err: rusqlite::Error| err.to_string();
    let mut statement = conn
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

fn delete(conn: &Connection, engine: &str, target: Option<&Target>) -> Result<usize, String> {
    let fail = |err: rusqlite::Error| err.to_string();
    match target {
        None => conn.execute("DELETE FROM history WHERE engine = ?1", params![engine]),
        Some(target) => conn.execute(
            "DELETE FROM history
             WHERE engine = ?1 AND stream = ?2 AND (?3 IS NULL OR network = ?3)",
            params![engine, target.id, target.network],
        ),
    }
    .map_err(fail)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::history::tests::sighting;

    fn store() -> Sqlite {
        Sqlite::open_in_memory().unwrap()
    }

    #[tokio::test]
    async fn storage_port_can_be_awaited_through_a_trait_object() {
        let adapter = store();
        let backend: &dyn HistoryStore = &adapter;
        assert!(backend.list(None, 10).await.unwrap().is_empty());
    }

    #[tokio::test]
    async fn played_bumps_and_seen_only_fills_the_name() {
        let store = store();
        store
            .apply(&mut vec![Change::Played(sighting("a", None, 10))])
            .await
            .unwrap();
        store
            .apply(&mut vec![
                Change::Seen(sighting("a", Some("Synthetic"), 50)),
                Change::Seen(sighting("a", None, 60)),
            ])
            .await
            .unwrap();
        let rows = store.list(None, 10).await.unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(
            (rows[0].name.as_deref(), rows[0].last_played, rows[0].plays),
            (Some("Synthetic"), 10, 1)
        );
        store
            .apply(&mut vec![Change::Played(sighting("a", None, 100))])
            .await
            .unwrap();
        let rows = store.list(None, 10).await.unwrap();
        assert_eq!(
            (rows[0].name.as_deref(), rows[0].last_played, rows[0].plays),
            (Some("Synthetic"), 100, 2)
        );
    }

    #[tokio::test]
    async fn seen_inserts_a_missing_stream() {
        let store = store();
        store
            .apply(&mut vec![Change::Seen(sighting("b", None, 7))])
            .await
            .unwrap();
        assert_eq!(store.list(None, 10).await.unwrap()[0].last_played, 7);
    }

    #[tokio::test]
    async fn named_fills_only_rows_without_a_name() {
        let store = store();
        store
            .apply(&mut vec![
                Change::Played(sighting("a", None, 10)),
                Change::Played(sighting("b", Some("Title"), 20)),
                Change::Named(sighting("a", Some("Channel A"), 99)),
                Change::Named(sighting("b", Some("Channel B"), 99)),
                Change::Named(sighting("gone", Some("Channel C"), 99)),
            ])
            .await
            .unwrap();
        let rows = store.list(None, 10).await.unwrap();
        let rows: Vec<_> = rows
            .iter()
            .map(|r| (r.id.as_str(), r.name.as_deref(), r.last_played, r.plays))
            .collect();
        assert_eq!(
            rows,
            [("b", Some("Title"), 20, 1), ("a", Some("Channel A"), 10, 1)]
        );
    }

    #[tokio::test]
    async fn list_orders_filters_and_limits() {
        let store = store();
        let mut other = sighting("c", None, 30);
        other.engine = "laptop".to_owned();
        store
            .apply(&mut vec![
                Change::Played(sighting("a", None, 10)),
                Change::Played(sighting("b", None, 20)),
                Change::Played(other),
            ])
            .await
            .unwrap();
        let ids: Vec<_> = store
            .list(None, 10)
            .await
            .unwrap()
            .into_iter()
            .map(|e| e.id)
            .collect();
        assert_eq!(ids, ["c", "b", "a"]);
        let home = store.list(Some("home".to_owned()), 1).await.unwrap();
        assert_eq!(home.len(), 1);
        assert_eq!(home[0].id, "b");
    }

    #[tokio::test]
    async fn rows_are_capped() {
        let store = store();
        let mut changes: Vec<_> = (0..MAX_ROWS as i64 + 5)
            .map(|i| Change::Played(sighting(&format!("s{i}"), None, i)))
            .collect();
        store.apply(&mut changes).await.unwrap();
        let rows = store.list(None, MAX_ROWS).await.unwrap();
        assert_eq!(rows.len(), MAX_ROWS);
        assert_eq!(rows.last().unwrap().last_played, 5);
    }

    #[tokio::test]
    async fn delete_removes_one_entry_or_clears_an_engine() {
        let store = store();
        let mut other_engine = sighting("a", None, 30);
        other_engine.engine = "laptop".to_owned();
        let mut other_network = sighting("a", None, 40);
        other_network.network = "bt".to_owned();
        store
            .apply(&mut vec![
                Change::Played(sighting("a", None, 10)),
                Change::Played(sighting("b", None, 20)),
                Change::Played(other_engine),
                Change::Played(other_network),
            ])
            .await
            .unwrap();
        let target = |network: Option<&str>, id: &str| Target {
            network: network.map(str::to_owned),
            id: id.to_owned(),
        };
        // One network only, then a miss.
        assert_eq!(
            store
                .delete("home".to_owned(), Some(target(Some("ace"), "a")))
                .await
                .unwrap(),
            1
        );
        assert_eq!(
            store
                .delete("home".to_owned(), Some(target(Some("ace"), "a")))
                .await
                .unwrap(),
            0
        );
        assert_eq!(
            store.list(Some("home".to_owned()), 10).await.unwrap().len(),
            2
        );
        // Without a network the id goes on every network.
        assert_eq!(
            store
                .delete("home".to_owned(), Some(target(None, "a")))
                .await
                .unwrap(),
            1
        );
        // Clearing leaves other engines alone.
        assert_eq!(store.delete("home".to_owned(), None).await.unwrap(), 1);
        assert!(
            store
                .list(Some("home".to_owned()), 10)
                .await
                .unwrap()
                .is_empty()
        );
        assert_eq!(store.delete("home".to_owned(), None).await.unwrap(), 0);
        let rest = store.list(None, 10).await.unwrap();
        assert_eq!(rest.len(), 1);
        assert_eq!(rest[0].engine, "laptop");
    }

    #[tokio::test]
    async fn configured_backend_reopens_an_existing_database() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("history.sqlite3");
        let legacy = rusqlite::Connection::open(&path).unwrap();
        legacy
            .execute_batch(
                "CREATE TABLE history (
                     engine TEXT NOT NULL,
                     network TEXT NOT NULL,
                     stream TEXT NOT NULL,
                     name TEXT,
                     last_played INTEGER NOT NULL,
                     plays INTEGER NOT NULL DEFAULT 1,
                     PRIMARY KEY (engine, network, stream)
                 ) WITHOUT ROWID;
                 CREATE INDEX history_last_played ON history (last_played DESC);
                 PRAGMA user_version = 1;
                 INSERT INTO history VALUES ('home', 'ace', 'a', 'Synthetic', 1, 1);",
            )
            .unwrap();
        drop(legacy);

        let setting = format!("sqlite:{}", path.display());
        let backend = crate::persistence::from_env(Some(&setting), None, None)
            .await
            .unwrap();
        // The older schema gained the address table.
        assert!(backend.addresses().await.unwrap().is_empty());
        let history = crate::history::History::new(backend);
        let rows = history.list(None, 10).await.unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].name.as_deref(), Some("Synthetic"));
    }
}
