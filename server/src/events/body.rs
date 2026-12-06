//! A browser's `/api/events` response body: frames from its bounded queue, a `: keep-alive`
//! comment after [`super::Settings::heartbeat`] of silence, and the final `lagged` frame when
//! the hub dropped it for falling behind. Dropping the body (the browser left) unregisters it.

use std::convert::Infallible;
use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;
use std::sync::atomic::Ordering;
use std::task::{Context, Poll};
use std::time::Duration;

use axum::body::Bytes;
use hyper::body::{Body, Frame};
use tokio::sync::mpsc;
use tokio::time::{Instant, Sleep};

use super::hub::{Hub, Shared};

const KEEP_ALIVE: &[u8] = b": keep-alive\n\n";

pub struct Feed {
    rx: mpsc::Receiver<Bytes>,
    shared: Arc<Shared>,
    lagged_sent: bool,
    heartbeat: Duration,
    sleep: Pin<Box<Sleep>>,
    hub: Arc<Hub>,
    id: u64,
}

impl Feed {
    pub(super) fn new(
        rx: mpsc::Receiver<Bytes>,
        shared: Arc<Shared>,
        heartbeat: Duration,
        hub: Arc<Hub>,
        id: u64,
    ) -> Self {
        Self {
            rx,
            shared,
            lagged_sent: false,
            heartbeat,
            sleep: Box::pin(tokio::time::sleep(heartbeat)),
            hub,
            id,
        }
    }
}

impl Drop for Feed {
    fn drop(&mut self) {
        self.hub.leave(self.id);
    }
}

impl Body for Feed {
    type Data = Bytes;
    type Error = Infallible;

    fn poll_frame(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
    ) -> Poll<Option<Result<Frame<Bytes>, Infallible>>> {
        let this = &mut *self;
        // At shutdown the feed ends at once, even with frames still queued, so a browser that
        // stopped reading cannot hold the graceful drain.
        if this.hub.closing() {
            return Poll::Ready(None);
        }
        match this.rx.poll_recv(cx) {
            Poll::Ready(Some(bytes)) => {
                this.shared.queued.fetch_sub(bytes.len(), Ordering::Relaxed);
                let next = Instant::now() + this.heartbeat;
                this.sleep.as_mut().reset(next);
                Poll::Ready(Some(Ok(Frame::data(bytes))))
            }
            Poll::Ready(None) => {
                if !this.lagged_sent {
                    this.lagged_sent = true;
                    if let Some(lagged) = this.shared.lagged.get() {
                        return Poll::Ready(Some(Ok(Frame::data(lagged.clone()))));
                    }
                }
                Poll::Ready(None)
            }
            Poll::Pending => match this.sleep.as_mut().poll(cx) {
                Poll::Ready(()) => {
                    let next = Instant::now() + this.heartbeat;
                    this.sleep.as_mut().reset(next);
                    Poll::Ready(Some(Ok(Frame::data(Bytes::from_static(KEEP_ALIVE)))))
                }
                Poll::Pending => Poll::Pending,
            },
        }
    }
}
