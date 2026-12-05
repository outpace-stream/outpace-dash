//! HTTP routes: `/healthz`, `/api/engines`, and the single-page app with an `index.html`
//! fallback.

use std::sync::Arc;

use axum::Router;
use axum::body::Body;
use axum::http::{HeaderValue, Method, StatusCode, Uri, header};
use axum::response::{IntoResponse, Response};
use axum::routing::get;

use crate::VERSION;
use crate::assets::{Asset, AssetSource};
use crate::engines::{self, EnginesApi};

const INDEX: &str = "index.html";
/// Dashboard API routes; unknown ones are 404, never the app's `index.html`.
const API_PREFIX: &str = "api/";
/// Vite's output directory for content-hashed files.
const HASHED_PREFIX: &str = "assets/";
const NO_CACHE: HeaderValue = HeaderValue::from_static("no-cache");
const NO_STORE: HeaderValue = HeaderValue::from_static("no-store");
const IMMUTABLE: HeaderValue = HeaderValue::from_static("public, max-age=31536000, immutable");
const NOSNIFF: HeaderValue = HeaderValue::from_static("nosniff");

/// Builds the router over the given app files and engines API.
pub fn router(assets: Arc<dyn AssetSource>, api: Arc<EnginesApi>) -> Router {
    Router::new()
        .route("/healthz", get(healthz))
        .route("/api/engines", get(move || engines::list(api.clone())))
        .fallback(move |method: Method, uri: Uri| async move { spa(&*assets, &method, &uri) })
}

async fn healthz() -> Response {
    let body = format!(r#"{{"status":"ok","version":"{VERSION}"}}"#);
    (
        [
            (
                header::CONTENT_TYPE,
                HeaderValue::from_static("application/json"),
            ),
            (header::CACHE_CONTROL, NO_STORE),
        ],
        body,
    )
        .into_response()
}

fn spa(assets: &dyn AssetSource, method: &Method, uri: &Uri) -> Response {
    if method != Method::GET && method != Method::HEAD {
        return (
            StatusCode::METHOD_NOT_ALLOWED,
            [(header::ALLOW, HeaderValue::from_static("GET, HEAD"))],
        )
            .into_response();
    }

    let path = uri.path().trim_start_matches('/');
    if path == API_PREFIX.trim_end_matches('/') || path.starts_with(API_PREFIX) {
        return (StatusCode::NOT_FOUND, [(header::CACHE_CONTROL, NO_STORE)]).into_response();
    }
    let traversal = path
        .split(['/', '\\'])
        .any(|segment| segment == ".." || segment == ".");
    if traversal {
        return StatusCode::NOT_FOUND.into_response();
    }

    // Paths are matched undecoded, so an encoded `%2e%2e` never names a file either.
    if !path.is_empty()
        && path != INDEX
        && let Some(asset) = assets.get(path)
    {
        let cache = if path.starts_with(HASHED_PREFIX) {
            IMMUTABLE
        } else {
            NO_CACHE
        };
        return file_response(asset, cache);
    }

    // A missing file must stay a 404: answering it with HTML would hide broken asset links.
    if path != INDEX && (path.starts_with(HASHED_PREFIX) || looks_like_file(path)) {
        return StatusCode::NOT_FOUND.into_response();
    }

    // Any other path is a client-side route.
    match assets.get(INDEX) {
        Some(index) => file_response(index, NO_CACHE),
        None => (
            StatusCode::SERVICE_UNAVAILABLE,
            [(header::CACHE_CONTROL, NO_STORE)],
            "outpace-dash: the web app is not built into this binary (run `pnpm build` in web/)\n",
        )
            .into_response(),
    }
}

/// True when the last path segment has an extension, such as `favicon.svg` or `app.js.map`.
fn looks_like_file(path: &str) -> bool {
    let last = path.rsplit('/').next().unwrap_or_default();
    last.rfind('.')
        .is_some_and(|dot| dot > 0 && dot + 1 < last.len())
}

fn file_response(asset: Asset, cache: HeaderValue) -> Response {
    let content_type = HeaderValue::from_str(&asset.content_type)
        .unwrap_or_else(|_| HeaderValue::from_static("application/octet-stream"));
    let mut response = Response::new(Body::from(asset.body));
    let headers = response.headers_mut();
    headers.insert(header::CONTENT_TYPE, content_type);
    headers.insert(header::CACHE_CONTROL, cache);
    headers.insert(header::X_CONTENT_TYPE_OPTIONS, NOSNIFF);
    // No auth yet, so a hostile page must not be able to frame the dashboard (clickjacking).
    headers.insert(header::X_FRAME_OPTIONS, HeaderValue::from_static("DENY"));
    headers.insert(
        header::CONTENT_SECURITY_POLICY,
        HeaderValue::from_static("frame-ancestors 'none'"),
    );
    headers.insert(
        header::REFERRER_POLICY,
        HeaderValue::from_static("no-referrer"),
    );
    response
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::assets::MemoryAssets;
    use crate::config::store::ConfigHandle;
    use crate::config::{Config, Source};
    use axum::http::Request;
    use tower::ServiceExt;

    const INDEX_HTML: &[u8] = b"<!doctype html><title>dash</title>";
    const APP_JS: &[u8] = b"console.log(1)";

    /// An engines API with no engines.
    pub(crate) fn no_engines() -> Arc<EnginesApi> {
        Arc::new(EnginesApi::new(ConfigHandle::fixed(Config::without_file(
            None,
        ))))
    }

    fn app() -> Router {
        router(
            Arc::new(
                MemoryAssets::default()
                    .with("index.html", "text/html", INDEX_HTML)
                    .with("assets/index-abc123.js", "text/javascript", APP_JS)
                    .with("favicon.svg", "image/svg+xml", b"<svg/>"),
            ),
            no_engines(),
        )
    }

    async fn call(router: Router, method: Method, uri: &str) -> (StatusCode, Response) {
        let request = Request::builder()
            .method(method)
            .uri(uri)
            .body(Body::empty())
            .unwrap();
        let response = router.oneshot(request).await.unwrap();
        (response.status(), response)
    }

    async fn body(response: Response) -> Vec<u8> {
        axum::body::to_bytes(response.into_body(), 1 << 20)
            .await
            .unwrap()
            .to_vec()
    }

    fn header_of(response: &Response, name: header::HeaderName) -> &str {
        response.headers()[name].to_str().unwrap()
    }

    #[tokio::test]
    async fn pages_cannot_be_framed() {
        let (status, response) = call(app(), Method::GET, "/").await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(header_of(&response, header::X_FRAME_OPTIONS), "DENY");
        assert_eq!(
            header_of(&response, header::CONTENT_SECURITY_POLICY),
            "frame-ancestors 'none'"
        );
        assert_eq!(header_of(&response, header::REFERRER_POLICY), "no-referrer");
    }

    #[tokio::test]
    async fn healthz_reports_version() {
        let (status, response) = call(app(), Method::GET, "/healthz").await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(
            header_of(&response, header::CONTENT_TYPE),
            "application/json"
        );
        assert_eq!(header_of(&response, header::CACHE_CONTROL), "no-store");
        let expected = format!(r#"{{"status":"ok","version":"{VERSION}"}}"#);
        assert_eq!(body(response).await, expected.as_bytes());
    }

    #[tokio::test]
    async fn root_and_client_routes_serve_index() {
        for uri in [
            "/",
            "/index.html",
            "/streams",
            "/streams/ace/cid:0123?tab=peers",
        ] {
            let (status, response) = call(app(), Method::GET, uri).await;
            assert_eq!(status, StatusCode::OK, "{uri}");
            assert_eq!(header_of(&response, header::CONTENT_TYPE), "text/html");
            assert_eq!(header_of(&response, header::CACHE_CONTROL), "no-cache");
            assert_eq!(body(response).await, INDEX_HTML, "{uri}");
        }
    }

    #[tokio::test]
    async fn hashed_assets_are_immutable() {
        let (status, response) = call(app(), Method::GET, "/assets/index-abc123.js").await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(
            header_of(&response, header::CONTENT_TYPE),
            "text/javascript"
        );
        assert!(header_of(&response, header::CACHE_CONTROL).contains("immutable"));
        assert_eq!(
            header_of(&response, header::X_CONTENT_TYPE_OPTIONS),
            "nosniff"
        );
        assert_eq!(body(response).await, APP_JS);

        let (_, response) = call(app(), Method::GET, "/favicon.svg").await;
        assert_eq!(header_of(&response, header::CACHE_CONTROL), "no-cache");
    }

    #[tokio::test]
    async fn missing_files_are_404_not_html() {
        for uri in [
            "/assets/gone.js",
            "/assets/anything",
            "/robots.txt",
            "/x/app.js.map",
        ] {
            let (status, _) = call(app(), Method::GET, uri).await;
            assert_eq!(status, StatusCode::NOT_FOUND, "{uri}");
        }
    }

    #[tokio::test]
    async fn traversal_is_refused() {
        for uri in ["/assets/../index.html", "/./favicon.svg", "/x\\..\\y"] {
            let (status, _) = call(app(), Method::GET, uri).await;
            assert!(
                status == StatusCode::NOT_FOUND || status == StatusCode::BAD_REQUEST,
                "{uri}: {status}"
            );
        }
    }

    #[tokio::test]
    async fn head_is_allowed_and_other_methods_are_not() {
        let (status, _) = call(app(), Method::HEAD, "/streams").await;
        assert_eq!(status, StatusCode::OK);
        let (status, response) = call(app(), Method::POST, "/streams").await;
        assert_eq!(status, StatusCode::METHOD_NOT_ALLOWED);
        assert_eq!(header_of(&response, header::ALLOW), "GET, HEAD");
        let (status, _) = call(app(), Method::DELETE, "/healthz").await;
        assert_eq!(status, StatusCode::METHOD_NOT_ALLOWED);
    }

    #[tokio::test]
    async fn engines_route_and_unknown_api_paths() {
        let (status, response) = call(app(), Method::GET, "/api/engines").await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(
            header_of(&response, header::CONTENT_TYPE),
            "application/json"
        );
        let json: serde_json::Value = serde_json::from_slice(&body(response).await).unwrap();
        assert_eq!(json["config"]["source"], serde_json::json!(Source::None));
        assert!(json["config_error"].is_null());
        assert_eq!(json["engines"], serde_json::json!([]));

        let (status, _) = call(app(), Method::POST, "/api/engines").await;
        assert_eq!(status, StatusCode::METHOD_NOT_ALLOWED);
        for uri in ["/api", "/api/", "/api/nope", "/api/engines/x"] {
            let (status, _) = call(app(), Method::GET, uri).await;
            assert_eq!(status, StatusCode::NOT_FOUND, "{uri}");
        }
    }

    #[tokio::test]
    async fn missing_build_is_503() {
        let router = router(Arc::new(MemoryAssets::default()), no_engines());
        let (status, _) = call(router, Method::GET, "/").await;
        assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
    }

    #[test]
    fn file_detection() {
        assert!(looks_like_file("favicon.svg"));
        assert!(looks_like_file("a/b/app.js.map"));
        assert!(!looks_like_file("streams"));
        assert!(!looks_like_file(".hidden"));
        assert!(!looks_like_file("trailing."));
        assert!(!looks_like_file(""));
    }
}
