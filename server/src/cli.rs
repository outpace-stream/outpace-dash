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
                   Overrides OUTPACE_DASH_LISTEN; default 127.0.0.1:8080
  -h, --help       Print this help
  -V, --version    Print the version
";

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Command {
    Serve { listen: SocketAddr },
    Healthcheck { listen: SocketAddr },
    Help,
    Version,
}

/// Parses arguments (without the program name). `env_listen` is the value of [`LISTEN_ENV`].
pub fn parse<I, S>(args: I, env_listen: Option<&str>) -> Result<Command, String>
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    let mut subcommand: Option<&'static str> = None;
    let mut listen_arg: Option<String> = None;
    let mut args = args.into_iter();
    while let Some(arg) = args.next() {
        let arg = arg.as_ref();
        match arg {
            "-h" | "--help" => return Ok(Command::Help),
            "-V" | "--version" => return Ok(Command::Version),
            "--listen" => {
                let value = args.next().ok_or("--listen needs an address")?;
                listen_arg = Some(value.as_ref().to_owned());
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
                    listen_arg = Some(value.to_owned());
                } else {
                    return Err(format!("unexpected argument '{other}'"));
                }
            }
        }
    }

    let (source, raw) = match (&listen_arg, env_listen.filter(|v| !v.trim().is_empty())) {
        (Some(value), _) => ("--listen", value.as_str()),
        (None, Some(value)) => (LISTEN_ENV, value),
        (None, None) => ("default", DEFAULT_LISTEN),
    };
    let listen: SocketAddr = raw
        .trim()
        .parse()
        .map_err(|_| format!("{source}: '{raw}' is not an IP:port address"))?;

    Ok(match subcommand {
        Some("healthcheck") => Command::Healthcheck { listen },
        _ => Command::Serve { listen },
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn addr(s: &str) -> SocketAddr {
        s.parse().unwrap()
    }

    #[test]
    fn defaults_to_loopback_serve() {
        let none: [&str; 0] = [];
        assert_eq!(
            parse(none, None),
            Ok(Command::Serve {
                listen: addr("127.0.0.1:8080")
            })
        );
    }

    #[test]
    fn env_sets_listen_and_flag_overrides_it() {
        assert_eq!(
            parse(["serve"], Some("0.0.0.0:8080")),
            Ok(Command::Serve {
                listen: addr("0.0.0.0:8080")
            })
        );
        assert_eq!(
            parse(["--listen", "[::1]:9000"], Some("0.0.0.0:8080")),
            Ok(Command::Serve {
                listen: addr("[::1]:9000")
            })
        );
        assert_eq!(
            parse(["healthcheck", "--listen=127.0.0.1:1"], None),
            Ok(Command::Healthcheck {
                listen: addr("127.0.0.1:1")
            })
        );
    }

    #[test]
    fn empty_env_falls_back_to_default() {
        let none: [&str; 0] = [];
        assert_eq!(
            parse(none, Some("  ")),
            Ok(Command::Serve {
                listen: addr(DEFAULT_LISTEN)
            })
        );
    }

    #[test]
    fn rejects_bad_input() {
        assert!(parse(["--listen"], None).is_err());
        assert!(parse(["--listen", "localhost:8080"], None).is_err());
        assert!(parse(["serve", "serve"], None).is_err());
        assert!(parse(["--bogus"], None).is_err());
        let none: [&str; 0] = [];
        let err = parse(none, Some("nope")).unwrap_err();
        assert!(err.contains(LISTEN_ENV), "{err}");
    }

    #[test]
    fn help_and_version() {
        assert_eq!(parse(["--help"], None), Ok(Command::Help));
        assert_eq!(parse(["serve", "-V"], None), Ok(Command::Version));
    }
}
