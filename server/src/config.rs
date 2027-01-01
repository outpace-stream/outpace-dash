//! Dashboard configuration: the listen address and the engines the server may contact.
//!
//! Engines come only from the config file or, when no file exists, from the single-engine
//! [`ENGINE_ENV`] shortcut. Nothing a browser sends can add an engine, so the server can never be
//! pointed at an arbitrary URL. Parsing and validation here are pure; [`store`] reads the file,
//! watches it and publishes snapshots.

pub mod store;

use std::fmt;
use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use axum::http::Uri;
use serde::{Deserialize, Serialize};

/// Environment variable naming the config file. `--config` takes precedence.
pub const CONFIG_ENV: &str = "OUTPACE_DASH_CONFIG";
/// Environment variable defining a single engine by URL when no config file exists.
pub const ENGINE_ENV: &str = "OUTPACE_DASH_ENGINE";
/// Config file path when neither `--config` nor [`CONFIG_ENV`] is set. A missing file at this
/// path is not an error.
pub const DEFAULT_CONFIG_PATH: &str = "/config/dash.toml";
/// Id of the engine defined by [`ENGINE_ENV`].
pub const SHORTCUT_ENGINE_ID: &str = "default";

/// Largest config file the server reads. Real files are a few hundred bytes.
pub const MAX_FILE_BYTES: u64 = 256 * 1024;
/// Most engines one dashboard may list; keeps probing and the future event feed bounded.
pub const MAX_ENGINES: usize = 64;
const MAX_ID_LEN: usize = 63;
const MAX_NAME_LEN: usize = 100;
/// Most entries in one engine's `addresses`.
const MAX_ADDRESSES: usize = 16;

/// An engine credential. Accepted in the file for the future proxy, never serialized, and
/// redacted in `Debug` output, so it cannot reach an API response or a log line.
#[derive(Clone, PartialEq, Eq)]
pub struct Token(String);

impl Token {
    /// The secret value, for the proxy to send to its engine. Never log or serialize it.
    pub fn expose(&self) -> &str {
        &self.0
    }
}

impl fmt::Debug for Token {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("Token(<redacted>)")
    }
}

/// A validated engine base URL: `http` or `https`, a host, no credentials, no query or fragment,
/// stored without a trailing slash.
#[derive(Clone, PartialEq, Eq)]
pub struct EngineUrl {
    text: String,
    https: bool,
}

impl EngineUrl {
    /// Validates `raw`. Error messages never repeat the value, because a rejected URL may hold a
    /// password.
    pub fn parse(raw: &str) -> Result<Self, String> {
        if raw.is_empty() {
            return Err("is empty".to_owned());
        }
        if raw.contains(['?', '#']) {
            return Err("must not contain a query or fragment".to_owned());
        }
        if raw.chars().any(char::is_whitespace) {
            return Err("must not contain whitespace".to_owned());
        }
        let uri: Uri = raw.parse().map_err(|_| "is not a valid URL".to_owned())?;
        let https = match uri.scheme_str() {
            Some(scheme) if scheme.eq_ignore_ascii_case("http") => false,
            Some(scheme) if scheme.eq_ignore_ascii_case("https") => true,
            Some(_) => return Err("must use http or https".to_owned()),
            None => return Err("must be an absolute http:// or https:// URL".to_owned()),
        };
        let authority = uri
            .authority()
            .ok_or_else(|| "must name a host".to_owned())?;
        if authority.as_str().contains('@') {
            return Err("must not contain credentials (user:password@)".to_owned());
        }
        if authority.host().is_empty() {
            return Err("must name a host".to_owned());
        }
        // `http::Uri` reads an empty or out-of-range port as "no port", which would silently
        // become 80. Anything after the host must be a valid, non-zero port.
        let text = authority.as_str();
        let after_host = if text.starts_with('[') {
            text.find(']').map_or("", |end| &text[end + 1..])
        } else {
            text.find(':').map_or("", |colon| &text[colon..])
        };
        if !after_host.is_empty() && !matches!(authority.port_u16(), Some(port) if port != 0) {
            return Err("has an invalid port".to_owned());
        }
        let path = uri.path().trim_end_matches('/');
        // Proxied paths are joined onto this prefix, so it must be as clean as they are.
        if !path.is_empty() && crate::proxy::path::has_unsafe_segment(path) {
            return Err(
                "has a path with an empty, '.', '..' or encoded-dot segment, or a backslash"
                    .to_owned(),
            );
        }
        let scheme = if https { "https" } else { "http" };
        Ok(Self {
            text: format!("{scheme}://{authority}{path}"),
            https,
        })
    }

    pub fn as_str(&self) -> &str {
        &self.text
    }

    pub fn is_https(&self) -> bool {
        self.https
    }

    /// Joins an absolute engine route such as `/healthz` onto this base URL.
    pub fn join(&self, route: &str) -> Result<Uri, String> {
        debug_assert!(route.starts_with('/'));
        format!("{}{route}", self.text)
            .parse()
            .map_err(|_| format!("cannot build a request URL for {route}"))
    }

    /// `host[:port]` as configured: the display name of the [`ENGINE_ENV`] engine and the
    /// `Host` the proxy sends.
    pub fn authority(&self) -> &str {
        let rest = self.text.split_once("://").map_or("", |(_, rest)| rest);
        rest.split('/').next().unwrap_or(rest)
    }

    /// The path prefix without a trailing slash: empty for `http://outpace:6878`.
    pub fn base_path(&self) -> &str {
        let rest = self.text.split_once("://").map_or("", |(_, rest)| rest);
        rest.find('/').map_or("", |slash| &rest[slash..])
    }
}

impl fmt::Debug for EngineUrl {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "EngineUrl({})", self.text)
    }
}

/// One configured engine. Deliberately not `Serialize`: API responses copy the public fields.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Engine {
    /// `[a-z0-9-]`, unique; used in proxy paths.
    pub id: String,
    pub name: String,
    /// What the dashboard server connects to. Docker service names are fine.
    pub url: EngineUrl,
    /// What a viewer's player or browser can reach, for Copy URL and Open in VLC.
    pub public_url: Option<EngineUrl>,
    /// More addresses a viewer can pick for those links, such as a VPN or NAT address.
    pub addresses: Vec<NamedAddress>,
    /// Accepted for future engine auth; unused today.
    pub token: Option<Token>,
    /// The browser loads this engine's HLS straight from `public_url` instead of through the
    /// proxy. Needs `public_url`, and the engine must list the dashboard's origin in
    /// `OUTPACE_MEDIA_CORS_ORIGINS`.
    pub direct_video: bool,
}

/// One entry of an engine's `addresses`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NamedAddress {
    pub name: String,
    pub url: EngineUrl,
}

/// Where the active engine list came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Source {
    /// The config file.
    File,
    /// The [`ENGINE_ENV`] shortcut, because no config file exists.
    Env,
    /// Neither: the dashboard has no engines.
    None,
}

/// An immutable, validated configuration.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Config {
    pub source: Source,
    /// The file's `listen`, if any. Applied only at startup and only when neither `--listen`
    /// nor `OUTPACE_DASH_LISTEN` is set.
    pub listen: Option<SocketAddr>,
    pub engines: Vec<Arc<Engine>>,
}

impl Config {
    /// The configuration without a config file: the shortcut engine, or nothing.
    pub fn without_file(shortcut: Option<&Arc<Engine>>) -> Self {
        Self {
            source: if shortcut.is_some() {
                Source::Env
            } else {
                Source::None
            },
            listen: None,
            engines: shortcut.cloned().into_iter().collect(),
        }
    }

    /// Looks an engine up by id.
    pub fn engine(&self, id: &str) -> Option<&Arc<Engine>> {
        self.engines.iter().find(|engine| engine.id == id)
    }
}

/// Which config file to read and whether the operator chose it explicitly.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ConfigPath {
    pub path: PathBuf,
    /// Set by `--config` or [`CONFIG_ENV`]. A missing explicit file is a startup error; a
    /// missing default file is not.
    pub explicit: bool,
}

impl ConfigPath {
    /// `--config` wins over [`CONFIG_ENV`], which wins over [`DEFAULT_CONFIG_PATH`].
    pub fn resolve(flag: Option<&str>, env: Option<&str>) -> Self {
        match flag.or(env.filter(|value| !value.trim().is_empty())) {
            Some(path) => Self {
                path: PathBuf::from(path.trim()),
                explicit: true,
            },
            None => Self {
                path: PathBuf::from(DEFAULT_CONFIG_PATH),
                explicit: false,
            },
        }
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RawConfig {
    listen: Option<String>,
    #[serde(default, rename = "engine")]
    engines: Vec<RawEngine>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RawEngine {
    id: String,
    name: Option<String>,
    url: String,
    public_url: Option<String>,
    #[serde(default)]
    addresses: Vec<RawAddress>,
    #[serde(default)]
    direct_video: bool,
    // Any TOML type, checked by hand: serde's type-mismatch errors quote the value.
    token: Option<toml::Value>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RawAddress {
    name: String,
    url: String,
}

/// Parses and validates a config file. Errors name the line and column but never quote the
/// file's contents, so a token on a broken line cannot leak into the API or the logs.
pub fn parse_file(text: &str) -> Result<Config, String> {
    let raw: RawConfig = toml::from_str(text).map_err(|err| describe_toml_error(text, &err))?;

    let listen = raw
        .listen
        .map(|value| {
            value
                .trim()
                .parse::<SocketAddr>()
                .map_err(|_| format!("listen: '{value}' is not an IP:port address"))
        })
        .transpose()?;

    if raw.engines.len() > MAX_ENGINES {
        return Err(format!(
            "too many engines ({}); at most {MAX_ENGINES} are supported",
            raw.engines.len()
        ));
    }

    let mut engines: Vec<Arc<Engine>> = Vec::with_capacity(raw.engines.len());
    for (index, raw) in raw.engines.into_iter().enumerate() {
        let engine =
            validate_engine(raw).map_err(|err| format!("[[engine]] #{}: {err}", index + 1))?;
        if engines.iter().any(|other| other.id == engine.id) {
            return Err(format!(
                "[[engine]] #{}: duplicate id '{}'",
                index + 1,
                engine.id
            ));
        }
        engines.push(Arc::new(engine));
    }

    Ok(Config {
        source: Source::File,
        listen,
        engines,
    })
}

fn validate_engine(raw: RawEngine) -> Result<Engine, String> {
    validate_id(&raw.id)?;
    let id = raw.id;
    let name = match raw.name {
        Some(name) => validate_name(&name).map_err(|err| format!("engine '{id}': name {err}"))?,
        None => id.clone(),
    };
    let url = EngineUrl::parse(&raw.url).map_err(|err| format!("engine '{id}': url {err}"))?;
    let public_url = raw
        .public_url
        .map(|value| EngineUrl::parse(&value))
        .transpose()
        .map_err(|err| format!("engine '{id}': public_url {err}"))?;
    if raw.addresses.len() > MAX_ADDRESSES {
        return Err(format!(
            "engine '{id}': more than {MAX_ADDRESSES} addresses"
        ));
    }
    let addresses = raw
        .addresses
        .into_iter()
        .map(|entry| {
            Ok(NamedAddress {
                name: validate_name(&entry.name).map_err(|err| format!("name {err}"))?,
                url: EngineUrl::parse(&entry.url).map_err(|err| format!("url {err}"))?,
            })
        })
        .collect::<Result<Vec<_>, String>>()
        .map_err(|err| format!("engine '{id}': addresses: {err}"))?;
    if raw.direct_video && public_url.is_none() {
        return Err(format!(
            "engine '{id}': direct_video needs public_url, the address the browser loads video from"
        ));
    }
    let token = match raw.token {
        None => None,
        Some(toml::Value::String(token)) if !token.is_empty() => Some(Token(token)),
        Some(toml::Value::String(_)) => {
            return Err(format!("engine '{id}': token is empty"));
        }
        Some(_) => return Err(format!("engine '{id}': token must be a string")),
    };
    Ok(Engine {
        id,
        name,
        url,
        public_url,
        addresses,
        token,
        direct_video: raw.direct_video,
    })
}

/// Trims a display name. The error completes "name ...".
pub(crate) fn validate_name(name: &str) -> Result<String, String> {
    let name = name.trim();
    if name.is_empty() {
        return Err("is empty".to_owned());
    }
    if name.chars().count() > MAX_NAME_LEN {
        return Err(format!("is longer than {MAX_NAME_LEN} characters"));
    }
    if name.chars().any(char::is_control) {
        return Err("contains control characters".to_owned());
    }
    Ok(name.to_owned())
}

fn validate_id(id: &str) -> Result<(), String> {
    if id.is_empty() {
        return Err("id is empty".to_owned());
    }
    if id.len() > MAX_ID_LEN {
        return Err(format!("id is longer than {MAX_ID_LEN} characters"));
    }
    if !id
        .bytes()
        .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-')
    {
        // Ids are not secret, but escape them so a stray control character stays readable.
        return Err(format!(
            "id '{}' may contain only a-z, 0-9 and '-'",
            id.escape_debug()
        ));
    }
    Ok(())
}

fn describe_toml_error(text: &str, err: &toml::de::Error) -> String {
    let message = err.message().trim_end_matches('\n');
    match err.span() {
        Some(span) => {
            let (line, column) = line_column(text, span.start);
            format!("line {line}, column {column}: {message}")
        }
        None => message.to_owned(),
    }
}

/// One-based line and column (in characters) of a byte offset.
fn line_column(text: &str, offset: usize) -> (usize, usize) {
    let offset = offset.min(text.len());
    let before = text.get(..offset).unwrap_or(text);
    let line = before.matches('\n').count() + 1;
    let line_start = before.rfind('\n').map_or(0, |at| at + 1);
    let column = before[line_start..].chars().count() + 1;
    (line, column)
}

/// Builds the engine defined by [`ENGINE_ENV`]: id [`SHORTCUT_ENGINE_ID`], named after its host.
pub fn shortcut_engine(raw: &str) -> Result<Engine, String> {
    let url = EngineUrl::parse(raw.trim()).map_err(|err| format!("{ENGINE_ENV}: url {err}"))?;
    Ok(Engine {
        id: SHORTCUT_ENGINE_ID.to_owned(),
        name: url.authority().to_owned(),
        url,
        public_url: None,
        addresses: Vec::new(),
        token: None,
        direct_video: false,
    })
}

/// The file's `listen`, read without side effects, for `healthcheck`. Any problem reading or
/// parsing the file yields `None`, and the caller falls back to the default.
pub fn file_listen(path: &Path) -> Option<SocketAddr> {
    let text = read_capped(path).ok()??;
    parse_file(&text).ok()?.listen
}

/// Reads a config file without ever reading more than [`MAX_FILE_BYTES`] + 1 bytes.
/// `Ok(None)` means the file does not exist. Errors never quote the contents.
pub(crate) fn read_capped(path: &Path) -> Result<Option<String>, String> {
    use std::io::{ErrorKind, Read as _};

    let too_large = || format!("the file is larger than {} KiB", MAX_FILE_BYTES / 1024);
    // Check the type before opening: opening a FIFO for reading would block.
    match std::fs::metadata(path) {
        Ok(metadata) if !metadata.is_file() => return Err("not a regular file".to_owned()),
        Ok(metadata) if metadata.len() > MAX_FILE_BYTES => return Err(too_large()),
        Ok(_) => {}
        Err(err) if err.kind() == ErrorKind::NotFound => return Ok(None),
        Err(err) => return Err(format!("cannot read the file: {err}")),
    }
    let file = match std::fs::File::open(path) {
        Ok(file) => file,
        Err(err) if err.kind() == ErrorKind::NotFound => return Ok(None),
        Err(err) => return Err(format!("cannot read the file: {err}")),
    };
    let mut bytes = Vec::new();
    file.take(MAX_FILE_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|err| format!("cannot read the file: {err}"))?;
    if bytes.len() as u64 > MAX_FILE_BYTES {
        return Err(too_large());
    }
    String::from_utf8(bytes)
        .map(Some)
        .map_err(|_| "the file is not valid UTF-8".to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    const GOOD: &str = r#"
listen = "0.0.0.0:9090"

[[engine]]
id = "home"
name = "Home server"
url = "http://outpace:6878/"
public_url = "http://192.168.1.10:6878"
token = "s3cret-token-value"

[[engine]]
id = "box-2"
url = "https://engine.example.test/prefix"
"#;

    #[test]
    fn parses_a_good_file() {
        let config = parse_file(GOOD).unwrap();
        assert_eq!(config.source, Source::File);
        assert_eq!(config.listen, Some("0.0.0.0:9090".parse().unwrap()));
        assert_eq!(config.engines.len(), 2);

        let home = config.engine("home").unwrap();
        assert_eq!(home.name, "Home server");
        assert_eq!(home.url.as_str(), "http://outpace:6878");
        assert!(!home.url.is_https());
        assert_eq!(
            home.public_url.as_ref().unwrap().as_str(),
            "http://192.168.1.10:6878"
        );
        assert_eq!(home.token.as_ref().unwrap().expose(), "s3cret-token-value");

        let second = config.engine("box-2").unwrap();
        assert_eq!(second.name, "box-2", "name defaults to the id");
        assert_eq!(second.url.as_str(), "https://engine.example.test/prefix");
        assert!(second.url.is_https());
        assert!(config.engine("missing").is_none());
    }

    #[test]
    fn direct_video_is_opt_in_and_needs_public_url() {
        let config = parse_file(GOOD).unwrap();
        assert!(config.engines.iter().all(|engine| !engine.direct_video));

        let on = parse_file(&engine_file(
            "id = \"a\"\nurl = \"http://x\"\npublic_url = \"http://192.168.1.10:6878\"\ndirect_video = true",
        ))
        .unwrap();
        assert!(on.engine("a").unwrap().direct_video);

        let off = parse_file(&engine_file(
            "id = \"a\"\nurl = \"http://x\"\ndirect_video = false",
        ))
        .unwrap();
        assert!(!off.engine("a").unwrap().direct_video);

        let err = error_of(&engine_file(
            "id = \"a\"\nurl = \"http://x\"\ndirect_video = true",
        ));
        assert!(
            err.contains("direct_video") && err.contains("public_url"),
            "{err}"
        );
        assert!(err.contains("engine 'a'"), "{err}");

        let err = error_of(&engine_file(
            "id = \"a\"\nurl = \"http://x\"\npublic_url = \"http://y\"\ndirect_video = \"yes\"",
        ));
        assert!(err.contains("line 5") && err.contains("boolean"), "{err}");
    }

    #[test]
    fn named_addresses_are_validated_like_the_other_urls() {
        let file = |addresses: &str| {
            engine_file(&format!(
                "id = \"a\"\nurl = \"http://x\"\naddresses = {addresses}"
            ))
        };
        let config = parse_file(&file(
            r#"[{ name = " Tailscale ", url = "http://100.64.0.10:6878/" }]"#,
        ))
        .unwrap();
        let addresses = &config.engine("a").unwrap().addresses;
        assert_eq!(addresses.len(), 1);
        assert_eq!(addresses[0].name, "Tailscale");
        assert_eq!(addresses[0].url.as_str(), "http://100.64.0.10:6878");

        let many = vec![r#"{ name = "n", url = "http://y" }"#; MAX_ADDRESSES + 1].join(", ");
        for (value, expected) in [
            (r#"[{ name = "", url = "http://y" }]"#, "name is empty"),
            (
                r#"[{ name = "n", url = "http://u:hunter2@y" }]"#,
                "credentials",
            ),
            (r#"[{ name = "n", url = "y:1" }]"#, "url"),
            (&format!("[{many}]"), "more than"),
        ] {
            let err = error_of(&file(value));
            assert!(
                err.contains("engine 'a'") && err.contains(expected),
                "{err}"
            );
            assert!(!err.contains("hunter2"), "{err}");
        }
    }

    #[test]
    fn an_empty_file_has_no_engines() {
        let config = parse_file("").unwrap();
        assert!(config.engines.is_empty());
        assert_eq!(config.listen, None);
    }

    #[test]
    fn joins_routes() {
        let url = EngineUrl::parse("http://outpace:6878/").unwrap();
        assert_eq!(url.join("/healthz").unwrap(), "http://outpace:6878/healthz");
        let url = EngineUrl::parse("http://[::1]:6878").unwrap();
        assert_eq!(url.join("/healthz").unwrap(), "http://[::1]:6878/healthz");
        let url = EngineUrl::parse("http://host/base/").unwrap();
        assert_eq!(url.join("/engine").unwrap(), "http://host/base/engine");
    }

    fn engine_file(fields: &str) -> String {
        format!("[[engine]]\n{fields}\n")
    }

    fn error_of(text: &str) -> String {
        parse_file(text).unwrap_err()
    }

    #[test]
    fn rejects_duplicate_ids() {
        let text = format!(
            "{}{}",
            engine_file(
                r#"id = "a"
url = "http://one:1""#
            ),
            engine_file(
                r#"id = "a"
url = "http://two:2""#
            )
        );
        let err = error_of(&text);
        assert!(err.contains("duplicate id 'a'"), "{err}");
        assert!(err.contains("#2"), "{err}");
    }

    #[test]
    fn rejects_bad_ids() {
        for id in ["", "Home", "home_1", "a b", "é", &"x".repeat(64)] {
            let err = error_of(&engine_file(&format!(
                "id = \"{id}\"\nurl = \"http://outpace:6878\""
            )));
            assert!(err.contains("id"), "{id}: {err}");
        }
        assert!(parse_file(&engine_file("id = \"a-1-b\"\nurl = \"http://x\"")).is_ok());
    }

    #[test]
    fn rejects_bad_urls() {
        let cases = [
            ("ftp://outpace:6878", "http or https"),
            ("outpace:6878", "absolute"),
            ("/relative", "absolute"),
            ("http://", "valid URL"),
            ("http://outpace:6878/?a=1", "query or fragment"),
            ("http://outpace:6878/#x", "query or fragment"),
            ("http://out pace", "whitespace"),
            ("http://outpace:68780", "port"),
            ("http://outpace:", "port"),
            ("http://outpace:0", "port"),
            ("http://[::1]:", "port"),
            ("", "empty"),
            ("http://outpace:6878/a/../b", "segment"),
            ("http://outpace:6878/./b", "segment"),
            ("http://outpace:6878/a/%2e%2E", "segment"),
            ("http://outpace:6878/a//b", "segment"),
            ("http://outpace:6878/a/..%2Fb", "segment"),
        ];
        for (url, expected) in cases {
            let err = error_of(&engine_file(&format!("id = \"a\"\nurl = \"{url}\"")));
            assert!(err.contains(expected), "{url}: {err}");
            let err = error_of(&engine_file(&format!(
                "id = \"a\"\nurl = \"http://ok\"\npublic_url = \"{url}\""
            )));
            assert!(err.contains("public_url"), "{url}: {err}");
        }
    }

    #[test]
    fn clean_base_paths_are_kept() {
        for (url, base) in [
            ("http://outpace:6878", ""),
            ("http://outpace:6878/", ""),
            ("http://box/engine1/", "/engine1"),
            ("http://box/a.b/c..d/", "/a.b/c..d"),
        ] {
            assert_eq!(EngineUrl::parse(url).unwrap().base_path(), base, "{url}");
        }
    }

    #[test]
    fn rejects_userinfo_without_echoing_it() {
        for field in ["url", "public_url"] {
            let mut text = engine_file("id = \"a\"");
            if field == "public_url" {
                text.push_str("url = \"http://ok\"\n");
            }
            text.push_str(&format!(
                "{field} = \"http://admin:hunter2@outpace:6878\"\n"
            ));
            let err = error_of(&text);
            assert!(err.contains("credentials"), "{err}");
            assert!(!err.contains("hunter2"), "{err}");
            assert!(!err.contains("admin"), "{err}");
        }
    }

    #[test]
    fn rejects_unknown_keys_and_bad_listen() {
        let err = error_of(&engine_file("id = \"a\"\nurl = \"http://x\"\nulr = \"y\""));
        assert!(err.contains("ulr"), "{err}");
        let err = error_of("lisen = \"0.0.0.0:1\"");
        assert!(err.contains("lisen"), "{err}");
        let err = error_of("listen = \"localhost:80\"");
        assert!(err.contains("listen"), "{err}");
    }

    #[test]
    fn rejects_too_many_engines() {
        let text: String = (0..=MAX_ENGINES)
            .map(|n| engine_file(&format!("id = \"e{n}\"\nurl = \"http://x\"")))
            .collect();
        assert!(error_of(&text).contains("too many engines"));
    }

    #[test]
    fn token_never_leaks() {
        let config = parse_file(GOOD).unwrap();
        let debug = format!("{config:?}");
        assert!(!debug.contains("s3cret-token-value"), "{debug}");
        assert!(debug.contains("<redacted>"));

        // A syntax error on the token's own line must not quote it.
        let err =
            error_of("[[engine]]\nid = \"a\"\nurl = \"http://x\"\ntoken = \"s3cret-token-value\n");
        assert!(err.starts_with("line 4"), "{err}");
        assert!(!err.contains("s3cret"), "{err}");

        // A wrong type must not be quoted either.
        let err = error_of("[[engine]]\nid = \"a\"\nurl = \"http://x\"\ntoken = 123456789\n");
        assert!(err.contains("token must be a string"), "{err}");
        assert!(!err.contains("123456789"), "{err}");
    }

    #[test]
    fn shortcut_engine_from_env() {
        let engine = shortcut_engine(" http://outpace:6878/ ").unwrap();
        assert_eq!(engine.id, SHORTCUT_ENGINE_ID);
        assert_eq!(engine.name, "outpace:6878");
        assert_eq!(engine.url.as_str(), "http://outpace:6878");
        assert!(engine.public_url.is_none() && engine.token.is_none());
        assert!(!engine.direct_video);

        let err = shortcut_engine("http://u:p@outpace").unwrap_err();
        assert!(err.contains(ENGINE_ENV) && !err.contains("u:p"), "{err}");
        assert!(shortcut_engine("outpace:6878").is_err());
    }

    #[test]
    fn config_without_file() {
        let engine = Arc::new(shortcut_engine("http://outpace:6878").unwrap());
        let config = Config::without_file(Some(&engine));
        assert_eq!(config.source, Source::Env);
        assert_eq!(config.engines.len(), 1);
        let config = Config::without_file(None);
        assert_eq!(config.source, Source::None);
        assert!(config.engines.is_empty());
    }

    #[test]
    fn config_path_precedence() {
        let default = ConfigPath::resolve(None, None);
        assert_eq!(default.path, PathBuf::from(DEFAULT_CONFIG_PATH));
        assert!(!default.explicit);
        assert_eq!(ConfigPath::resolve(None, Some("  ")), default);

        let env = ConfigPath::resolve(None, Some("/etc/dash.toml"));
        assert_eq!(env.path, PathBuf::from("/etc/dash.toml"));
        assert!(env.explicit);

        let flag = ConfigPath::resolve(Some("./dash.toml"), Some("/etc/dash.toml"));
        assert_eq!(flag.path, PathBuf::from("./dash.toml"));
        assert!(flag.explicit);
    }

    #[test]
    fn reads_listen_for_healthcheck() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("dash.toml");
        assert_eq!(file_listen(&path), None);
        std::fs::write(&path, "listen = \"127.0.0.1:9123\"\n").unwrap();
        assert_eq!(file_listen(&path), Some("127.0.0.1:9123".parse().unwrap()));
        std::fs::write(&path, "listen = [").unwrap();
        assert_eq!(file_listen(&path), None);
    }

    #[test]
    fn capped_reads() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("dash.toml");
        assert_eq!(read_capped(&path), Ok(None));
        std::fs::write(&path, "x".repeat(MAX_FILE_BYTES as usize + 1)).unwrap();
        assert!(read_capped(&path).unwrap_err().contains("larger than"));
        std::fs::write(&path, [0xff, 0xfe]).unwrap();
        assert!(read_capped(&path).unwrap_err().contains("UTF-8"));
        assert!(
            read_capped(dir.path())
                .unwrap_err()
                .contains("regular file")
        );
        std::fs::write(&path, "listen = \"127.0.0.1:1\"\n").unwrap();
        assert!(read_capped(&path).unwrap().unwrap().contains("listen"));
    }

    #[test]
    fn line_and_column() {
        assert_eq!(line_column("ab\ncd", 0), (1, 1));
        assert_eq!(line_column("ab\ncd", 4), (2, 2));
        assert_eq!(line_column("é\nx", 3), (2, 1));
    }
}
