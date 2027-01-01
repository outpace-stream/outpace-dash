//! `GET /api/engines`: the configured engines, read-only, with reachability and version.
//!
//! Engines are probed on demand, never in a background loop, so an idle dashboard sends no
//! traffic. Results are cached for [`PROBE_TTL`]. When they go stale, one refresh task probes
//! the stale engines (at most [`MAX_CONCURRENT_PROBES`] at a time, each bounded by
//! [`PROBE_TIMEOUT`], the whole refresh by [`REFRESH_DEADLINE`]) while requests keep answering
//! from the cache, so a hung engine never stalls callers. Only a request for an engine with no
//! result yet (first request, or after a config reload) waits for the refresh, and never longer
//! than the deadline. The refresh task is detached from the request that started it so a dropped
//! request cannot leave the cache half-updated; the deadline bounds its lifetime.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use axum::body::Bytes;
use axum::http::{HeaderValue, Request, StatusCode, Uri, header};
use axum::response::{IntoResponse, Response};
use http_body_util::{BodyExt, Empty, Limited};
use hyper_util::client::legacy::Client;
use hyper_util::rt::TokioExecutor;
use serde::{Deserialize, Serialize};
use tokio::sync::{Semaphore, watch};
use tokio::task::JoinSet;

use crate::config::store::{ConfigHandle, now_ms};
use crate::config::{Engine, Source};
use crate::outbound;
use crate::upstream::{self, Connector, Tls, root_cause};

/// How long a probe result is reused.
pub const PROBE_TTL: Duration = Duration::from_secs(5);
/// Upper bound on one engine's probe, both requests included.
pub const PROBE_TIMEOUT: Duration = Duration::from_secs(2);
/// Upper bound on one refresh of every stale engine.
pub const REFRESH_DEADLINE: Duration = Duration::from_secs(6);
/// Engines probed in parallel.
pub const MAX_CONCURRENT_PROBES: usize = 8;
/// Largest `/healthz` body read while probing (the engine answers "ok").
const MAX_HEALTHZ_BYTES: usize = 4 * 1024;
/// Largest `/engine` body read while probing.
const MAX_SUMMARY_BYTES: usize = 64 * 1024;
const MAX_VERSION_LEN: usize = 64;

type HttpClient = Client<Connector, Empty<Bytes>>;

#[derive(Debug, Clone, Copy)]
struct Timing {
    ttl: Duration,
    probe_timeout: Duration,
    refresh_deadline: Duration,
}

/// Shared state of the engines API.
pub struct EnginesApi {
    config: ConfigHandle,
    client: HttpClient,
    timing: Timing,
    cache: Mutex<ProbeCache>,
    /// Bumped whenever a refresh ends; requests waiting for first results watch it.
    refreshed: watch::Sender<u64>,
}

#[derive(Default)]
struct ProbeCache {
    generation: u64,
    entries: HashMap<String, CachedStatus>,
    refreshing: bool,
}

struct CachedStatus {
    probed: Instant,
    status: EngineStatus,
}

/// What the last probe of one engine found.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct EngineStatus {
    /// The engine answered `GET /healthz` with a success status.
    pub reachable: bool,
    /// The engine version from `GET /engine`, when the engine offers that route.
    pub version: Option<String>,
    /// Why the engine is not reachable, or was not probed.
    pub error: Option<String>,
    /// The `/healthz` status code, when the engine answered at all.
    pub http_status: Option<u16>,
    /// Round trip of `/healthz` in milliseconds.
    pub latency_ms: Option<u64>,
    /// When the probe ran (Unix milliseconds); null before the first probe finishes.
    pub checked_at_ms: Option<u64>,
    /// This server's own address towards the engine (see [`crate::outbound`]), which the engine
    /// lists as the address of viewers playing through the dashboard. Worked out once per
    /// engine and config generation, on the first successful probe.
    pub dashboard_address: Option<String>,
}

impl EngineStatus {
    fn unreachable(error: &str, http_status: Option<u16>) -> Self {
        Self {
            reachable: false,
            version: None,
            error: Some(error.to_owned()),
            http_status,
            latency_ms: None,
            checked_at_ms: Some(now_ms()),
            dashboard_address: None,
        }
    }

    fn not_checked() -> Self {
        Self {
            checked_at_ms: None,
            ..Self::unreachable("not checked yet", None)
        }
    }
}

/// The response body. Flat on purpose: the web app's parser (`web/src/lib/engines.ts`) reads
/// `engines[].{id,name,public_url,addresses,direct_video,reachable,version}` and `config_error`; the rest is detail.
#[derive(Serialize)]
struct EnginesResponse<'a> {
    engines: Vec<EngineView<'a>>,
    /// Why the config file could not be used; the engines are then the last good config.
    config_error: Option<&'a str>,
    config: ConfigState,
}

#[derive(Serialize)]
struct ConfigState {
    source: Source,
    path: String,
    generation: u64,
    loaded_at_ms: u64,
    error_at_ms: Option<u64>,
}

/// The public face of an engine: never its connection URL or token.
#[derive(Serialize)]
struct EngineView<'a> {
    id: &'a str,
    name: &'a str,
    public_url: Option<&'a str>,
    /// More addresses a viewer can pick, in config order.
    addresses: Vec<AddressView<'a>>,
    /// The browser loads HLS from `public_url` directly instead of through the proxy.
    direct_video: bool,
    #[serde(flatten)]
    status: EngineStatus,
}

#[derive(Serialize)]
struct AddressView<'a> {
    name: &'a str,
    url: &'a str,
}

impl EnginesApi {
    pub fn new(config: ConfigHandle, tls: &Tls) -> Self {
        Self::with_timing(
            config,
            tls,
            Timing {
                ttl: PROBE_TTL,
                probe_timeout: PROBE_TIMEOUT,
                refresh_deadline: REFRESH_DEADLINE,
            },
        )
    }

    fn with_timing(config: ConfigHandle, tls: &Tls, timing: Timing) -> Self {
        let connector = upstream::connector(timing.probe_timeout, tls);
        let client = Client::builder(TokioExecutor::new())
            .pool_idle_timeout(Duration::from_secs(30))
            .pool_max_idle_per_host(1)
            .build(connector);
        Self {
            config,
            client,
            timing,
            cache: Mutex::new(ProbeCache::default()),
            refreshed: watch::Sender::new(0),
        }
    }

    /// The config handle, shared with other routes.
    pub fn config(&self) -> &ConfigHandle {
        &self.config
    }

    fn cache(&self) -> MutexGuard<'_, ProbeCache> {
        // Nothing panics while holding the lock, but never let a poisoned lock break the route.
        self.cache
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// Builds the response from the cache, starting a refresh when results are stale.
    async fn render(self: &Arc<Self>) -> Response {
        let mut refreshed = self.refreshed.subscribe();
        let wait = {
            let mut cache = self.cache();
            // Read the snapshot under the lock, so the cache generation and the engines agree.
            let snapshot = self.config.snapshot();
            if cache.generation != snapshot.generation {
                cache.generation = snapshot.generation;
                cache.entries.clear();
            }
            let stale: Vec<Arc<Engine>> = snapshot
                .config
                .engines
                .iter()
                .filter(|engine| {
                    cache
                        .entries
                        .get(&engine.id)
                        .is_none_or(|entry| entry.probed.elapsed() >= self.timing.ttl)
                })
                .cloned()
                .collect();
            let missing = snapshot
                .config
                .engines
                .iter()
                .any(|engine| !cache.entries.contains_key(&engine.id));
            if !stale.is_empty() && !cache.refreshing {
                cache.refreshing = true;
                tokio::spawn(self.clone().refresh(snapshot.generation, stale));
            }
            missing && cache.refreshing
        };
        if wait {
            let _ = tokio::time::timeout(
                self.timing.refresh_deadline + Duration::from_millis(500),
                refreshed.changed(),
            )
            .await;
        }

        let cache = self.cache();
        let snapshot = self.config.snapshot();
        let fresh = cache.generation == snapshot.generation;
        let body = EnginesResponse {
            engines: snapshot
                .config
                .engines
                .iter()
                .map(|engine| EngineView {
                    id: &engine.id,
                    name: &engine.name,
                    public_url: engine.public_url.as_ref().map(|url| url.as_str()),
                    addresses: engine
                        .addresses
                        .iter()
                        .map(|address| AddressView {
                            name: &address.name,
                            url: address.url.as_str(),
                        })
                        .collect(),
                    direct_video: engine.direct_video,
                    status: cache
                        .entries
                        .get(&engine.id)
                        .filter(|_| fresh)
                        .map_or_else(EngineStatus::not_checked, |entry| entry.status.clone()),
                })
                .collect(),
            config_error: snapshot.error.as_ref().map(|error| error.message.as_str()),
            config: ConfigState {
                source: snapshot.config.source,
                path: snapshot.path.display().to_string(),
                generation: snapshot.generation,
                loaded_at_ms: snapshot.loaded_at_ms,
                error_at_ms: snapshot.error.as_ref().map(|error| error.at_ms),
            },
        };
        json_response(&body)
    }

    /// Probes `engines` and stores the results under `generation`.
    async fn refresh(self: Arc<Self>, generation: u64, engines: Vec<Arc<Engine>>) {
        // Clears `refreshing` and wakes waiters however this task ends.
        let _done = RefreshDone(self.clone());
        let started = Instant::now();
        let permits = Arc::new(Semaphore::new(MAX_CONCURRENT_PROBES));
        let mut probes = JoinSet::new();
        for engine in &engines {
            // Reuse the address found earlier in this generation; a config reload clears it.
            let known = {
                let cache = self.cache();
                (cache.generation == generation)
                    .then(|| cache.entries.get(&engine.id))
                    .flatten()
                    .and_then(|entry| entry.status.dashboard_address.clone())
            };
            let client = self.client.clone();
            let permits = permits.clone();
            let engine = engine.clone();
            let timeout = self.timing.probe_timeout;
            probes.spawn(async move {
                let _permit = permits.acquire_owned().await;
                let status = probe(&client, &engine, timeout, known).await;
                (engine.id.clone(), status)
            });
        }

        let deadline = tokio::time::sleep(self.timing.refresh_deadline);
        tokio::pin!(deadline);
        loop {
            tokio::select! {
                joined = probes.join_next() => match joined {
                    Some(Ok((id, status))) => self.store(generation, id, status),
                    Some(Err(_)) => {}
                    None => break,
                },
                () = &mut deadline => break,
            }
        }
        // Dropping the set aborts probes still running at the deadline.
        drop(probes);

        let mut cache = self.cache();
        if cache.generation == generation {
            for engine in &engines {
                let unfinished = cache
                    .entries
                    .get(&engine.id)
                    .is_none_or(|entry| entry.probed < started);
                if unfinished {
                    cache.entries.insert(
                        engine.id.clone(),
                        CachedStatus {
                            probed: Instant::now(),
                            status: EngineStatus::unreachable("timed out", None),
                        },
                    );
                }
            }
        }
    }

    fn store(&self, generation: u64, id: String, status: EngineStatus) {
        let mut cache = self.cache();
        if cache.generation == generation {
            cache.entries.insert(
                id,
                CachedStatus {
                    probed: Instant::now(),
                    status,
                },
            );
        }
    }
}

struct RefreshDone(Arc<EnginesApi>);

impl Drop for RefreshDone {
    fn drop(&mut self) {
        self.0.cache().refreshing = false;
        self.0
            .refreshed
            .send_modify(|count| *count = count.wrapping_add(1));
    }
}

/// `GET /api/engines`.
pub async fn list(api: Arc<EnginesApi>) -> Response {
    api.render().await
}

fn json_response<T: Serialize>(body: &T) -> Response {
    match serde_json::to_vec(body) {
        Ok(json) => (
            [
                (
                    header::CONTENT_TYPE,
                    HeaderValue::from_static("application/json"),
                ),
                (header::CACHE_CONTROL, HeaderValue::from_static("no-store")),
            ],
            json,
        )
            .into_response(),
        Err(_) => StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    }
}

async fn probe(
    client: &HttpClient,
    engine: &Engine,
    timeout: Duration,
    known_address: Option<String>,
) -> EngineStatus {
    match tokio::time::timeout(timeout, probe_http(client, engine, known_address)).await {
        Ok(status) => status,
        Err(_) => EngineStatus::unreachable("timed out", None),
    }
}

async fn probe_http(
    client: &HttpClient,
    engine: &Engine,
    known_address: Option<String>,
) -> EngineStatus {
    let healthz = match engine.url.join("/healthz") {
        Ok(uri) => uri,
        Err(err) => return EngineStatus::unreachable(&err, None),
    };
    let started = Instant::now();
    let response = match client.request(get(healthz)).await {
        Ok(response) => response,
        Err(err) => return EngineStatus::unreachable(&root_cause(&err), None),
    };
    let latency_ms = started.elapsed().as_millis() as u64;
    let code = response.status();
    // Read the short body (under a cap) so the connection goes back to the pool.
    let _ = Limited::new(response.into_body(), MAX_HEALTHZ_BYTES)
        .collect()
        .await;
    if !code.is_success() {
        let hint = if code == StatusCode::FORBIDDEN {
            " (is the engine's OUTPACE_ALLOWED_HOSTS missing this host name?)"
        } else {
            ""
        };
        return EngineStatus::unreachable(
            &format!("/healthz answered HTTP {}{hint}", code.as_u16()),
            Some(code.as_u16()),
        );
    }

    let version = match engine.url.join("/engine") {
        Ok(uri) => engine_version(client, uri).await,
        Err(_) => None,
    };
    let dashboard_address = match known_address {
        Some(address) => Some(address),
        None => match outbound::host_port(engine.url.authority(), engine.url.is_https()) {
            Some((host, port)) => outbound::address_towards(host, port)
                .await
                .map(|ip| ip.to_string()),
            None => None,
        },
    };
    EngineStatus {
        reachable: true,
        version,
        http_status: Some(code.as_u16()),
        error: None,
        latency_ms: Some(latency_ms),
        checked_at_ms: Some(now_ms()),
        dashboard_address,
    }
}

/// The `version` field of the engine's JSON summary. Engines without `GET /engine`
/// (outpace-stream/outpace-engine#699) answer 404, which means "version unknown".
async fn engine_version(client: &HttpClient, uri: Uri) -> Option<String> {
    #[derive(Deserialize)]
    struct Summary {
        version: Option<String>,
    }
    let response = client.request(get(uri)).await.ok()?;
    if !response.status().is_success() {
        return None;
    }
    let body = Limited::new(response.into_body(), MAX_SUMMARY_BYTES)
        .collect()
        .await
        .ok()?
        .to_bytes();
    let version = serde_json::from_slice::<Summary>(&body).ok()?.version?;
    let version = version.trim();
    (!version.is_empty()
        && version.len() <= MAX_VERSION_LEN
        && !version.chars().any(char::is_control))
    .then(|| version.to_owned())
}

fn get(uri: Uri) -> Request<Empty<Bytes>> {
    let mut request = Request::new(Empty::new());
    *request.uri_mut() = uri;
    request
        .headers_mut()
        .insert(header::ACCEPT, HeaderValue::from_static("application/json"));
    request
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::{Config, parse_file};
    use axum::Router;
    use axum::routing::get as get_route;
    use std::sync::atomic::{AtomicUsize, Ordering};

    /// A local stand-in engine on 127.0.0.1. Counts `/healthz` hits; `hang` never answers.
    async fn stub_engine(
        summary: Option<&'static str>,
        healthz: StatusCode,
        hang: bool,
    ) -> (String, Arc<AtomicUsize>) {
        let hits = Arc::new(AtomicUsize::new(0));
        let counter = hits.clone();
        let mut router = Router::new().route(
            "/healthz",
            get_route(move || {
                counter.fetch_add(1, Ordering::SeqCst);
                async move {
                    if hang {
                        std::future::pending::<()>().await;
                    }
                    (healthz, "ok")
                }
            }),
        );
        if let Some(summary) = summary {
            router = router.route("/engine", get_route(move || async move { summary }));
        }
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
        (format!("http://{addr}"), hits)
    }

    /// An address with nothing listening.
    async fn closed_port() -> String {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        drop(listener);
        format!("http://{addr}")
    }

    fn api(file: &str) -> Arc<EnginesApi> {
        api_with_tls(file, &upstream::default_tls())
    }

    fn api_with_tls(file: &str, tls: &Tls) -> Arc<EnginesApi> {
        let config: Config = parse_file(file).unwrap();
        Arc::new(EnginesApi::new(ConfigHandle::fixed(config), tls))
    }

    async fn call(api: Arc<EnginesApi>) -> serde_json::Value {
        let response = list(api).await;
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
        let body = axum::body::to_bytes(response.into_body(), 1 << 20)
            .await
            .unwrap();
        serde_json::from_slice(&body).unwrap()
    }

    #[tokio::test]
    async fn lists_engines_flat_and_never_secrets() {
        let (up, _) = stub_engine(
            Some(r#"{"version":"1.6.0","uptime_s":3}"#),
            StatusCode::OK,
            false,
        )
        .await;
        let (old, _) = stub_engine(None, StatusCode::OK, false).await;
        let (guarded, _) = stub_engine(None, StatusCode::FORBIDDEN, false).await;
        let down = closed_port().await;
        let tls_router = Router::new()
            .route("/healthz", get_route(|| async { "ok" }))
            .route("/engine", get_route(|| async { r#"{"version":"1.7.0"}"# }));
        let (tls_addr, tls) = crate::testutil::serve_tls(tls_router).await;
        let tls_port = tls_addr.port();
        let file = format!(
            r#"
[[engine]]
id = "up"
name = "Up"
url = "{up}"
public_url = "http://192.168.1.10:6878"
addresses = [{{ name = "VPN", url = "http://100.64.0.10:6878" }}]
direct_video = true
token = "s3cret-token-value"

[[engine]]
id = "old"
url = "{old}"

[[engine]]
id = "guarded"
url = "{guarded}"

[[engine]]
id = "down"
url = "{down}"

[[engine]]
id = "tls"
url = "https://localhost:{tls_port}"
"#
        );
        let json = call(api_with_tls(&file, &tls)).await;
        let text = json.to_string();
        assert!(!text.contains("s3cret"), "{text}");
        assert!(!text.contains("token"), "{text}");
        assert!(!text.contains(&up), "connection URLs stay private: {text}");

        assert!(json["config_error"].is_null());
        assert_eq!(json["config"]["source"], "file");
        let engines = json["engines"].as_array().unwrap();
        let ids: Vec<_> = engines.iter().map(|e| e["id"].as_str().unwrap()).collect();
        assert_eq!(ids, ["up", "old", "guarded", "down", "tls"]);

        let up = &engines[0];
        assert_eq!(up["name"], "Up");
        assert_eq!(up["public_url"], "http://192.168.1.10:6878");
        assert_eq!(up["direct_video"], true);
        assert_eq!(
            up["addresses"],
            serde_json::json!([{ "name": "VPN", "url": "http://100.64.0.10:6878" }])
        );
        assert!(up["url"].is_null(), "the connection URL stays private");
        assert_eq!(up["reachable"], true);
        assert_eq!(up["version"], "1.6.0");
        // The stub listens on loopback, so the engine would see the dashboard as 127.0.0.1.
        assert_eq!(up["dashboard_address"], "127.0.0.1");
        assert_eq!(up["http_status"], 200);
        assert!(up["error"].is_null());
        assert!(up["latency_ms"].is_u64() && up["checked_at_ms"].is_u64());

        let old = &engines[1];
        assert_eq!(old["reachable"], true);
        assert!(old["version"].is_null(), "no /engine route yet");
        assert!(old["public_url"].is_null());
        assert_eq!(old["direct_video"], false, "off by default");
        assert_eq!(old["name"], "old");

        let guarded = &engines[2];
        assert_eq!(guarded["reachable"], false);
        assert_eq!(guarded["http_status"], 403);
        assert!(
            guarded["error"]
                .as_str()
                .unwrap()
                .contains("OUTPACE_ALLOWED_HOSTS")
        );

        assert_eq!(engines[3]["reachable"], false);
        assert!(engines[3]["error"].is_string());
        assert!(engines[3]["dashboard_address"].is_null());

        assert_eq!(engines[4]["reachable"], true, "https engines are probed");
        assert_eq!(engines[4]["version"], "1.7.0");

        // The same https engine with only the public roots: its self-signed certificate fails.
        let json = call(api(&file)).await;
        assert_eq!(json["engines"][4]["reachable"], false);
        assert!(json["engines"][4]["error"].is_string());
    }

    #[tokio::test]
    async fn probes_are_cached_and_shared() {
        let (url, hits) = stub_engine(None, StatusCode::OK, false).await;
        let api = api(&format!("[[engine]]\nid = \"a\"\nurl = \"{url}\"\n"));
        let (first, second) = tokio::join!(call(api.clone()), call(api.clone()));
        assert_eq!(first["engines"][0]["reachable"], true);
        assert_eq!(second["engines"][0]["reachable"], true);
        call(api.clone()).await;
        assert_eq!(hits.load(Ordering::SeqCst), 1, "one probe within the TTL");
    }

    #[tokio::test]
    async fn a_hung_engine_does_not_stall_callers() {
        let (good, good_hits) = stub_engine(None, StatusCode::OK, false).await;
        let (hung, _) = stub_engine(None, StatusCode::OK, true).await;
        let config = parse_file(&format!(
            "[[engine]]\nid = \"good\"\nurl = \"{good}\"\n\n[[engine]]\nid = \"hung\"\nurl = \"{hung}\"\n"
        ))
        .unwrap();
        let api = Arc::new(EnginesApi::with_timing(
            ConfigHandle::fixed(config),
            &upstream::default_tls(),
            Timing {
                ttl: Duration::ZERO,
                probe_timeout: Duration::from_secs(30),
                refresh_deadline: Duration::from_millis(300),
            },
        ));

        // The first request waits for first results, bounded by the refresh deadline.
        let started = Instant::now();
        let json = call(api.clone()).await;
        assert!(started.elapsed() < Duration::from_secs(5));
        assert_eq!(json["engines"][0]["reachable"], true);
        assert_eq!(json["engines"][1]["reachable"], false);
        assert_eq!(json["engines"][1]["error"], "timed out");

        // Results are now stale (TTL zero): requests answer from the cache at once while a
        // single refresh runs against the hung engine.
        let started = Instant::now();
        let json = call(api.clone()).await;
        call(api.clone()).await;
        assert!(
            started.elapsed() < Duration::from_millis(250),
            "{:?}",
            started.elapsed()
        );
        assert_eq!(json["engines"][0]["reachable"], true);
        tokio::time::sleep(Duration::from_millis(100)).await;
        assert_eq!(good_hits.load(Ordering::SeqCst), 2, "one refresh in flight");
    }

    #[tokio::test]
    async fn reports_the_config_error() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("dash.toml");
        std::fs::write(&file, "[[engine]]\nid = \"a\"\nurl = \"http://u:pw@x\"\n").unwrap();
        let loaded = crate::config::store::load(
            crate::config::ConfigPath {
                path: file,
                explicit: true,
            },
            None,
        )
        .await
        .unwrap();
        let json = call(Arc::new(EnginesApi::new(
            loaded.handle,
            &upstream::default_tls(),
        )))
        .await;
        let message = json["config_error"].as_str().unwrap();
        assert!(message.contains("credentials"), "{message}");
        assert!(json["config"]["error_at_ms"].is_u64());
        assert!(!json.to_string().contains("pw@"));
        assert_eq!(json["config"]["source"], "none");
        assert!(json["engines"].as_array().unwrap().is_empty());
    }
}
