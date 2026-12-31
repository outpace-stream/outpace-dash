//! The browser's `?streams=` list (`<engine>:<network>:<id>`, comma-separated) and the engine
//! query built from it.
//!
//! Entries are checked with the engine's own syntax rules (a `<network>:<id>` pair, ids at most
//! 512 bytes, `cid:` and `ih:` followed by 40 hex digits on `ace`), so one browser's typo can
//! never make an engine refuse the shared subscription with `400` and break the feed for every
//! other browser. An entry that fails is ignored (and reported back in `feed_hello`), never a
//! reason to refuse the whole feed.
//!
//! Each accepted entry is also normalized exactly like the engine's `native_stream_id` (a bare
//! 40 hex content id becomes `cid:<lowercase hex>`, `ih:` hex is lowercased, `key:` names become
//! `key:<lowercase hex>[~<label>]`), so two spellings of one stream share one upstream entry and
//! the engine's echo always matches the list asked for. Browsers still see their own spelling.

use std::sync::Arc;

/// Most `streams` entries one browser may name, across all engines.
pub const MAX_PER_BROWSER: usize = 32;
/// Longest stream id the engine accepts.
const MAX_ID_LEN: usize = 512;
const MAX_NETWORK_LEN: usize = 32;
/// Ignored entries reported back in `feed_hello`, and the longest one echoed.
const MAX_IGNORED: usize = 32;
const MAX_IGNORED_LEN: usize = 128;

/// One requested stream.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct Interest {
    pub engine: Arc<str>,
    /// The `<network>:<id>` key as the browser spelled it.
    pub key: Arc<str>,
    /// The same key as the engine spells it (see [`normalize`]).
    pub normalized: Arc<str>,
}

/// Why an entry was ignored.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Ignored {
    /// Not `<engine>:<network>:<id>`, or an id the engine would refuse.
    Invalid,
    /// Past [`MAX_PER_BROWSER`].
    TooMany,
}

impl Ignored {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Invalid => "invalid",
            Self::TooMany => "too_many",
        }
    }
}

/// A parsed `streams` list.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Parsed {
    pub interests: Vec<Interest>,
    /// Entries left out, as given (truncated), with why. At most [`MAX_IGNORED`].
    pub ignored: Vec<(String, Ignored)>,
}

impl Parsed {
    fn ignore(&mut self, entry: &str, why: Ignored) {
        if self.ignored.len() < MAX_IGNORED {
            let mut end = entry.len().min(MAX_IGNORED_LEN);
            while !entry.is_char_boundary(end) {
                end -= 1;
            }
            self.ignored.push((entry[..end].to_owned(), why));
        }
    }
}

/// Parses the raw query string of `/api/events`. Only `streams` is read; other parameters are
/// ignored. Entries naming one stream (after normalization) count once, first spelling and
/// first-seen order kept. Invalid entries are skipped and listed in [`Parsed::ignored`].
pub fn parse_query(query: Option<&str>) -> Parsed {
    let mut out = Parsed::default();
    let Some(query) = query else {
        return out;
    };
    for pair in query.split('&') {
        let Some(raw) = pair.strip_prefix("streams=") else {
            continue;
        };
        let Some(value) = percent_decode(raw) else {
            out.ignore(raw, Ignored::Invalid);
            continue;
        };
        for item in value.split(',').map(str::trim) {
            if item.is_empty() {
                continue;
            }
            let Some(interest) = parse_entry(item) else {
                out.ignore(item, Ignored::Invalid);
                continue;
            };
            let seen = out
                .interests
                .iter()
                .any(|i| i.engine == interest.engine && i.normalized == interest.normalized);
            if seen {
                continue;
            }
            if out.interests.len() == MAX_PER_BROWSER {
                out.ignore(item, Ignored::TooMany);
                continue;
            }
            out.interests.push(interest);
        }
    }
    out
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
    let id_ok =
        !id.is_empty() && id.len() <= MAX_ID_LEN && !id.chars().any(|c| c.is_control() || c == ',');
    if !(engine_ok && network_ok && id_ok) {
        return None;
    }
    let normalized = normalize(network, id)?;
    Some(Interest {
        engine: Arc::from(engine),
        key: Arc::from(key),
        normalized: Arc::from(format!("{network}:{normalized}")),
    })
}

/// The engine's spelling of a stream id (its `native_stream_id`), or `None` for an id the
/// engine refuses with `400`. Ids outside `ace` are kept as they are.
pub fn normalize(network: &str, id: &str) -> Option<String> {
    if network != "ace" {
        return Some(id.to_owned());
    }
    if id.get(..4).is_some_and(|p| p.eq_ignore_ascii_case("key:")) {
        return normalize_key(&id[4..]);
    }
    if let Some(hex) = id.strip_prefix("ih:") {
        return is_hex(hex, 40).then(|| format!("ih:{}", hex.to_ascii_lowercase()));
    }
    if let Some(hex) = id.strip_prefix("cid:") {
        return is_hex(hex, 40).then(|| format!("cid:{}", hex.to_ascii_lowercase()));
    }
    if is_hex(id, 40) {
        return Some(format!("cid:{}", id.to_ascii_lowercase()));
    }
    Some(id.to_owned())
}

/// `<64 hex>`, optionally followed by `/<label>` or `~<label>`, as `key:<lowercase hex>` plus
/// `~<label>` (the engine's route form).
fn normalize_key(body: &str) -> Option<String> {
    let (key, label) = match body.find(['/', '~']) {
        Some(at) => (&body[..at], Some(&body[at + 1..])),
        None => (body, None),
    };
    if !is_hex(key, 64) || !label.is_none_or(valid_label) {
        return None;
    }
    let mut out = format!("key:{}", key.to_ascii_lowercase());
    if let Some(label) = label {
        out.push('~');
        out.push_str(label);
    }
    Some(out)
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
pub(crate) fn percent_decode(raw: &str) -> Option<String> {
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

    fn keys(parsed: &Parsed) -> Vec<String> {
        parsed
            .interests
            .iter()
            .map(|i| format!("{}|{}|{}", i.engine, i.key, i.normalized))
            .collect()
    }

    fn ignored(parsed: &Parsed) -> Vec<(&str, &str)> {
        parsed
            .ignored
            .iter()
            .map(|(entry, why)| (entry.as_str(), why.as_str()))
            .collect()
    }

    #[test]
    fn parses_normalizes_and_dedups() {
        let upper = HEX.to_ascii_uppercase();
        let query = format!(
            "x=1&streams=home:ace:{HEX},lab:ace:cid:{HEX}, home:ace:cid:{upper},home:ace:{HEX},"
        );
        let parsed = parse_query(Some(&query));
        // Three spellings of one stream on `home` count once; the first spelling is kept.
        assert_eq!(
            keys(&parsed),
            vec![
                format!("home|ace:{HEX}|ace:cid:{HEX}"),
                format!("lab|ace:cid:{HEX}|ace:cid:{HEX}"),
            ]
        );
        assert!(parsed.ignored.is_empty());
        assert_eq!(parse_query(None), Parsed::default());
        assert_eq!(parse_query(Some("streams=")), Parsed::default());
        // Encoded separators and key ids with a label, in both spellings.
        let key = "0123456789abcdef".repeat(4);
        let query = format!("streams=home%3Aace%3Akey%3A{key}%2Fmy-label.1");
        assert_eq!(
            keys(&parse_query(Some(&query))),
            vec![format!(
                "home|ace:key:{key}/my-label.1|ace:key:{key}~my-label.1"
            )]
        );
        let query = format!("streams=home:ace:KEY:{}~x", key.to_ascii_uppercase());
        assert_eq!(
            keys(&parse_query(Some(&query))),
            vec![format!(
                "home|ace:KEY:{}~x|ace:key:{key}~x",
                key.to_ascii_uppercase()
            )]
        );
    }

    #[test]
    fn normalizes_like_the_engine() {
        let upper = HEX.to_ascii_uppercase();
        let key = "0123456789abcdef".repeat(4);
        for (id, want) in [
            (HEX.to_owned(), format!("cid:{HEX}")),
            (upper.clone(), format!("cid:{HEX}")),
            (format!("cid:{upper}"), format!("cid:{HEX}")),
            (format!("ih:{upper}"), format!("ih:{HEX}")),
            (format!("key:{key}"), format!("key:{key}")),
            (
                format!("Key:{}/a-1", key.to_ascii_uppercase()),
                format!("key:{key}~a-1"),
            ),
            ("plain-name".to_owned(), "plain-name".to_owned()),
        ] {
            assert_eq!(
                normalize("ace", &id).as_deref(),
                Some(want.as_str()),
                "{id}"
            );
        }
        assert_eq!(normalize("other", &upper).as_deref(), Some(upper.as_str()));
        let tvbus = "12R813tVL89596Gs7ZZzu69PJGfA1ayFy9S9nbRBXKtr5iJpZGo";
        assert_eq!(normalize("tvbus", tvbus).as_deref(), Some(tvbus));
        assert_eq!(normalize("ace", "cid:12"), None);
        assert_eq!(normalize("ace", &format!("key:{key}/Up")), None);
    }

    #[test]
    fn ignores_what_the_engine_would_refuse() {
        for bad in [
            "home",
            "home:ace",
            "home:ace:",
            ":ace:x",
            "Home:ace:x",
            "home::x",
            "home:ace:cid:0123",
            "home:ace:ih:zz23456789abcdef0123456789abcdef01234567",
            "home:ace:%0a",
            "home:ace:key:abc",
        ] {
            let parsed = parse_query(Some(&format!("streams={bad},home:ace:ok")));
            assert_eq!(keys(&parsed), vec!["home|ace:ok|ace:ok"], "{bad}");
            assert_eq!(parsed.ignored.len(), 1, "{bad}");
            assert_eq!(parsed.ignored[0].1, Ignored::Invalid, "{bad}");
        }
        // A broken escape spoils its whole parameter, not the others.
        let parsed = parse_query(Some("streams=home:ace:%zz&streams=home:ace:ok"));
        assert_eq!(keys(&parsed), vec!["home|ace:ok|ace:ok"]);
        assert_eq!(ignored(&parsed), vec![("home:ace:%zz", "invalid")]);
        assert_eq!(parse_query(Some("streams=home:ace:%ff")).ignored.len(), 1);
        let key = "0123456789abcdef".repeat(4);
        for label in ["/Up", "/", "~.x", "/a/b"] {
            let bad = format!("streams=home:ace:key:{key}{label}");
            assert_eq!(parse_query(Some(&bad)).ignored.len(), 1, "{bad}");
        }
        let long = format!("streams=home:ace:{}", "a".repeat(513));
        let parsed = parse_query(Some(&long));
        assert!(parsed.interests.is_empty());
        assert_eq!(parsed.ignored[0].0.len(), MAX_IGNORED_LEN);
        let other = "streams=home:other:anything goes";
        assert_eq!(parse_query(Some(other)).interests.len(), 1);
        let many: Vec<String> = (0..=MAX_PER_BROWSER)
            .map(|i| format!("e:ace:{i}"))
            .collect();
        let parsed = parse_query(Some(&format!("streams={}", many.join(","))));
        assert_eq!(parsed.interests.len(), MAX_PER_BROWSER);
        assert_eq!(ignored(&parsed), vec![("e:ace:32", "too_many")]);
        // The ignored list is bounded too.
        let bad: Vec<String> = (0..100).map(|i| format!("bad{i}")).collect();
        let parsed = parse_query(Some(&format!("streams={}", bad.join(","))));
        assert_eq!(parsed.ignored.len(), MAX_IGNORED);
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
