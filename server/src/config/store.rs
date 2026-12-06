//! Reads the config file, watches it for changes and publishes immutable snapshots.
//!
//! Readers hold a [`ConfigHandle`]: a `tokio::sync::watch` receiver of `Arc<Snapshot>`. Reading
//! takes a short read lock and clones an `Arc`, so the proxy can look an engine up on every
//! request. A reload builds a whole new snapshot and swaps it in; nothing is mutated in place.
//!
//! The watcher polls instead of using inotify (the `notify` crate): one small read every
//! [`POLL_INTERVAL`] costs next to nothing, needs no dependency, and keeps working where file
//! events do not arrive, such as Docker Desktop bind mounts, network file systems and files
//! replaced by rename. A change is applied only after the same content is seen on two consecutive
//! polls, which debounces editors that write a file in several steps.

use std::hash::{DefaultHasher, Hash, Hasher};
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::Serialize;
use tokio::sync::watch;

use super::{Config, ConfigPath, Engine, Source, parse_file, read_capped, shortcut_engine};

/// How often the watcher reads the config file. A change takes effect within two intervals.
pub const POLL_INTERVAL: Duration = Duration::from_secs(2);

/// The configuration in force, plus the state of the last reload.
#[derive(Debug)]
pub struct Snapshot {
    /// Increases on every applied change; caches keyed on it are invalidated by a reload.
    pub generation: u64,
    pub config: Arc<Config>,
    /// The config file path, whether or not the file exists.
    pub path: PathBuf,
    /// When `config` was loaded (Unix milliseconds).
    pub loaded_at_ms: u64,
    /// Set when the file could not be used; `config` is then the last good configuration.
    pub error: Option<ReloadError>,
}

/// Why the config file could not be used. The message never quotes the file's contents.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ReloadError {
    pub message: String,
    /// When the error was detected (Unix milliseconds).
    pub at_ms: u64,
}

/// Cheap, cloneable read access to the current configuration.
#[derive(Debug, Clone)]
pub struct ConfigHandle {
    rx: watch::Receiver<Arc<Snapshot>>,
}

impl ConfigHandle {
    /// A handle whose configuration never changes, for tests and embedding.
    pub fn fixed(config: Config) -> Self {
        let (_tx, rx) = watch::channel(Arc::new(Snapshot {
            generation: 1,
            config: Arc::new(config),
            path: PathBuf::new(),
            loaded_at_ms: now_ms(),
            error: None,
        }));
        Self { rx }
    }

    /// A handle plus the sender that publishes new configurations, for tests of reloads.
    #[cfg(test)]
    pub(crate) fn for_test(config: Config) -> (watch::Sender<Arc<Snapshot>>, Self) {
        let (tx, rx) = watch::channel(Arc::new(Snapshot {
            generation: 1,
            config: Arc::new(config),
            path: PathBuf::new(),
            loaded_at_ms: now_ms(),
            error: None,
        }));
        (tx, Self { rx })
    }

    /// The current snapshot.
    pub fn snapshot(&self) -> Arc<Snapshot> {
        self.rx.borrow().clone()
    }

    /// Looks a configured engine up by id. The proxy uses this to refuse unknown engines.
    pub fn engine(&self, id: &str) -> Option<Arc<Engine>> {
        self.rx.borrow().config.engine(id).cloned()
    }

    /// A receiver that wakes on every new snapshot, for long-lived tasks such as event feeds.
    pub fn subscribe(&self) -> watch::Receiver<Arc<Snapshot>> {
        self.rx.clone()
    }
}

/// The result of loading the configuration at startup.
pub struct Loaded {
    pub handle: ConfigHandle,
    pub watcher: Watcher,
    /// The file's `listen`, when the file was read successfully.
    pub listen: Option<SocketAddr>,
}

/// Loads the configuration at startup.
///
/// Fatal errors: an explicitly chosen config file that does not exist, and an invalid
/// [`super::ENGINE_ENV`] value when no config file exists (when a file exists the shortcut is
/// unused, so an invalid value is only logged and dropped). An invalid file is not fatal: the server starts with the shortcut engine
/// (or none) and reports the error until the file is fixed.
pub async fn load(path: ConfigPath, shortcut: Option<&str>) -> Result<Loaded, String> {
    let read = read(&path.path).await;
    if matches!(read, Read::Missing) && path.explicit {
        return Err(format!(
            "config file {} does not exist",
            path.path.display()
        ));
    }

    let shortcut = match shortcut
        .filter(|value| !value.trim().is_empty())
        .map(shortcut_engine)
    {
        None => None,
        Some(Ok(engine)) => Some(Arc::new(engine)),
        // No file: the shortcut is the configuration, so a typo must not go unnoticed.
        Some(Err(err)) if matches!(read, Read::Missing) => return Err(err),
        Some(Err(err)) => {
            eprintln!("outpace-dash: config: {err}; ignored because a config file exists");
            None
        }
    };

    let observed = read.observation();
    let (config, error) = match read {
        Read::Missing => (Config::without_file(shortcut.as_ref()), None),
        Read::Text(text) => match parse_file(&text) {
            Ok(config) => (config, None),
            Err(message) => (Config::without_file(shortcut.as_ref()), Some(message)),
        },
        Read::Unreadable(message) => (Config::without_file(shortcut.as_ref()), Some(message)),
    };
    let display = path.path.display();
    match &error {
        Some(message) => eprintln!("outpace-dash: config: {display}: {message}"),
        None if config.source == Source::File => {
            eprintln!(
                "outpace-dash: config: loaded {display}: {}",
                engine_count(&config)
            );
            if shortcut.is_some() {
                eprintln!(
                    "outpace-dash: config: {} is ignored because {display} exists",
                    super::ENGINE_ENV
                );
            }
        }
        None => {}
    }

    let listen = config.listen;
    let now = now_ms();
    let (tx, rx) = watch::channel(Arc::new(Snapshot {
        generation: 1,
        config: Arc::new(config),
        path: path.path.clone(),
        loaded_at_ms: now,
        error: error.map(|message| ReloadError {
            message,
            at_ms: now,
        }),
    }));
    Ok(Loaded {
        handle: ConfigHandle { rx },
        watcher: Watcher {
            path: path.path,
            explicit: path.explicit,
            shortcut,
            tx,
            applied: observed,
            pending: None,
            reported_listen: listen,
            listen_overridden_by: None,
        },
        listen,
    })
}

/// Polls the config file and publishes a new snapshot when it changes.
pub struct Watcher {
    path: PathBuf,
    /// Chosen with `--config` or `OUTPACE_DASH_CONFIG`: removing it is an error.
    explicit: bool,
    /// The `OUTPACE_DASH_ENGINE` engine, used whenever the default-path file is absent.
    shortcut: Option<Arc<Engine>>,
    tx: watch::Sender<Arc<Snapshot>>,
    /// What the current snapshot reflects.
    applied: Observation,
    /// A change seen once, applied when the next poll sees the same thing.
    pending: Option<Observation>,
    /// The file's `listen` last reported, so a change is logged once.
    reported_listen: Option<SocketAddr>,
    listen_overridden_by: Option<&'static str>,
}

impl Watcher {
    /// Records that `--listen` or `OUTPACE_DASH_LISTEN` overrides the file's `listen`, so a
    /// changed `listen` is reported as ignored rather than pending a restart.
    pub fn set_listen_overridden_by(&mut self, source: Option<&'static str>) {
        self.listen_overridden_by = source;
    }

    /// Polls forever. Spawn it once; it never restarts the listener.
    pub async fn run(mut self, interval: Duration) {
        let mut ticker = tokio::time::interval(interval);
        ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        ticker.tick().await;
        loop {
            ticker.tick().await;
            self.poll().await;
        }
    }

    async fn poll(&mut self) {
        let read = read(&self.path).await;
        let observed = read.observation();
        if observed == self.applied {
            self.pending = None;
            return;
        }
        if self.pending.as_ref() != Some(&observed) {
            self.pending = Some(observed);
            return;
        }
        self.pending = None;
        self.applied = observed;
        self.apply(read);
    }

    fn apply(&mut self, read: Read) {
        let display = self.path.display();
        let current = self.tx.borrow().clone();
        let result = match read {
            Read::Text(text) => parse_file(&text),
            // A removed default-path file means "no file": back to the shortcut, or nothing.
            Read::Missing if !self.explicit => Ok(Config::without_file(self.shortcut.as_ref())),
            Read::Missing => Err("the file was removed".to_owned()),
            Read::Unreadable(message) => Err(message),
        };
        let now = now_ms();
        let next = match result {
            Ok(config) => {
                if config.source == Source::File {
                    eprintln!(
                        "outpace-dash: config: reloaded {display}: {}",
                        engine_count(&config)
                    );
                } else {
                    eprintln!(
                        "outpace-dash: config: {display} is gone; using {}",
                        if config.source == Source::Env {
                            super::ENGINE_ENV
                        } else {
                            "no engines"
                        }
                    );
                }
                if config.source == Source::File && config.listen != self.reported_listen {
                    self.reported_listen = config.listen;
                    match self.listen_overridden_by {
                        Some(source) => eprintln!(
                            "outpace-dash: config: listen in {display} is ignored (overridden by {source})"
                        ),
                        None => eprintln!(
                            "outpace-dash: config: listen changed in {display}; it takes effect on restart"
                        ),
                    }
                }
                if self.shortcut.is_some()
                    && config.source == Source::File
                    && current.config.source != Source::File
                {
                    eprintln!(
                        "outpace-dash: config: {} is ignored because {display} exists",
                        super::ENGINE_ENV
                    );
                }
                Snapshot {
                    generation: current.generation + 1,
                    config: Arc::new(config),
                    path: self.path.clone(),
                    loaded_at_ms: now,
                    error: None,
                }
            }
            Err(message) => {
                eprintln!(
                    "outpace-dash: config: {display}: {message}; keeping the last good config"
                );
                Snapshot {
                    generation: current.generation + 1,
                    config: current.config.clone(),
                    path: self.path.clone(),
                    loaded_at_ms: current.loaded_at_ms,
                    error: Some(ReloadError {
                        message,
                        at_ms: now,
                    }),
                }
            }
        };
        self.tx.send_replace(Arc::new(next));
    }
}

/// One read of the config file.
enum Read {
    Missing,
    Text(String),
    Unreadable(String),
}

/// What a read saw, compact enough to keep between polls.
#[derive(Debug, Clone, PartialEq, Eq)]
enum Observation {
    Missing,
    Content { len: usize, hash: u64 },
    Unreadable(String),
}

impl Read {
    fn observation(&self) -> Observation {
        match self {
            Self::Missing => Observation::Missing,
            Self::Text(text) => {
                let mut hasher = DefaultHasher::new();
                text.hash(&mut hasher);
                Observation::Content {
                    len: text.len(),
                    hash: hasher.finish(),
                }
            }
            Self::Unreadable(message) => Observation::Unreadable(message.clone()),
        }
    }
}

async fn read(path: &std::path::Path) -> Read {
    let path = path.to_owned();
    match tokio::task::spawn_blocking(move || read_capped(&path)).await {
        Ok(Ok(None)) => Read::Missing,
        Ok(Ok(Some(text))) => Read::Text(text),
        Ok(Err(message)) => Read::Unreadable(message),
        Err(_) => Read::Unreadable("cannot read the file".to_owned()),
    }
}

fn engine_count(config: &Config) -> String {
    match config.engines.len() {
        1 => "1 engine".to_owned(),
        n => format!("{n} engines"),
    }
}

/// The current time in Unix milliseconds.
pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |elapsed| elapsed.as_millis() as u64)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::SHORTCUT_ENGINE_ID;
    use std::path::Path;

    const ONE: &str = "[[engine]]\nid = \"one\"\nurl = \"http://one:6878\"\n";
    const TWO: &str = "[[engine]]\nid = \"one\"\nurl = \"http://one:6878\"\n\n[[engine]]\nid = \"two\"\nurl = \"http://two:6878\"\n";

    fn explicit(path: &Path) -> ConfigPath {
        ConfigPath {
            path: path.to_owned(),
            explicit: true,
        }
    }

    fn implicit(path: &Path) -> ConfigPath {
        ConfigPath {
            path: path.to_owned(),
            explicit: false,
        }
    }

    fn ids(handle: &ConfigHandle) -> Vec<String> {
        handle
            .snapshot()
            .config
            .engines
            .iter()
            .map(|engine| engine.id.clone())
            .collect()
    }

    #[tokio::test]
    async fn missing_default_file_is_fine() {
        let dir = tempfile::tempdir().unwrap();
        let loaded = load(implicit(&dir.path().join("dash.toml")), None)
            .await
            .unwrap();
        let snapshot = loaded.handle.snapshot();
        assert_eq!(snapshot.config.source, Source::None);
        assert!(snapshot.config.engines.is_empty());
        assert!(snapshot.error.is_none());
        assert_eq!(loaded.listen, None);
    }

    #[tokio::test]
    async fn missing_explicit_file_is_fatal() {
        let dir = tempfile::tempdir().unwrap();
        let err = load(explicit(&dir.path().join("dash.toml")), None)
            .await
            .err()
            .unwrap();
        assert!(err.contains("does not exist"), "{err}");
    }

    #[tokio::test]
    async fn invalid_shortcut_is_fatal_only_without_a_file() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("dash.toml");
        assert!(load(implicit(&file), Some("ftp://outpace")).await.is_err());

        std::fs::write(&file, ONE).unwrap();
        let loaded = load(explicit(&file), Some("not a url")).await.unwrap();
        let snapshot = loaded.handle.snapshot();
        assert_eq!(snapshot.config.source, Source::File);
        assert!(snapshot.error.is_none());
        assert_eq!(ids(&loaded.handle), ["one"]);
    }

    #[tokio::test]
    async fn shortcut_applies_without_a_file_and_the_file_wins() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("dash.toml");

        let loaded = load(implicit(&file), Some("http://outpace:6878"))
            .await
            .unwrap();
        assert_eq!(loaded.handle.snapshot().config.source, Source::Env);
        assert_eq!(ids(&loaded.handle), [SHORTCUT_ENGINE_ID]);
        assert_eq!(
            loaded
                .handle
                .engine(SHORTCUT_ENGINE_ID)
                .unwrap()
                .url
                .as_str(),
            "http://outpace:6878"
        );

        std::fs::write(&file, format!("listen = \"127.0.0.1:9000\"\n{ONE}")).unwrap();
        let loaded = load(implicit(&file), Some("http://outpace:6878"))
            .await
            .unwrap();
        assert_eq!(loaded.handle.snapshot().config.source, Source::File);
        assert_eq!(ids(&loaded.handle), ["one"]);
        assert!(loaded.handle.engine(SHORTCUT_ENGINE_ID).is_none());
        assert_eq!(loaded.listen, Some("127.0.0.1:9000".parse().unwrap()));
    }

    #[tokio::test]
    async fn invalid_file_at_startup_reports_and_falls_back() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("dash.toml");
        std::fs::write(&file, "[[engine]]\nid = \"Bad\"\nurl = \"http://x\"\n").unwrap();
        let loaded = load(explicit(&file), Some("http://outpace:6878"))
            .await
            .unwrap();
        let snapshot = loaded.handle.snapshot();
        assert!(snapshot.error.as_ref().unwrap().message.contains("id"));
        assert_eq!(ids(&loaded.handle), [SHORTCUT_ENGINE_ID]);
        assert_eq!(loaded.listen, None);
    }

    #[tokio::test]
    async fn reloads_on_change_and_keeps_last_good_on_error() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("dash.toml");
        std::fs::write(&file, ONE).unwrap();
        let Loaded {
            handle,
            mut watcher,
            ..
        } = load(explicit(&file), None).await.unwrap();
        assert_eq!(ids(&handle), ["one"]);
        let first = handle.snapshot().generation;

        // Unchanged file: nothing happens.
        watcher.poll().await;
        watcher.poll().await;
        assert_eq!(handle.snapshot().generation, first);

        // A change applies on the second poll that sees it (debounce).
        std::fs::write(&file, TWO).unwrap();
        watcher.poll().await;
        assert_eq!(ids(&handle), ["one"]);
        watcher.poll().await;
        assert_eq!(ids(&handle), ["one", "two"]);
        assert!(handle.snapshot().generation > first);
        assert!(handle.snapshot().error.is_none());

        // An invalid file keeps the last good config and exposes the error.
        std::fs::write(
            &file,
            format!("{TWO}\n[[engine]]\nid = \"one\"\nurl = \"http://x\"\n"),
        )
        .unwrap();
        watcher.poll().await;
        watcher.poll().await;
        let snapshot = handle.snapshot();
        assert_eq!(ids(&handle), ["one", "two"]);
        assert!(
            snapshot
                .error
                .as_ref()
                .unwrap()
                .message
                .contains("duplicate id")
        );

        // Polling the same broken file again changes nothing.
        let generation = snapshot.generation;
        watcher.poll().await;
        watcher.poll().await;
        assert_eq!(handle.snapshot().generation, generation);

        // Fixing it clears the error.
        std::fs::write(&file, ONE).unwrap();
        watcher.poll().await;
        watcher.poll().await;
        assert_eq!(ids(&handle), ["one"]);
        assert!(handle.snapshot().error.is_none());

        // Removing an explicit file keeps the last good config and reports the removal.
        std::fs::remove_file(&file).unwrap();
        watcher.poll().await;
        watcher.poll().await;
        assert_eq!(ids(&handle), ["one"]);
        assert!(
            handle
                .snapshot()
                .error
                .as_ref()
                .unwrap()
                .message
                .contains("removed")
        );
    }

    #[tokio::test]
    async fn debounce_waits_for_stable_content() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("dash.toml");
        std::fs::write(&file, ONE).unwrap();
        let Loaded {
            handle,
            mut watcher,
            ..
        } = load(explicit(&file), None).await.unwrap();

        // A half-written file is seen once, then replaced before it can apply.
        std::fs::write(&file, "[[engine]]\nid = \"one\"\nurl = ").unwrap();
        watcher.poll().await;
        std::fs::write(&file, TWO).unwrap();
        watcher.poll().await;
        assert_eq!(ids(&handle), ["one"]);
        assert!(handle.snapshot().error.is_none());
        watcher.poll().await;
        assert_eq!(ids(&handle), ["one", "two"]);
        assert!(handle.snapshot().error.is_none());
    }

    #[tokio::test]
    async fn removing_a_default_path_file_falls_back_to_the_shortcut() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("dash.toml");
        std::fs::write(&file, "[[engine]]\nid = \"Bad\"\nurl = \"http://x\"\n").unwrap();
        let Loaded {
            handle,
            mut watcher,
            ..
        } = load(implicit(&file), Some("http://outpace:6878"))
            .await
            .unwrap();
        assert!(handle.snapshot().error.is_some());
        std::fs::remove_file(&file).unwrap();
        watcher.poll().await;
        watcher.poll().await;
        let snapshot = handle.snapshot();
        assert!(snapshot.error.is_none(), "{:?}", snapshot.error);
        assert_eq!(snapshot.config.source, Source::Env);
        assert_eq!(ids(&handle), [SHORTCUT_ENGINE_ID]);

        // Likewise after a good file is removed.
        std::fs::write(&file, ONE).unwrap();
        watcher.poll().await;
        watcher.poll().await;
        assert_eq!(ids(&handle), ["one"]);
        std::fs::remove_file(&file).unwrap();
        watcher.poll().await;
        watcher.poll().await;
        assert_eq!(ids(&handle), [SHORTCUT_ENGINE_ID]);
        assert!(handle.snapshot().error.is_none());
    }

    #[tokio::test]
    async fn a_file_created_after_startup_is_picked_up() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("dash.toml");
        let Loaded {
            handle,
            mut watcher,
            ..
        } = load(implicit(&file), Some("http://outpace:6878"))
            .await
            .unwrap();
        assert_eq!(handle.snapshot().config.source, Source::Env);
        std::fs::write(&file, ONE).unwrap();
        watcher.poll().await;
        watcher.poll().await;
        assert_eq!(handle.snapshot().config.source, Source::File);
        assert_eq!(ids(&handle), ["one"]);
    }

    #[tokio::test]
    async fn the_watch_loop_publishes_changes() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("dash.toml");
        std::fs::write(&file, ONE).unwrap();
        let Loaded {
            handle, watcher, ..
        } = load(explicit(&file), None).await.unwrap();
        let mut changes = handle.subscribe();
        let task = tokio::spawn(watcher.run(Duration::from_millis(20)));
        std::fs::write(&file, TWO).unwrap();
        tokio::time::timeout(Duration::from_secs(10), changes.changed())
            .await
            .expect("reload within the timeout")
            .unwrap();
        assert_eq!(ids(&handle), ["one", "two"]);
        task.abort();
    }

    #[test]
    fn fixed_handle_looks_engines_up() {
        let engine = Arc::new(shortcut_engine("http://outpace:6878").unwrap());
        let handle = ConfigHandle::fixed(Config::without_file(Some(&engine)));
        assert_eq!(handle.engine(SHORTCUT_ENGINE_ID), Some(engine));
        assert!(handle.engine("nope").is_none());
    }
}
