//! outpace-dash server: serves the dashboard single-page app, its health route, the read-only
//! engine list built from the config file (with the dashboard's own address towards each
//! engine), and the engine proxy.
//!
//! The merged event feed arrives in a later issue.

pub mod app;
pub mod assets;
pub mod cli;
pub mod config;
pub mod engines;
pub mod guard;
pub mod healthcheck;
pub mod outbound;
pub mod proxy;
#[cfg(test)]
pub(crate) mod testutil;
pub mod upstream;

/// Version reported by `/healthz` and `--version`.
pub const VERSION: &str = env!("CARGO_PKG_VERSION");
