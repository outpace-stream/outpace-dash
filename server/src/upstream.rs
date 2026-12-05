//! The HTTP and HTTPS client side shared by engine probes (`/api/engines`) and the proxy.
//!
//! TLS is rustls with the `ring` provider (no cmake or C++ toolchain, so the static musl image
//! still builds) and the Mozilla roots from `webpki-roots` compiled in, so the scratch image
//! needs no CA bundle. Only HTTP/1.1 is offered: engines speak nothing else.

use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;
use std::task::{Context, Poll};
use std::time::Duration;

use axum::http::Uri;
use hyper_rustls::{HttpsConnector, HttpsConnectorBuilder};
use hyper_util::client::legacy::connect::HttpConnector;

/// TLS client settings, built once and shared.
pub type Tls = Arc<rustls::ClientConfig>;

/// The connector every engine client uses: TCP (and TLS for `https` engines) with one timeout
/// covering both.
pub type Connector = TimeoutConnector<HttpsConnector<HttpConnector>>;

type BoxError = Box<dyn std::error::Error + Send + Sync>;

/// TLS settings that trust the public web PKI roots.
pub fn default_tls() -> Tls {
    let mut roots = rustls::RootCertStore::empty();
    roots.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
    tls_with_roots(roots)
}

/// The rustls crypto provider. rustls 0.23.48 deprecates `ring` in favour of `aws-lc-rs` (for
/// post-quantum key exchange), but `aws-lc-rs` needs CMake and a larger C toolchain in the static
/// musl image build; the engine keeps `ring` for the same reason.
#[allow(deprecated)]
pub fn crypto_provider() -> Arc<rustls::crypto::CryptoProvider> {
    Arc::new(rustls::crypto::ring::default_provider())
}

/// TLS settings that trust exactly `roots`. ALPN is left empty: the connector builder sets
/// it to `http/1.1`.
pub fn tls_with_roots(roots: rustls::RootCertStore) -> Tls {
    let config = rustls::ClientConfig::builder_with_provider(crypto_provider())
        .with_safe_default_protocol_versions()
        .expect("the ring provider supports the default TLS versions")
        .with_root_certificates(roots)
        .with_no_client_auth();
    Arc::new(config)
}

/// A connector for `http` and `https` engine URLs. `timeout` bounds the TCP connect and the
/// TLS handshake together.
pub fn connector(timeout: Duration, tls: &Tls) -> Connector {
    let mut http = HttpConnector::new();
    // The HTTPS wrapper hands it `https://` URIs too.
    http.enforce_http(false);
    http.set_connect_timeout(Some(timeout));
    http.set_nodelay(true);
    let https = HttpsConnectorBuilder::new()
        .with_tls_config((**tls).clone())
        .https_or_http()
        .enable_http1()
        .wrap_connector(http);
    TimeoutConnector {
        inner: https,
        timeout,
    }
}

/// Wraps a connector so a slow TLS handshake cannot outlive the connect timeout.
#[derive(Clone, Debug)]
pub struct TimeoutConnector<C> {
    inner: C,
    timeout: Duration,
}

impl<C> tower_service::Service<Uri> for TimeoutConnector<C>
where
    C: tower_service::Service<Uri>,
    C::Future: Send + 'static,
    C::Error: Into<BoxError>,
{
    type Response = C::Response;
    type Error = BoxError;
    type Future = Pin<Box<dyn Future<Output = Result<C::Response, BoxError>> + Send>>;

    fn poll_ready(&mut self, cx: &mut Context<'_>) -> Poll<Result<(), BoxError>> {
        self.inner.poll_ready(cx).map_err(Into::into)
    }

    fn call(&mut self, uri: Uri) -> Self::Future {
        // One allocation per new connection, not per request: pooled connections skip this.
        let connecting = self.inner.call(uri);
        let timeout = self.timeout;
        Box::pin(async move {
            match tokio::time::timeout(timeout, connecting).await {
                Ok(result) => result.map_err(Into::into),
                Err(_) => Err(Box::new(std::io::Error::new(
                    std::io::ErrorKind::TimedOut,
                    "connect timed out",
                )) as BoxError),
            }
        })
    }
}

/// The innermost error message, such as "Connection refused (os error 111)".
pub fn root_cause(err: &(dyn std::error::Error + 'static)) -> String {
    let mut current = err;
    while let Some(source) = current.source() {
        current = source;
    }
    current.to_string()
}

/// True when any error in the chain is a timeout.
pub fn is_timeout(err: &(dyn std::error::Error + 'static)) -> bool {
    let mut current = Some(err);
    while let Some(err) = current {
        if err
            .downcast_ref::<std::io::Error>()
            .is_some_and(|io| io.kind() == std::io::ErrorKind::TimedOut)
        {
            return true;
        }
        current = err.source();
    }
    false
}
