//! The HTTP accept loop. It replaces `axum::serve`, which configures no timer, so hyper's
//! header-read timeout never applies there and a client sending its request headers slowly could
//! hold a socket (and a file descriptor) open indefinitely.
//!
//! Only reading the request headers is timed. Bodies, streaming responses and event feeds run as
//! long as they need to.

use std::convert::Infallible;
use std::future::Future;
use std::io;
use std::net::SocketAddr;
use std::pin::pin;
use std::time::Duration;

use axum::Router;
use axum::extract::ConnectInfo;
use axum::routing::future::RouteFuture;
use hyper::Request;
use hyper::body::Incoming;
use hyper_util::rt::{TokioExecutor, TokioIo, TokioTimer};
use hyper_util::server::conn::auto::Builder;
use tokio::net::TcpListener;
use tokio::sync::watch;

/// How long a client may take to send a complete request head, counted from accepting the
/// connection or, on a kept-alive connection, from the end of the previous response.
pub const HEADER_READ_TIMEOUT: Duration = Duration::from_secs(10);

/// How long the graceful shutdown waits for open connections to finish before closing them. A
/// client that stopped reading would otherwise hold a response (and the exit) forever.
pub const DRAIN_TIMEOUT: Duration = Duration::from_secs(10);

/// Serves `router` on `listener` until `shutdown` resolves, then stops accepting, lets every open
/// connection finish its in-flight requests, and returns once they have closed (as
/// `axum::serve(...).with_graceful_shutdown(...)` does), or after `drain_timeout`, closing the
/// connections still open. Handlers see the client address as `ConnectInfo<SocketAddr>`.
pub async fn serve(
    listener: TcpListener,
    router: Router,
    header_read_timeout: Duration,
    drain_timeout: Duration,
    shutdown: impl Future<Output = ()> + Send + 'static,
) -> io::Result<()> {
    // HTTP/1 only, as before (the HTTP/2 features are not built). Pinning the version, and using
    // `serve_connection` rather than `serve_connection_with_upgrades` (which always sniffs), makes
    // hyper start the header timer at once: while sniffing for an HTTP/2 preface the builder waits
    // untimed for a silent client's first bytes. Nothing here uses HTTP upgrades: the proxy drops
    // `Upgrade` as a hop-by-hop header.
    let mut builder = Builder::new(TokioExecutor::new()).http1_only();
    builder
        .http1()
        .timer(TokioTimer::new())
        .header_read_timeout(header_read_timeout);

    // Connections watch `signal_rx` to start their graceful shutdown; each holds a `close_rx` clone,
    // so `close_tx.closed()` resolves once the last one has finished.
    let (signal_tx, signal_rx) = watch::channel(());
    let (close_tx, close_rx) = watch::channel(());
    // Past the drain deadline, sending on this drops every connection still open.
    let (force_tx, force_rx) = watch::channel(false);
    let mut shutdown = pin!(shutdown);

    loop {
        let (tcp, peer) = tokio::select! {
            accepted = listener.accept() => match accepted {
                Ok(accepted) => accepted,
                Err(err) => {
                    handle_accept_error(err).await;
                    continue;
                }
            },
            () = &mut shutdown => break,
        };
        let builder = builder.clone();
        let service = ConnService {
            router: router.clone(),
            peer,
        };
        let mut signal_rx = signal_rx.clone();
        let close_rx = close_rx.clone();
        let mut force_rx = force_rx.clone();
        tokio::spawn(async move {
            let mut conn = pin!(builder.serve_connection(TokioIo::new(tcp), service));
            let mut shutting_down = false;
            loop {
                tokio::select! {
                    // Errors here are per-connection (a client went away, sent garbage or timed
                    // out on its headers); there is nothing to report.
                    _ = conn.as_mut() => break,
                    _ = signal_rx.changed(), if !shutting_down => {
                        shutting_down = true;
                        conn.as_mut().graceful_shutdown();
                    }
                    _ = force_rx.wait_for(|force| *force) => break,
                }
            }
            drop(close_rx);
        });
    }

    drop(listener);
    // Dropping the sender wakes every connection's `changed()` with an error, which is the signal.
    drop(signal_tx);
    drop(signal_rx);
    drop(close_rx);
    drop(force_rx);
    if tokio::time::timeout(drain_timeout, close_tx.closed())
        .await
        .is_err()
    {
        let _ = force_tx.send(true);
        close_tx.closed().await;
    }
    Ok(())
}

/// Accept errors other than a vanished client (for example `EMFILE`) usually clear once some
/// connections close, so wait a moment instead of spinning or exiting. Matches `axum::serve`.
async fn handle_accept_error(err: io::Error) {
    if matches!(
        err.kind(),
        io::ErrorKind::ConnectionRefused
            | io::ErrorKind::ConnectionAborted
            | io::ErrorKind::ConnectionReset
    ) {
        return;
    }
    eprintln!("outpace-dash: accept error: {err}");
    tokio::time::sleep(Duration::from_secs(1)).await;
}

/// One connection's service: the router, with the client address attached to each request.
struct ConnService {
    router: Router,
    peer: SocketAddr,
}

impl hyper::service::Service<Request<Incoming>> for ConnService {
    type Response = axum::response::Response;
    type Error = Infallible;
    type Future = RouteFuture<Infallible>;

    fn call(&self, mut request: Request<Incoming>) -> Self::Future {
        request.extensions_mut().insert(ConnectInfo(self.peer));
        // `Router` is always ready and cheap to clone (it is reference counted).
        tower_service::Service::call(&mut self.router.clone(), request)
    }
}

#[cfg(test)]
mod tests {
    use std::pin::Pin;
    use std::task::{Context, Poll};
    use std::time::Instant;

    use axum::body::{Body, Bytes};
    use axum::routing::get;
    use hyper::body::Frame;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpStream;
    use tokio::sync::oneshot;

    use super::*;

    const TIMEOUT: Duration = Duration::from_millis(300);

    fn router() -> Router {
        Router::new()
            .route(
                "/peer",
                get(|ConnectInfo(peer): ConnectInfo<SocketAddr>| async move { peer.to_string() }),
            )
            .route(
                "/stream",
                get(|| async {
                    Body::new(Ticks {
                        left: 4,
                        sleep: Box::pin(tokio::time::sleep(TIMEOUT)),
                    })
                }),
            )
    }

    /// A body of four `tick` lines, one per header timeout: only the request head is timed.
    struct Ticks {
        left: u32,
        sleep: Pin<Box<tokio::time::Sleep>>,
    }

    impl hyper::body::Body for Ticks {
        type Data = Bytes;
        type Error = Infallible;

        fn poll_frame(
            mut self: Pin<&mut Self>,
            cx: &mut Context<'_>,
        ) -> Poll<Option<Result<Frame<Bytes>, Infallible>>> {
            if self.left == 0 {
                return Poll::Ready(None);
            }
            if self.sleep.as_mut().poll(cx).is_pending() {
                return Poll::Pending;
            }
            self.left -= 1;
            self.sleep
                .as_mut()
                .reset(tokio::time::Instant::now() + TIMEOUT);
            Poll::Ready(Some(Ok(Frame::data(Bytes::from_static(b"tick\n")))))
        }
    }

    async fn start() -> (SocketAddr, oneshot::Sender<()>, tokio::task::JoinHandle<()>) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let (stop_tx, stop_rx) = oneshot::channel::<()>();
        let task = tokio::spawn(async move {
            serve(listener, router(), TIMEOUT, DRAIN_TIMEOUT, async {
                let _ = stop_rx.await;
            })
            .await
            .unwrap();
        });
        (addr, stop_tx, task)
    }

    async fn read_to_end(stream: &mut TcpStream) -> String {
        let mut out = Vec::new();
        let _ = tokio::time::timeout(Duration::from_secs(10), stream.read_to_end(&mut out))
            .await
            .expect("connection was not closed");
        String::from_utf8_lossy(&out).into_owned()
    }

    #[tokio::test]
    async fn closes_a_connection_that_never_finishes_its_headers() {
        let (addr, _stop, _task) = start().await;
        let mut stream = TcpStream::connect(addr).await.unwrap();
        let started = Instant::now();
        stream
            .write_all(b"GET /peer HTTP/1.1\r\nHost: localhost\r\n")
            .await
            .unwrap();
        let response = read_to_end(&mut stream).await;
        let elapsed = started.elapsed();
        assert!(elapsed >= TIMEOUT, "closed too early: {elapsed:?}");
        assert!(!response.contains("200 OK"), "{response}");
    }

    #[tokio::test]
    async fn closes_a_silent_connection() {
        let (addr, _stop, _task) = start().await;
        let mut stream = TcpStream::connect(addr).await.unwrap();
        let started = Instant::now();
        assert_eq!(read_to_end(&mut stream).await, "");
        assert!(started.elapsed() >= TIMEOUT);
    }

    #[tokio::test]
    async fn serves_requests_with_the_client_address() {
        let (addr, _stop, _task) = start().await;
        let mut stream = TcpStream::connect(addr).await.unwrap();
        let local = stream.local_addr().unwrap();
        stream
            .write_all(b"GET /peer HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n")
            .await
            .unwrap();
        let response = read_to_end(&mut stream).await;
        assert!(response.starts_with("HTTP/1.1 200 OK"), "{response}");
        assert!(response.ends_with(&local.to_string()), "{response}");
    }

    #[tokio::test]
    async fn streams_responses_longer_than_the_header_timeout() {
        let (addr, _stop, _task) = start().await;
        let mut stream = TcpStream::connect(addr).await.unwrap();
        stream
            .write_all(b"GET /stream HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n")
            .await
            .unwrap();
        let started = Instant::now();
        let response = read_to_end(&mut stream).await;
        assert!(started.elapsed() >= TIMEOUT * 4);
        assert!(response.starts_with("HTTP/1.1 200 OK"), "{response}");
        assert_eq!(response.matches("tick\n").count(), 4, "{response}");
    }

    /// A body that never ends, in 64 KiB chunks.
    struct Endless;

    impl hyper::body::Body for Endless {
        type Data = Bytes;
        type Error = Infallible;

        fn poll_frame(
            self: Pin<&mut Self>,
            _cx: &mut Context<'_>,
        ) -> Poll<Option<Result<Frame<Bytes>, Infallible>>> {
            Poll::Ready(Some(Ok(Frame::data(Bytes::from(vec![b'x'; 64 * 1024])))))
        }
    }

    #[tokio::test]
    async fn drain_deadline_closes_a_client_that_stopped_reading() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let (stop_tx, stop_rx) = oneshot::channel::<()>();
        let router = Router::new().route("/endless", get(|| async { Body::new(Endless) }));
        let drain = Duration::from_millis(300);
        let task = tokio::spawn(async move {
            serve(listener, router, TIMEOUT, drain, async {
                let _ = stop_rx.await;
            })
            .await
            .unwrap();
        });
        let mut stream = TcpStream::connect(addr).await.unwrap();
        stream
            .write_all(b"GET /endless HTTP/1.1\r\nHost: localhost\r\n\r\n")
            .await
            .unwrap();
        // Never read: the socket buffers fill and the response can never finish.
        tokio::time::sleep(TIMEOUT).await;
        let started = Instant::now();
        stop_tx.send(()).unwrap();
        tokio::time::timeout(Duration::from_secs(5), task)
            .await
            .expect("the server waited on a client that stopped reading")
            .unwrap();
        assert!(started.elapsed() >= drain, "{:?}", started.elapsed());
        drop(stream);
    }

    #[tokio::test]
    async fn graceful_shutdown_finishes_in_flight_responses() {
        let (addr, stop, task) = start().await;
        let mut stream = TcpStream::connect(addr).await.unwrap();
        stream
            .write_all(b"GET /stream HTTP/1.1\r\nHost: localhost\r\n\r\n")
            .await
            .unwrap();
        // Let the request reach the handler, then ask the server to stop.
        tokio::time::sleep(TIMEOUT / 2).await;
        stop.send(()).unwrap();
        let response = read_to_end(&mut stream).await;
        assert_eq!(response.matches("tick\n").count(), 4, "{response}");
        tokio::time::timeout(Duration::from_secs(10), task)
            .await
            .expect("server did not stop")
            .unwrap();
        assert!(TcpStream::connect(addr).await.is_err());
    }
}
