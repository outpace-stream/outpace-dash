//! The browser's `?streams=` list (`<engine>:<network>:<id>`, comma-separated) and the engine
//! query built from it.
//!
//! Entries are checked with the engine's own syntax rules (a `<network>:<id>` pair, ids at most
//! 512 bytes, `cid:` and `ih:` followed by 40 hex digits on `ace`), so one browser's typo can
//! never make an engine refuse the shared subscription with `400` and break the feed for every
//! other browser. Ids are kept exactly as given: the engine normalizes them, and its `hello`
//! echo maps them back (see `worker.rs`).

use std::sync::Arc;

/// Most `streams` entries one browser may name, across all engines.
pub const MAX_PER_BROWSER: usize = 32;
/// Longest stream id the engine accepts.
const MAX_ID_LEN: usize = 512;
const MAX_NETWORK_LEN: usize = 32;

/// One requested stream: the engine id and the `<network>:<id>` key as the browser spelled it.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct Interest {
    pub engine: Arc<str>,
    pub key: Arc<str>,
}

/// Why a `streams` list was refused.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StreamsError {
    Invalid,
    TooMany,
}

/// Parses the raw query string of `/api/events`. Only `streams` is read; other parameters are
/// ignored. Duplicates count once and first-seen order is kept.
pub fn parse_query(query: Option<&str>) -> Result<Vec<Interest>, StreamsError> {
    let mut out: Vec<Interest> = Vec::new();
    let Some(query) = query else {
        return Ok(out);
    };
    for pair in query.split('&') {
        let Some(value) = pair.strip_prefix("streams=") else {
            continue;
        };
        let value = percent_decode(value).ok_or(StreamsError::Invalid)?;
        for item in value.split(',').map(str::trim) {
            if item.is_empty() {
                continue;
            }
            let interest = parse_entry(item).ok_or(StreamsError::Invalid)?;
            if !out.contains(&interest) {
                if out.len() == MAX_PER_BROWSER {
                    return Err(StreamsError::TooMany);
                }
                out.push(interest);
            }
        }
    }
    Ok(out)
}

fn parse_entry(item: &str) -> Option<Interest> {
    let (engine, key) = item.split_once(':')?;
    let (network, id) = key.split_once(':')?;
    let engine_ok = !engine.is_empty()
        && engine.len() <= 64
        && engine
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-');
    let network_ok = !network.is_empty()
        && network.len() <= MAX_NETWORK_LEN
        && network
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_');
    let id_ok = !id.is_empty()
        && id.len() <= MAX_ID_LEN
        && !id.chars().any(|c| c.is_control() || c == ',')
        && valid_ace_prefix(network, id);
    (engine_ok && network_ok && id_ok).then(|| Interest {
        engine: Arc::from(engine),
        key: Arc::from(key),
    })
}

/// The engine refuses malformed `cid:`, `ih:` and `key:` ids on `ace` with `400`; other ids
/// are checked only when used.
fn valid_ace_prefix(network: &str, id: &str) -> bool {
    if network != "ace" {
        return true;
    }
    if let Some(hex) = id.strip_prefix("cid:").or_else(|| id.strip_prefix("ih:")) {
        return is_hex(hex, 40);
    }
    match id.get(..4) {
        Some(prefix) if prefix.eq_ignore_ascii_case("key:") => valid_key_body(&id[4..]),
        _ => true,
    }
}

/// `<64 hex>`, optionally followed by `/<label>` or `~<label>` (the engine's `key:` names).
fn valid_key_body(body: &str) -> bool {
    let (key, label) = match body.find(['/', '~']) {
        Some(at) => (&body[..at], Some(&body[at + 1..])),
        None => (body, None),
    };
    is_hex(key, 64) && label.is_none_or(valid_label)
}

/// 1 to 64 bytes: a lowercase letter or digit, then lowercase letters, digits, `.`, `_`, `-`.
fn valid_label(label: &str) -> bool {
    let bytes = label.as_bytes();
    !bytes.is_empty()
        && bytes.len() <= 64
        && (bytes[0].is_ascii_lowercase() || bytes[0].is_ascii_digit())
        && bytes[1..].iter().all(|&b| {
            b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'.' | b'_' | b'-')
        })
}

fn is_hex(text: &str, len: usize) -> bool {
    text.len() == len && text.bytes().all(|b| b.is_ascii_hexdigit())
}

/// Decodes `%XX` escapes; `+` stays a plus (browsers encode a space as `%20` in URLs). `None`
/// for a broken escape or invalid UTF-8.
fn percent_decode(raw: &str) -> Option<String> {
    let bytes = raw.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let hex = bytes.get(i + 1..i + 3)?;
            let hex = std::str::from_utf8(hex).ok()?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

/// Appends `text` with every byte outside the URL-unreserved set and `:` percent-encoded, which
/// is safe both in a path segment and in a query value (a `/`, `,`, `&` or `+` in an id cannot
/// split anything).
pub fn percent_encode_into(out: &mut String, text: &str) {
    for b in text.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'.' | b'_' | b'~' | b':') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
}

/// `/events` or `/events?streams=<k1>,<k2>` for `keys` (`<network>:<id>` each).
pub fn events_route(keys: &[Arc<str>]) -> String {
    let mut route = String::from("/events");
    for (i, key) in keys.iter().enumerate() {
        route.push_str(if i == 0 { "?streams=" } else { "," });
        percent_encode_into(&mut route, key);
    }
    route
}

/// `/streams/<network>/<id>/<leaf>` for a `<network>:<id>` key.
pub fn stream_route(key: &str, leaf: &str) -> Option<String> {
    let (network, id) = key.split_once(':')?;
    let mut route = String::from("/streams/");
    percent_encode_into(&mut route, network);
    route.push('/');
    percent_encode_into(&mut route, id);
    route.push('/');
    route.push_str(leaf);
    Some(route)
}

#[cfg(test)]
mod tests {
    use super::*;

    const HEX: &str = "0123456789abcdef0123456789abcdef01234567";

    fn keys(list: &[Interest]) -> Vec<String> {
        list.iter()
            .map(|i| format!("{}|{}", i.engine, i.key))
            .collect()
    }

    #[test]
    fn parses_and_dedups() {
        let query = format!("x=1&streams=home:ace:{HEX},lab:ace:cid:{HEX}, home:ace:{HEX},");
        let parsed = parse_query(Some(&query)).unwrap();
        assert_eq!(
            keys(&parsed),
            vec![format!("home|ace:{HEX}"), format!("lab|ace:cid:{HEX}")]
        );
        assert_eq!(parse_query(None).unwrap(), vec![]);
        assert_eq!(parse_query(Some("streams=")).unwrap(), vec![]);
        // Encoded separators and key ids with a label.
        let key = "0123456789abcdef".repeat(4);
        let query = format!("streams=home%3Aace%3Akey%3A{key}%2Fmy-label.1");
        let parsed = parse_query(Some(&query)).unwrap();
        assert_eq!(
            keys(&parsed),
            vec![format!("home|ace:key:{key}/my-label.1")]
        );
        let query = format!("streams=home:ace:KEY:{key}~x");
        assert!(parse_query(Some(&query)).is_ok());
    }

    #[test]
    fn refuses_what_the_engine_would_refuse() {
        for bad in [
            "streams=home",
            "streams=home:ace",
            "streams=home:ace:",
            "streams=:ace:x",
            "streams=Home:ace:x",
            "streams=home::x",
            "streams=home:ace:cid:0123",
            "streams=home:ace:ih:zz23456789abcdef0123456789abcdef01234567",
            "streams=home:ace:%0a",
            "streams=home:ace:%zz",
            "streams=home:ace:%ff",
            "streams=home:ace:key:abc",
        ] {
            assert_eq!(parse_query(Some(bad)), Err(StreamsError::Invalid), "{bad}");
        }
        let key = "0123456789abcdef".repeat(4);
        for label in ["/Up", "/", "~.x", "/a/b"] {
            let bad = format!("streams=home:ace:key:{key}{label}");
            assert_eq!(parse_query(Some(&bad)), Err(StreamsError::Invalid), "{bad}");
        }
        let long = format!("streams=home:ace:{}", "a".repeat(513));
        assert_eq!(parse_query(Some(&long)), Err(StreamsError::Invalid));
        let other = "streams=home:other:anything goes";
        assert!(parse_query(Some(other)).is_ok());
        let many: Vec<String> = (0..=MAX_PER_BROWSER)
            .map(|i| format!("e:ace:{i}"))
            .collect();
        let many = format!("streams={}", many.join(","));
        assert_eq!(parse_query(Some(&many)), Err(StreamsError::TooMany));
    }

    #[test]
    fn builds_engine_routes() {
        let keys: Vec<Arc<str>> = vec![Arc::from("ace:key:ab/c d,e"), Arc::from("ace:x")];
        assert_eq!(
            events_route(&keys),
            "/events?streams=ace:key:ab%2Fc%20d%2Ce,ace:x"
        );
        assert_eq!(events_route(&[]), "/events");
        assert_eq!(
            stream_route("ace:key:ab/c", "peers").unwrap(),
            "/streams/ace/key:ab%2Fc/peers"
        );
    }
}
