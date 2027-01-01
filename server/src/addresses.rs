//! Link addresses added in the dashboard: names for the addresses players reach an engine at,
//! offered next to the ones from the config file. Served as `/api/addresses`.
//!
//! - **Use.** They only end up in links the app builds. The dashboard never connects to one, so
//!   adding an address cannot turn it into an open proxy.
//! - **Storage.** The configured dashboard backend provides an [`AddressStore`]; every browser
//!   sees the same list. Without a backend the routes answer `503 addresses_unavailable`.
//! - **Bounds.** At most [`MAX_PER_ENGINE`] per configured engine, each URL at most
//!   [`MAX_URL_LEN`] bytes, the longest `base_url` an engine accepts.
//! - **Changes.** `POST` and `DELETE` must come from the dashboard's own origin
//!   ([`crate::guard::same_origin`]) and answer with the whole new list.

use std::sync::Arc;

use axum::body::{Body, to_bytes};
use axum::http::{HeaderMap, Request, StatusCode, Uri};
use axum::response::Response;
use serde::{Deserialize, Serialize};
use serde_json::json;

use crate::config::store::ConfigHandle;
use crate::config::{EngineUrl, validate_name};
use crate::history::{StoreFuture, engine_id, error, json_response};

/// Addresses kept for one engine.
pub const MAX_PER_ENGINE: usize = 16;
const MAX_URL_LEN: usize = 512;
/// Largest `POST` body: the longest name and URL fit, JSON escapes included.
const MAX_BODY: usize = 4 * 1024;

/// One saved address. `url` has no trailing slash and is unique within the engine.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LinkAddress {
    pub engine: String,
    pub name: String,
    pub url: String,
}

/// Link address operations provided by a dashboard persistence backend.
pub trait AddressStore: Send + Sync + 'static {
    /// Every saved address, by engine and name.
    fn addresses(&self) -> StoreFuture<'_, Vec<LinkAddress>>;
    /// Saves `address`, or renames the one with its URL. False when the engine already has
    /// [`MAX_PER_ENGINE`] others.
    fn save_address(&self, address: LinkAddress) -> StoreFuture<'_, bool>;
    /// Removes an address; false when there was none.
    fn remove_address(&self, engine: String, url: String) -> StoreFuture<'_, bool>;
}

/// The saved addresses as the router sees them.
pub struct Addresses {
    config: ConfigHandle,
    /// The store, or why there is none.
    store: Result<Arc<dyn AddressStore>, String>,
}

impl Addresses {
    pub fn new(config: ConfigHandle, store: Result<Arc<dyn AddressStore>, String>) -> Arc<Self> {
        Arc::new(Self { config, store })
    }

    fn store(&self) -> Result<&Arc<dyn AddressStore>, Response> {
        self.store.as_ref().map_err(|reason| {
            error(
                StatusCode::SERVICE_UNAVAILABLE,
                "addresses_unavailable",
                &format!("addresses cannot be saved: {reason}"),
            )
        })
    }

    async fn save(&self, request: Request<Body>) -> Result<Response, Response> {
        check_origin(request.headers())?;
        let store = self.store()?;
        let body = to_bytes(request.into_body(), MAX_BODY)
            .await
            .map_err(|_| invalid("the body is too large or incomplete"))?;
        let mut address: LinkAddress = serde_json::from_slice(&body)
            .map_err(|_| invalid("expected JSON with engine, name and url"))?;
        address.name =
            validate_name(&address.name).map_err(|why| invalid(&format!("the name {why}")))?;
        if address.url.len() > MAX_URL_LEN {
            return Err(invalid(&format!(
                "the address is longer than {MAX_URL_LEN} bytes"
            )));
        }
        address.url = EngineUrl::parse(&address.url)
            .map_err(|why| invalid(&format!("the address {why}")))?
            .as_str()
            .to_owned();
        if self.config.engine(&address.engine).is_none() {
            return Err(error(
                StatusCode::NOT_FOUND,
                "unknown_engine",
                "no such engine",
            ));
        }
        if !store.save_address(address).await.map_err(failed)? {
            return Err(error(
                StatusCode::CONFLICT,
                "too_many_addresses",
                &format!("an engine can have at most {MAX_PER_ENGINE} saved addresses"),
            ));
        }
        listing(store).await
    }

    async fn remove(&self, headers: &HeaderMap, query: &str) -> Result<Response, Response> {
        check_origin(headers)?;
        let store = self.store()?;
        let (engine, url) = parse_remove_query(query)
            .map_err(|why| error(StatusCode::BAD_REQUEST, "invalid_query", &why))?;
        if !store.remove_address(engine, url).await.map_err(failed)? {
            return Err(error(
                StatusCode::NOT_FOUND,
                "not_found",
                "no such saved address",
            ));
        }
        listing(store).await
    }
}

/// `GET /api/addresses`.
pub async fn handle(addresses: Arc<Addresses>) -> Response {
    match addresses.store() {
        Ok(store) => listing(store).await.unwrap_or_else(|response| response),
        Err(response) => response,
    }
}

/// `POST /api/addresses` with `{"engine", "name", "url"}`.
pub async fn handle_save(addresses: Arc<Addresses>, request: Request<Body>) -> Response {
    addresses
        .save(request)
        .await
        .unwrap_or_else(|response| response)
}

/// `DELETE /api/addresses?engine=<id>&url=<url>`.
pub async fn handle_remove(addresses: Arc<Addresses>, headers: HeaderMap, uri: Uri) -> Response {
    addresses
        .remove(&headers, uri.query().unwrap_or_default())
        .await
        .unwrap_or_else(|response| response)
}

async fn listing(store: &Arc<dyn AddressStore>) -> Result<Response, Response> {
    let addresses = store.addresses().await.map_err(failed)?;
    Ok(json_response(
        StatusCode::OK,
        &json!({ "addresses": addresses }),
    ))
}

fn check_origin(headers: &HeaderMap) -> Result<(), Response> {
    if crate::guard::same_origin(headers) {
        return Ok(());
    }
    Err(error(
        StatusCode::FORBIDDEN,
        "cross_origin",
        "state-changing requests must come from the dashboard's own origin",
    ))
}

fn invalid(message: &str) -> Response {
    error(StatusCode::BAD_REQUEST, "invalid_address", message)
}

fn failed(reason: String) -> Response {
    error(
        StatusCode::INTERNAL_SERVER_ERROR,
        "addresses_failed",
        &reason,
    )
}

fn parse_remove_query(query: &str) -> Result<(String, String), String> {
    let mut engine = None;
    let mut url = None;
    for pair in query.split('&') {
        let (key, value) = pair.split_once('=').unwrap_or((pair, ""));
        match key {
            "engine" => engine = Some(engine_id(value)?),
            "url" => {
                url = Some(
                    crate::events::streams::percent_decode(value)
                        .ok_or("url is not valid percent-encoded text")?,
                );
            }
            _ => {}
        }
    }
    Ok((
        engine.ok_or("engine is required")?,
        url.ok_or("url is required")?,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::app::{self, tests::services};
    use crate::assets::MemoryAssets;
    use crate::config::parse_file;
    use crate::persistence::sqlite::Sqlite;
    use axum::Router;
    use axum::http::{Method, header};
    use serde_json::Value;
    use tower::ServiceExt;

    fn router(store: Result<Arc<dyn AddressStore>, String>) -> Router {
        let config = parse_file("[[engine]]\nid = \"home\"\nurl = \"http://engine:6878\"\n");
        let mut services = services(MemoryAssets::default());
        services.addresses = Addresses::new(ConfigHandle::fixed(config.unwrap()), store);
        app::router(services)
    }

    fn with_store() -> Router {
        router(Ok(Arc::new(Sqlite::open_in_memory().unwrap())))
    }

    async fn send(router: &Router, method: Method, query: &str, body: String) -> (u16, Value) {
        let request = Request::builder()
            .method(method)
            .uri(format!("/api/addresses{query}"))
            .header(header::HOST, "127.0.0.1:8080")
            .header(header::ORIGIN, "http://127.0.0.1:8080")
            .body(Body::from(body))
            .unwrap();
        answer(router.clone().oneshot(request).await.unwrap()).await
    }

    async fn answer(response: Response) -> (u16, Value) {
        let status = response.status().as_u16();
        let body = to_bytes(response.into_body(), 1 << 20).await.unwrap();
        (status, serde_json::from_slice(&body).unwrap())
    }

    async fn save(router: &Router, name: &str, url: &str) -> (u16, Value) {
        let body = json!({ "engine": "home", "name": name, "url": url });
        send(router, Method::POST, "", body.to_string()).await
    }

    #[tokio::test]
    async fn saves_renames_and_removes() {
        let router = with_store();
        assert_eq!(
            save(&router, " Tailscale ", "http://100.64.0.10:6878/").await,
            (
                200,
                json!({ "addresses": [
                    { "engine": "home", "name": "Tailscale", "url": "http://100.64.0.10:6878" }
                ]})
            )
        );
        // The same URL again is a rename.
        save(&router, "VPN", "http://100.64.0.10:6878").await;
        save(&router, "proxy", "https://tv.example.com/outpace").await;
        let (status, body) = send(&router, Method::GET, "", String::new()).await;
        assert_eq!(status, 200);
        assert_eq!(body["addresses"][0]["name"], "proxy");
        assert_eq!(body["addresses"][1]["name"], "VPN");

        let query = "?engine=home&url=http%3A%2F%2F100.64.0.10%3A6878";
        let (status, body) = send(&router, Method::DELETE, query, String::new()).await;
        assert_eq!(status, 200);
        assert_eq!(body["addresses"].as_array().unwrap().len(), 1);
        let (status, body) = send(&router, Method::DELETE, query, String::new()).await;
        assert_eq!((status, &body["error"]), (404, &json!("not_found")));
    }

    #[tokio::test]
    async fn refuses_invalid_input() {
        let router = with_store();
        let long = format!("http://a/{}", "x".repeat(MAX_URL_LEN));
        for (name, url) in [
            ("", "http://a"),
            ("a\nb", "http://a"),
            ("VPN", "100.64.0.10:6878"),
            ("VPN", "ftp://a"),
            ("VPN", "http://user:secret@a"),
            ("VPN", "http://a?x=1"),
            ("VPN", long.as_str()),
        ] {
            let (status, body) = save(&router, name, url).await;
            assert_eq!(
                (status, &body["error"]),
                (400, &json!("invalid_address")),
                "{name} {url}"
            );
            assert!(!body["message"].as_str().unwrap().contains("secret"));
        }
        for body in ["{}".to_owned(), " ".repeat(MAX_BODY + 1)] {
            assert_eq!(send(&router, Method::POST, "", body).await.0, 400);
        }
        let other = json!({ "engine": "nas", "name": "VPN", "url": "http://a" }).to_string();
        let (status, body) = send(&router, Method::POST, "", other).await;
        assert_eq!((status, &body["error"]), (404, &json!("unknown_engine")));
        for query in [
            "",
            "?engine=home",
            "?url=http%3A%2F%2Fa",
            "?engine=No&url=a",
        ] {
            let (status, _) = send(&router, Method::DELETE, query, String::new()).await;
            assert_eq!(status, 400, "{query}");
        }
    }

    #[tokio::test]
    async fn an_engine_has_a_bounded_number() {
        let router = with_store();
        for i in 0..MAX_PER_ENGINE {
            assert_eq!(save(&router, "n", &format!("http://a{i}")).await.0, 200);
        }
        let (status, body) = save(&router, "n", "http://b").await;
        assert_eq!(
            (status, &body["error"]),
            (409, &json!("too_many_addresses"))
        );
        // A rename still works when the list is full.
        assert_eq!(save(&router, "renamed", "http://a0").await.0, 200);
    }

    #[tokio::test]
    async fn changes_must_be_same_origin() {
        let router = with_store();
        for method in [Method::POST, Method::DELETE] {
            let request = Request::builder()
                .method(method)
                .uri("/api/addresses?engine=home&url=http%3A%2F%2Fa")
                .header(header::HOST, "127.0.0.1:8080")
                .header(header::ORIGIN, "http://evil.example")
                .body(Body::from(
                    r#"{"engine":"home","name":"n","url":"http://a"}"#,
                ))
                .unwrap();
            let (status, body) = answer(router.clone().oneshot(request).await.unwrap()).await;
            assert_eq!((status, &body["error"]), (403, &json!("cross_origin")));
        }
        let (_, body) = send(&router, Method::GET, "", String::new()).await;
        assert_eq!(body["addresses"], json!([]));
    }

    #[tokio::test]
    async fn without_persistence_the_reason_is_told() {
        let router = router(Err("disabled".to_owned()));
        for (status, body) in [
            send(&router, Method::GET, "", String::new()).await,
            save(&router, "n", "http://a").await,
        ] {
            assert_eq!(
                (status, &body["error"]),
                (503, &json!("addresses_unavailable"))
            );
            assert!(body["message"].as_str().unwrap().contains("disabled"));
        }
    }
}
