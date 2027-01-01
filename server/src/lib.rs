//! outpace-dash server: serves the dashboard single-page app, its health route, the read-only
//! engine list built from the config file (with the dashboard's own address towards each
//! engine), the engine proxy, the merged event feed ([`events`]) and the play history
//! ([`history`]), over an accept loop with a header-read timeout ([`serve`]).

pub mod addresses;
pub mod app;
pub mod assets;
pub mod cli;
pub mod config;
pub mod engines;
pub mod events;
pub mod geoip;
pub mod guard;
pub mod healthcheck;
pub mod history;
pub mod outbound;
pub mod persistence;
pub mod proxy;
pub mod serve;
#[cfg(test)]
pub(crate) mod testutil;
pub mod upstream;

/// Version reported by `/healthz` and `--version`.
pub const VERSION: &str = env!("CARGO_PKG_VERSION");
