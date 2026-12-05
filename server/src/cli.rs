//! Command-line and environment handling.

use std::net::SocketAddr;

/// Environment variable that sets the listen address. `--listen` takes precedence.
pub const LISTEN_ENV: &str = "OUTPACE_DASH_LISTEN";

/// Listen address when neither `--listen` nor [`LISTEN_ENV`] is set. The container image sets
/// [`LISTEN_ENV`] to `0.0.0.0:8080`; outside a container the dashboard stays on loopback.
pub const DEFAULT_LISTEN: &str = "127.0.0.1:8080";

pub const USAGE: &str = "\
Usage: outpace-dash [COMMAND] [OPTIONS]

Commands:
  serve        Serve the dashboard (default)
  healthcheck  Exit 0 when the local server answers GET /healthz with 200

Options:
  --listen <ADDR>  Address to listen on (serve) or to probe (healthcheck).
                   Overrides OUTPACE_DASH_LISTEN, which overrides the config
                   file's listen; default 127.0.0.1:8080
  --config <PATH>  Config file. Overrides OUTPACE_DASH_CONFIG; default
                   /config/dash.toml (a missing default file is fine)
  -h, --help       Print this help
  -V, --version    Print the version

Without a config file, OUTPACE_DASH_ENGINE=<url> defines a single engine.
";

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Command {
    Serve(Options),
    Healthcheck(Options),
    Help,
    Version,
}

/// Flags shared by `serve` and `healthcheck`, before environment and file defaults apply.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Options {
    /// `--listen`, unparsed; see [`resolve_listen`].
    pub listen: Option<String>,
    /// `--config`.
    pub config: Option<String>,
}

/// Parses arguments (without the program name).
pub fn parse<I, S>(args: I) -> Result<Command, String>
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    let mut subcommand: Option<&'static str> = None;
    let mut options = Options::default();
    let mut args = args.into_iter();
    while let Some(arg) = args.next() {
        let arg = arg.as_ref();
        match arg {
            "-h" | "--help" => return Ok(Command::Help),
            "-V" | "--version" => return Ok(Command::Version),
            "--listen" => {
                let value = args.next().ok_or("--listen needs an address")?;
                options.listen = Some(value.as_ref().to_owned());
            }
            "--config" => {
                let value = args.next().ok_or("--config needs a path")?;
                options.config = Some(value.as_ref().to_owned());
            }
            "serve" | "healthcheck" if subcommand.is_none() => {
                subcommand = Some(if arg == "serve" {
                    "serve"
                } else {
                    "healthcheck"
                });
            }
            other => {
                if let Some(value) = other.strip_prefix("--listen=") {
                    options.listen = Some(value.to_owned());
                } else if let Some(value) = other.strip_prefix("--config=") {
                    options.config = Some(value.to_owned());
                } else {
                    return Err(format!("unexpected argument '{other}'"));
                }
            }
        }
    }
    if options
        .config
        .as_deref()
        .is_some_and(|path| path.trim().is_empty())
    {
        return Err("--config needs a path".to_owned());
    }

    Ok(match subcommand {
        Some("healthcheck") => Command::Healthcheck(options),
        _ => Command::Serve(options),
    })
}

/// The listen address: `--listen`, then [`LISTEN_ENV`], then the config file's `listen`, then
/// [`DEFAULT_LISTEN`]. The file's value is read at startup only.
pub fn resolve_listen(
    flag: Option<&str>,
    env: Option<&str>,
    file: Option<SocketAddr>,
) -> Result<SocketAddr, String> {
    let (source, raw) = match (flag, env.filter(|v| !v.trim().is_empty())) {
        (Some(value), _) => ("--listen", value),
        (None, Some(value)) => (LISTEN_ENV, value),
        (None, None) => match file {
            Some(addr) => return Ok(addr),
            None => ("default", DEFAULT_LISTEN),
        },
    };
    raw.trim()
        .parse()
        .map_err(|_| format!("{source}: '{raw}' is not an IP:port address"))
}

/// True when the listen address comes from the flag or the environment, so the config file's
/// `listen` would be ignored anyway.
pub fn listen_overridden(flag: Option<&str>, env: Option<&str>) -> bool {
    flag.is_some() || env.is_some_and(|v| !v.trim().is_empty())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn addr(s: &str) -> SocketAddr {
        s.parse().unwrap()
    }

    fn opts(listen: Option<&str>, config: Option<&str>) -> Options {
        Options {
            listen: listen.map(str::to_owned),
            config: config.map(str::to_owned),
        }
    }

    #[test]
    fn defaults_to_serve() {
        let none: [&str; 0] = [];
        assert_eq!(parse(none), Ok(Command::Serve(Options::default())));
        assert_eq!(parse(["serve"]), Ok(Command::Serve(Options::default())));
    }

    #[test]
    fn parses_flags() {
        assert_eq!(
            parse(["--listen", "[::1]:9000", "--config", "/etc/dash.toml"]),
            Ok(Command::Serve(opts(
                Some("[::1]:9000"),
                Some("/etc/dash.toml")
            )))
        );
        assert_eq!(
            parse(["healthcheck", "--listen=127.0.0.1:1", "--config=./d.toml"]),
            Ok(Command::Healthcheck(opts(
                Some("127.0.0.1:1"),
                Some("./d.toml")
            )))
        );
    }

    #[test]
    fn listen_precedence() {
        let file = Some(addr("127.0.0.1:7000"));
        assert_eq!(resolve_listen(None, None, None), Ok(addr(DEFAULT_LISTEN)));
        assert_eq!(resolve_listen(None, None, file), Ok(addr("127.0.0.1:7000")));
        assert_eq!(
            resolve_listen(None, Some("0.0.0.0:8080"), file),
            Ok(addr("0.0.0.0:8080"))
        );
        assert_eq!(
            resolve_listen(Some("[::1]:9000"), Some("0.0.0.0:8080"), file),
            Ok(addr("[::1]:9000"))
        );
        assert_eq!(
            resolve_listen(None, Some("  "), file),
            Ok(addr("127.0.0.1:7000"))
        );
        assert!(listen_overridden(Some("x"), None));
        assert!(listen_overridden(None, Some("x")));
        assert!(!listen_overridden(None, Some(" ")));
    }

    #[test]
    fn rejects_bad_input() {
        assert!(parse(["--listen"]).is_err());
        assert!(parse(["--config"]).is_err());
        assert!(parse(["--config="]).is_err());
        assert!(parse(["serve", "serve"]).is_err());
        assert!(parse(["--bogus"]).is_err());
        assert!(resolve_listen(Some("localhost:8080"), None, None).is_err());
        let err = resolve_listen(None, Some("nope"), None).unwrap_err();
        assert!(err.contains(LISTEN_ENV), "{err}");
    }

    #[test]
    fn help_and_version() {
        assert_eq!(parse(["--help"]), Ok(Command::Help));
        assert_eq!(parse(["serve", "-V"]), Ok(Command::Version));
    }
}
