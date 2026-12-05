//! outpace-dash server: serves the dashboard single-page app and its own health route.
//!
//! The engine proxy, configuration file and merged event feed arrive in later issues.

pub mod app;
pub mod assets;
pub mod cli;
pub mod healthcheck;

/// Version reported by `/healthz` and `--version`.
pub const VERSION: &str = env!("CARGO_PKG_VERSION");
