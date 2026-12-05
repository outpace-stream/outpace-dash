//! `Location` rewriting. The proxy never follows redirects. A `Location` into the same engine
//! becomes a dashboard path under `/e/{engine}/`; anything else is refused, so the browser is
//! never sent to another host by way of the dashboard.

use super::path;
use crate::config::EngineUrl;

/// Maps an engine `Location` to a dashboard path, or `None` when it leaves the engine (another
/// host or scheme, outside the engine's base path, or not a proxied route).
///
/// `request_path` is the upstream path the engine answered (base path included); relative
/// references resolve against it.
pub fn rewrite(
    location: &str,
    engine: &EngineUrl,
    engine_id: &str,
    request_path: &str,
) -> Option<String> {
    // Browsers treat `\` like `/`, so `/\evil.example` would be a network-path reference.
    if location.contains('\\') || location.bytes().any(|b| b.is_ascii_control() || b == b' ') {
        return None;
    }
    let (reference, suffix) = match location.find(['?', '#']) {
        Some(at) => location.split_at(at),
        None => (location, ""),
    };

    let path = if let Some(after_scheme) = scheme_relative(reference) {
        // Absolute URL: scheme and authority must be the engine's.
        let (scheme, rest) = after_scheme;
        if !scheme.eq_ignore_ascii_case(if engine.is_https() { "https" } else { "http" }) {
            return None;
        }
        let rest = rest.strip_prefix("//")?;
        let (authority, path) = match rest.find('/') {
            Some(slash) => rest.split_at(slash),
            None => (rest, "/"),
        };
        if !same_authority(authority, engine.authority(), engine.is_https()) {
            return None;
        }
        remove_dot_segments(path)
    } else if reference.starts_with("//") {
        // Network-path reference: another host as far as the proxy is concerned.
        return None;
    } else if reference.starts_with('/') {
        remove_dot_segments(reference)
    } else {
        let directory = &request_path[..=request_path.rfind('/').unwrap_or(0)];
        let merged = if reference.is_empty() {
            request_path.to_owned()
        } else {
            format!("{directory}{reference}")
        };
        remove_dot_segments(&merged)
    };

    let base = engine.base_path();
    let rest = path.strip_prefix(base)?;
    if !rest.starts_with('/') {
        return None;
    }
    path::check(rest).ok()?;
    Some(format!("/e/{engine_id}{rest}{suffix}"))
}

/// `Some((scheme, rest))` when `reference` starts with a URI scheme (`http:`).
fn scheme_relative(reference: &str) -> Option<(&str, &str)> {
    let colon = reference.find(':')?;
    let scheme = &reference[..colon];
    let mut bytes = scheme.bytes();
    let first = bytes.next()?;
    (first.is_ascii_alphabetic()
        && bytes.all(|b| b.is_ascii_alphanumeric() || matches!(b, b'+' | b'-' | b'.')))
    .then(|| (scheme, &reference[colon + 1..]))
}

/// Compares `host[:port]` authorities, ignoring ASCII case and a default port.
fn same_authority(a: &str, b: &str, https: bool) -> bool {
    let default_port = if https { "443" } else { "80" };
    let normalize = |authority: &str| -> String {
        let lower = authority.to_ascii_lowercase();
        let port_at = if lower.starts_with('[') {
            lower.find("]:").map(|at| at + 1)
        } else {
            lower.rfind(':')
        };
        match port_at {
            Some(at) if &lower[at + 1..] == default_port => lower[..at].to_owned(),
            _ => lower,
        }
    };
    !a.contains('@') && normalize(a) == normalize(b)
}

/// RFC 3986 section 5.2.4, for a path starting with `/`.
fn remove_dot_segments(path: &str) -> String {
    let mut output: Vec<&str> = Vec::new();
    let segments: Vec<&str> = path.strip_prefix('/').unwrap_or(path).split('/').collect();
    let last = segments.len().saturating_sub(1);
    let mut trailing_slash = false;
    for (index, segment) in segments.iter().enumerate() {
        match *segment {
            "." => trailing_slash = index == last,
            ".." => {
                output.pop();
                trailing_slash = index == last;
            }
            other => {
                output.push(other);
                trailing_slash = false;
            }
        }
    }
    let mut result = String::with_capacity(path.len() + 1);
    for segment in &output {
        result.push('/');
        result.push_str(segment);
    }
    if trailing_slash || result.is_empty() {
        result.push('/');
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    fn engine(url: &str) -> EngineUrl {
        EngineUrl::parse(url).unwrap()
    }

    #[test]
    fn same_engine_locations_are_rewritten() {
        let e = engine("http://outpace:6878");
        let req = "/streams/ace/x:y/stream.m3u8";
        for (location, expected) in [
            ("/origin-hls/tok/0.m3u8", "/e/home/origin-hls/tok/0.m3u8"),
            (
                "http://outpace:6878/origin-hls/tok/0.m3u8?a=1",
                "/e/home/origin-hls/tok/0.m3u8?a=1",
            ),
            ("HTTP://OUTPACE:6878/streams", "/e/home/streams"),
            ("seg/1.ts", "/e/home/streams/ace/x:y/seg/1.ts"),
            ("../z/stream.m3u8#t", "/e/home/streams/ace/z/stream.m3u8#t"),
            ("/streams/a/../b", "/e/home/streams/b"),
            ("/streams/ace/k%2Fid", "/e/home/streams/ace/k%2Fid"),
        ] {
            assert_eq!(
                rewrite(location, &e, "home", req).as_deref(),
                Some(expected),
                "{location}"
            );
        }
        let default_port = engine("http://outpace");
        assert_eq!(
            rewrite(
                "http://outpace:80/streams",
                &default_port,
                "home",
                "/streams"
            )
            .as_deref(),
            Some("/e/home/streams")
        );
    }

    #[test]
    fn base_paths_are_respected() {
        let e = engine("https://box.example/engine1");
        assert_eq!(
            rewrite("/engine1/origin-hls/t/0.m3u8", &e, "b", "/engine1/streams").as_deref(),
            Some("/e/b/origin-hls/t/0.m3u8")
        );
        assert_eq!(
            rewrite(
                "https://box.example:443/engine1/streams",
                &e,
                "b",
                "/engine1/x"
            )
            .as_deref(),
            Some("/e/b/streams")
        );
        assert_eq!(
            rewrite("/streams", &e, "b", "/engine1/x"),
            None,
            "outside the base"
        );
        assert_eq!(rewrite("/engine10/streams", &e, "b", "/engine1/x"), None);
        assert_eq!(
            rewrite("../../streams", &e, "b", "/engine1/streams/x"),
            None
        );
    }

    #[test]
    fn other_hosts_and_routes_are_refused() {
        let e = engine("http://outpace:6878");
        for location in [
            "https://cdn.example/live/0.m3u8",
            "https://outpace:6878/streams",
            "http://outpace:6879/streams",
            "http://evil@outpace:6878/streams",
            "//outpace:6878/streams",
            "//evil.example/x",
            "/\\evil.example/x",
            "\\\\evil.example",
            "javascript:alert(1)",
            "/ace/getstream?id=0123456789abcdef0123456789abcdef01234567",
            "/streams/%2e%2e/ace/getstream",
            "/webui/",
        ] {
            assert_eq!(
                rewrite(location, &e, "home", "/streams/x"),
                None,
                "{location}"
            );
        }
    }

    #[test]
    fn dot_segment_removal() {
        assert_eq!(remove_dot_segments("/a/b/c/./../../g"), "/a/g");
        assert_eq!(remove_dot_segments("/a/b/.."), "/a/");
        assert_eq!(remove_dot_segments("/../.."), "/");
        assert_eq!(remove_dot_segments("/a/"), "/a/");
    }
}
