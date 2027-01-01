//! SQLite operations for saved link addresses.

use rusqlite::{Connection, params};

use super::Sqlite;
use crate::addresses::{AddressStore, LinkAddress, MAX_PER_ENGINE};
use crate::history::StoreFuture;

impl AddressStore for Sqlite {
    fn addresses(&self) -> StoreFuture<'_, Vec<LinkAddress>> {
        Box::pin(async move {
            self.run(|conn| list(conn).map_err(|err| err.to_string()))
                .await
                .map_err(|_| "the address query failed".to_owned())?
        })
    }

    fn save_address(&self, address: LinkAddress) -> StoreFuture<'_, bool> {
        Box::pin(async move {
            self.run(move |conn| save(conn, &address).map_err(|err| err.to_string()))
                .await
                .map_err(|_| "saving the address failed".to_owned())?
        })
    }

    fn remove_address(&self, engine: String, url: String) -> StoreFuture<'_, bool> {
        Box::pin(async move {
            self.run(move |conn| {
                conn.execute(
                    "DELETE FROM link_addresses WHERE engine = ?1 AND url = ?2",
                    params![engine, url],
                )
                .map(|rows| rows > 0)
                .map_err(|err| err.to_string())
            })
            .await
            .map_err(|_| "removing the address failed".to_owned())?
        })
    }
}

fn list(conn: &Connection) -> rusqlite::Result<Vec<LinkAddress>> {
    conn.prepare_cached(
        "SELECT engine, name, url FROM link_addresses ORDER BY engine, name COLLATE NOCASE, url",
    )?
    .query_map([], |row| {
        Ok(LinkAddress {
            engine: row.get(0)?,
            name: row.get(1)?,
            url: row.get(2)?,
        })
    })?
    .collect()
}

/// Counts and writes in one statement, so the limit also holds for another process.
fn save(conn: &Connection, address: &LinkAddress) -> rusqlite::Result<bool> {
    let rows = conn.execute(
        "INSERT INTO link_addresses (engine, url, name)
         SELECT ?1, ?2, ?3
         WHERE (SELECT count(*) FROM link_addresses WHERE engine = ?1 AND url <> ?2) < ?4
         ON CONFLICT DO UPDATE SET name = excluded.name",
        params![
            address.engine,
            address.url,
            address.name,
            MAX_PER_ENGINE as i64
        ],
    )?;
    Ok(rows > 0)
}
