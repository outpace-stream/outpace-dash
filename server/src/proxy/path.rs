//! Proxy path rules. Paths stay percent-encoded exactly as the browser sent them: nothing here
//! decodes and re-encodes, so stream ids with `:` or `~` and key ids carrying `%2F` reach the
//! engine byte for byte.

/// Engine route prefixes the proxy forwards: the native API, media and event routes. Anything
/// else (the AceStream compatibility routes `/ace/*`, `/server/api`, `/webui/*`, debug routes)
/// is not reachable through the dashboard.
pub const PREFIXES: &[&str] = &[
    "streams",
    "vod",
    "search",
    "lists",
    "channels",
    "playlist.m3u",
    "support",
    "broadcast",
    "broadcasts",
    "cast",
    "origin-hls",
    "networks",
    "network-policy",
    "engine",
    "properties",
    "events",
    "healthz",
    "metrics",
];

/// Why a path cannot be proxied.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PathError {
    /// A dot segment, backslash or empty interior segment.
    Invalid,
    /// Not under one of the [`PREFIXES`].
    NotProxied,
}

/// Splits the raw request path `/e/{engine}/{rest}` into the engine id and `/{rest}`. `None`
/// for `/e/{engine}` or `/e/{engine}/` with nothing to forward.
pub fn split(raw_path: &str) -> Option<(&str, &str)> {
    let after = raw_path.strip_prefix("/e/")?;
    let slash = after.find('/')?;
    let (id, rest) = after.split_at(slash);
    (!id.is_empty() && rest.len() > 1).then_some((id, rest))
}

/// Checks an engine route (`/streams/...`, starting with `/`) as sent by the browser.
pub fn check(rest: &str) -> Result<(), PathError> {
    let Some(route) = rest.strip_prefix('/') else {
        return Err(PathError::Invalid);
    };
    if has_unsafe_segment(rest) {
        return Err(PathError::Invalid);
    }
    let first = route.split('/').next().unwrap_or_default();
    // Compared raw: `%73treams` is not `streams` and is refused.
    if PREFIXES.contains(&first) {
        Ok(())
    } else {
        Err(PathError::NotProxied)
    }
}

/// True when `path` (starting with `/`) has a `.` or `..` segment (also percent-encoded, as
/// `%2e`, or hidden behind an encoded slash, as `..%2F`), a backslash (raw or `%5c`), or an
/// empty segment other than a trailing slash.
pub fn has_unsafe_segment(path: &str) -> bool {
    let segments = path.strip_prefix('/').unwrap_or(path);
    let count = segments.split('/').count();
    segments.split('/').enumerate().any(|(index, segment)| {
        (segment.is_empty() && index + 1 < count)
            || is_dot_segment(segment)
            || hides_dot_segment(segment)
            || segment.contains('\\')
            || contains_ignore_case(segment, "%5c")
    })
}

fn is_dot_segment(segment: &str) -> bool {
    // The longest dot segment is `%2e%2e`.
    if segment.is_empty() || segment.len() > 6 {
        return false;
    }
    let mut rest = segment.as_bytes();
    let mut dots = 0;
    while !rest.is_empty() {
        if rest[0] == b'.' {
            rest = &rest[1..];
        } else if rest.len() >= 3
            && rest[0] == b'%'
            && rest[1] == b'2'
            && rest[2].eq_ignore_ascii_case(&b'e')
        {
            rest = &rest[3..];
        } else {
            return false;
        }
        dots += 1;
    }
    dots <= 2
}

/// A segment such as `..%2Fx` or `a%2F%2e%2e` that becomes a dot segment if a server or proxy
/// further along decodes `%2F` into a separator. `key%2Fid` stays allowed.
fn hides_dot_segment(segment: &str) -> bool {
    if !contains_ignore_case(segment, "%2f") {
        return false;
    }
    let mut piece_start = 0;
    let bytes = segment.as_bytes();
    let mut index = 0;
    while index <= bytes.len() {
        let at_slash = index + 3 <= bytes.len()
            && bytes[index] == b'%'
            && bytes[index + 1] == b'2'
            && bytes[index + 2].eq_ignore_ascii_case(&b'f');
        if index == bytes.len() || at_slash {
            if is_dot_segment(&segment[piece_start..index]) {
                return true;
            }
            index += 3;
            piece_start = index;
        } else {
            index += 1;
        }
    }
    false
}

fn contains_ignore_case(haystack: &str, needle: &str) -> bool {
    haystack
        .as_bytes()
        .windows(needle.len())
        .any(|window| window.eq_ignore_ascii_case(needle.as_bytes()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splits_engine_and_route() {
        assert_eq!(split("/e/home/streams"), Some(("home", "/streams")));
        assert_eq!(
            split("/e/home/streams/ace/a:b~c%2Fd"),
            Some(("home", "/streams/ace/a:b~c%2Fd"))
        );
        assert_eq!(split("/e/home/"), None);
        assert_eq!(split("/e/home"), None);
        assert_eq!(split("/e//streams"), None);
        assert_eq!(split("/x/home/streams"), None);
    }

    #[test]
    fn allowlist() {
        for ok in [
            "/streams",
            "/streams/",
            "/streams/ace/x:y~z",
            "/streams/ace/key%2Fid/seg/1.ts",
            "/broadcast/name",
            "/broadcasts",
            "/network-policy",
            "/origin-hls/token/0.m3u8",
            "/events",
            "/healthz",
            "/metrics",
            "/engine",
            "/properties",
            "/properties/stream.hls.window_segments",
        ] {
            assert_eq!(check(ok), Ok(()), "{ok}");
        }
        for refused in [
            "/ace/getstream",
            "/server/api",
            "/webui/api/service",
            "/debug/memstats",
            "/streamsx",
            "/propertiesx",
            "/Streams",
            "/%73treams",
            "/",
        ] {
            assert_eq!(check(refused), Err(PathError::NotProxied), "{refused}");
        }
    }

    #[test]
    fn traversal() {
        for bad in [
            "/streams/../ace/getstream",
            "/streams/./x",
            "/streams/%2e%2e/ace",
            "/streams/%2E./ace",
            "/streams/.%2e",
            "/..",
            "/streams/x/..",
            "/streams//x",
            "/streams/a\\b",
            "/streams/a%5Cb",
            "/streams/..%2Face%2Fgetstream",
            "/streams/x%2F..%2F..%2Fserver",
            "/streams/%2e%2e%2fwebui",
            "/streams/a%2F.",
            "streams",
        ] {
            assert_eq!(check(bad), Err(PathError::Invalid), "{bad}");
        }
        // Dots inside a name are fine.
        assert_eq!(check("/streams/a..b/.hidden/x.m3u8"), Ok(()));
        assert_eq!(check("/streams/..."), Ok(()));
    }
}
