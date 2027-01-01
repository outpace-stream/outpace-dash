//! Dashboard-wide persistence configuration and backend selection.

pub(crate) mod sqlite;

use std::path::PathBuf;
use std::sync::Arc;

use crate::addresses::AddressStore;
use crate::history::HistoryStore;

pub const ENV: &str = "OUTPACE_DASH_PERSISTENCE";
const DEFAULT_FILE: &str = "outpace-dash/outpace-dash.sqlite3";

/// A configured backend provides the feature-specific storage ports using shared database
/// resources. Implementations own connection management and schema migrations.
pub trait Persistence: HistoryStore + AddressStore {}

#[derive(Debug, PartialEq, Eq)]
enum Config {
    Sqlite(PathBuf),
}

impl Config {
    fn resolve(
        env: Option<&str>,
        state_home: Option<&str>,
        home: Option<&str>,
    ) -> Result<Self, String> {
        if let Some(value) = nonempty(env) {
            if value.eq_ignore_ascii_case("off") {
                return Err(format!("disabled ({ENV}=off)"));
            }
            // Avoid echoing invalid settings, which might be connection strings with credentials.
            let path = value
                .strip_prefix("sqlite:")
                .ok_or("unsupported persistence backend; use sqlite:<path> or off")?;
            if path.is_empty() {
                return Err("sqlite persistence requires a database path".to_owned());
            }
            return Ok(Self::Sqlite(PathBuf::from(path)));
        }

        // XDG: a relative XDG_STATE_HOME is invalid and ignored.
        let state_dir = nonempty(state_home)
            .filter(|dir| dir.starts_with('/'))
            .map(PathBuf::from)
            .or_else(|| {
                nonempty(home)
                    .filter(|dir| dir.starts_with('/'))
                    .map(|dir| PathBuf::from(dir).join(".local/state"))
            })
            .ok_or_else(|| format!("no state directory; set {ENV} or HOME"))?;
        Ok(Self::Sqlite(state_dir.join(DEFAULT_FILE)))
    }
}

/// Opens the dashboard backend once at startup.
pub async fn from_env(
    env: Option<&str>,
    state_home: Option<&str>,
    home: Option<&str>,
) -> Result<Arc<dyn Persistence>, String> {
    match Config::resolve(env, state_home, home)? {
        Config::Sqlite(path) => tokio::task::spawn_blocking(move || {
            let store = sqlite::Sqlite::open(&path)
                .map_err(|err| format!("cannot open {}: {err}", path.display()))?;
            eprintln!(
                "outpace-dash: persistence: using SQLite at {}",
                path.display()
            );
            Ok(Arc::new(store) as Arc<dyn Persistence>)
        })
        .await
        .map_err(|_| "SQLite initialization failed".to_owned())?,
    }
}

fn nonempty(value: Option<&str>) -> Option<&str> {
    value.map(str::trim).filter(|v| !v.is_empty())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn config_prefers_env_then_xdg_then_home() {
        let sqlite = |path| Config::Sqlite(PathBuf::from(path));
        assert_eq!(
            Config::resolve(Some("sqlite:/data/h.db"), Some("/s"), Some("/h")),
            Ok(sqlite("/data/h.db"))
        );
        assert_eq!(
            Config::resolve(None, Some("/s"), Some("/h")),
            Ok(sqlite("/s/outpace-dash/outpace-dash.sqlite3"))
        );
        assert_eq!(
            Config::resolve(Some(" "), Some("relative"), Some("/h")),
            Ok(sqlite("/h/.local/state/outpace-dash/outpace-dash.sqlite3"))
        );
        assert!(Config::resolve(None, None, None).is_err());
    }

    #[test]
    fn rejects_disabled_or_unsupported_backends_without_echoing_credentials() {
        assert_eq!(
            Config::resolve(Some("OFF"), Some("/s"), Some("/h")),
            Err(format!("disabled ({ENV}=off)"))
        );
        assert_eq!(
            Config::resolve(
                Some("postgres://user:secret@example.invalid/db"),
                None,
                None
            ),
            Err("unsupported persistence backend; use sqlite:<path> or off".to_owned())
        );
        assert!(Config::resolve(Some("sqlite:"), None, None).is_err());
    }
}
