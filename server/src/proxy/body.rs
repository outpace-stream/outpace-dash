//! The proxied response body: the engine's body, frame by frame, holding the connection slot
//! until the browser finishes or leaves.

use std::fmt;
use std::future::Future;
use std::pin::Pin;
use std::task::{Context, Poll};
use std::time::Duration;

use axum::body::Bytes;
use hyper::body::{Body, Frame, Incoming, SizeHint};
use tokio::sync::OwnedSemaphorePermit;
use tokio::time::{Instant, Sleep};

type BoxError = Box<dyn std::error::Error + Send + Sync>;

/// Forwards each frame as it arrives: nothing is collected, so SSE events and live TS reach the
/// browser as soon as the engine sends them. Dropping it (the browser disconnected, or the
/// response finished) drops the upstream body, which closes that upstream connection unless
/// it was read to the end, and frees the connection slot.
pub struct ProxyBody {
    inner: Incoming,
    /// Optional stall limit between frames, for finite bodies only.
    idle: Option<(Duration, Pin<Box<Sleep>>)>,
    _permit: OwnedSemaphorePermit,
}

impl ProxyBody {
    pub fn new(inner: Incoming, permit: OwnedSemaphorePermit, idle: Option<Duration>) -> Self {
        Self {
            inner,
            idle: idle.map(|limit| (limit, Box::pin(tokio::time::sleep(limit)))),
            _permit: permit,
        }
    }
}

/// The engine sent nothing for longer than the idle limit.
#[derive(Debug)]
pub struct IdleTimeout;

impl fmt::Display for IdleTimeout {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("the engine stalled mid-response")
    }
}

impl std::error::Error for IdleTimeout {}

impl Body for ProxyBody {
    type Data = Bytes;
    type Error = BoxError;

    fn poll_frame(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
    ) -> Poll<Option<Result<Frame<Bytes>, BoxError>>> {
        let this = &mut *self;
        match Pin::new(&mut this.inner).poll_frame(cx) {
            Poll::Ready(frame) => {
                if let Some((limit, sleep)) = &mut this.idle {
                    sleep.as_mut().reset(Instant::now() + *limit);
                }
                Poll::Ready(frame.map(|result| result.map_err(Into::into)))
            }
            Poll::Pending => match &mut this.idle {
                Some((_, sleep)) => match sleep.as_mut().poll(cx) {
                    Poll::Ready(()) => Poll::Ready(Some(Err(Box::new(IdleTimeout)))),
                    Poll::Pending => Poll::Pending,
                },
                None => Poll::Pending,
            },
        }
    }

    fn is_end_stream(&self) -> bool {
        self.inner.is_end_stream()
    }

    fn size_hint(&self) -> SizeHint {
        self.inner.size_hint()
    }
}
