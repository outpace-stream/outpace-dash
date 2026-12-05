//! outpace-dash server: serves the dashboard single-page app, its health route and the
//! read-only engine list built from the config file.
//!
//! The engine proxy and merged event feed arrive in later issues.

pub mod app;
pub mod assets;
pub mod cli;
pub mod config;
pub mod engines;
pub mod healthcheck;

/// Version reported by `/healthz` and `--version`.
pub const VERSION: &str = env!("CARGO_PKG_VERSION");
