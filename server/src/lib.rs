//! outpace-dash server: serves the dashboard single-page app, its health route, the read-only
//! engine list built from the config file (with the dashboard's own address towards each
//! engine), and the engine proxy, over an accept loop with a header-read timeout ([`serve`]).
//!
//! The merged event feed arrives in a later issue.

pub mod app;
pub mod assets;
pub mod cli;
pub mod config;
pub mod engines;
pub mod events;
pub mod guard;
pub mod healthcheck;
pub mod outbound;
pub mod proxy;
pub mod serve;
#[cfg(test)]
pub(crate) mod testutil;
pub mod upstream;

/// Version reported by `/healthz` and `--version`.
pub const VERSION: &str = env!("CARGO_PKG_VERSION");
