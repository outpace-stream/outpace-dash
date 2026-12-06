//! Header filtering in both directions.

use axum::http::header::{self, HeaderMap, HeaderName};

/// Request headers never forwarded to an engine: hop-by-hop headers, browser credentials and
/// origin details (the dashboard checks those itself), and forwarding headers the browser could
/// spoof (the proxy sets its own).
const REQUEST_DROP: &[HeaderName] = &[
    header::CONNECTION,
    header::TE,
    header::TRAILER,
    header::TRANSFER_ENCODING,
    header::UPGRADE,
    header::PROXY_AUTHORIZATION,
    header::PROXY_AUTHENTICATE,
    header::COOKIE,
    header::AUTHORIZATION,
    header::ORIGIN,
    header::REFERER,
    header::HOST,
    header::FORWARDED,
    header::EXPECT,
];

/// Response headers never passed to the browser: hop-by-hop headers and cookies.
const RESPONSE_DROP: &[HeaderName] = &[
    header::CONNECTION,
    header::TE,
    header::TRAILER,
    header::TRANSFER_ENCODING,
    header::UPGRADE,
    header::PROXY_AUTHENTICATE,
    header::SET_COOKIE,
    // Origin-wide effects an engine must not have on the dashboard: navigating the page,
    // wiping its storage, pinning HTTPS or alternative services for the whole host, or
    // widening a service worker's scope.
    header::REFRESH,
    header::STRICT_TRANSPORT_SECURITY,
    header::ALT_SVC,
];

/// Removes the headers above from a request, plus `Keep-Alive`, `Proxy-*`, `X-Forwarded-*`,
/// `X-Real-IP`, and any header named in `Connection`.
pub fn filter_request(headers: &mut HeaderMap) {
    filter(headers, REQUEST_DROP, |name| {
        name == "keep-alive"
            || name == "x-real-ip"
            || name.starts_with("proxy-")
            || name.starts_with("x-forwarded-")
    });
}

/// Removes the headers above from a response, plus `Keep-Alive`, `Proxy-*`, `Set-Cookie2`,
/// `Clear-Site-Data`, `Service-Worker-Allowed`, any header named in `Connection`, and
/// `Access-Control-*`: the engine's CORS grants are for its own origin, and passing them on
/// would let other sites read the dashboard's origin.
pub fn filter_response(headers: &mut HeaderMap) {
    filter(headers, RESPONSE_DROP, |name| {
        name == "keep-alive"
            || name == "set-cookie2"
            || name == "clear-site-data"
            || name == "service-worker-allowed"
            || name.starts_with("proxy-")
            || name.starts_with("access-control-")
    });
}

fn filter(headers: &mut HeaderMap, fixed: &[HeaderName], extra: impl Fn(&str) -> bool) {
    // Names listed in `Connection` are hop-by-hop too (RFC 9110 section 7.6.1).
    let mut doomed: Vec<HeaderName> = headers
        .get_all(header::CONNECTION)
        .iter()
        .filter_map(|value| value.to_str().ok())
        .flat_map(|value| value.split(','))
        .filter_map(|token| HeaderName::from_bytes(token.trim().as_bytes()).ok())
        .collect();
    doomed.extend(
        headers
            .keys()
            .filter(|name| fixed.contains(name) || extra(name.as_str()))
            .cloned(),
    );
    for name in doomed {
        headers.remove(name);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::http::HeaderValue;

    fn map(pairs: &[(&'static str, &'static str)]) -> HeaderMap {
        let mut headers = HeaderMap::new();
        for (name, value) in pairs {
            headers.append(*name, HeaderValue::from_static(value));
        }
        headers
    }

    #[test]
    fn request_filtering() {
        let mut headers = map(&[
            ("host", "dash:8080"),
            ("cookie", "a=b"),
            ("authorization", "Bearer x"),
            ("origin", "http://dash:8080"),
            ("referer", "http://dash:8080/streams"),
            ("connection", "keep-alive, x-secret"),
            ("keep-alive", "timeout=5"),
            ("x-secret", "1"),
            ("te", "trailers"),
            ("upgrade", "websocket"),
            ("proxy-authorization", "x"),
            ("proxy-connection", "keep-alive"),
            ("x-forwarded-for", "6.6.6.6"),
            ("x-forwarded-proto", "https"),
            ("forwarded", "for=6.6.6.6"),
            ("x-real-ip", "6.6.6.6"),
            ("accept", "application/json"),
            ("range", "bytes=0-"),
            ("content-type", "application/json"),
            ("sec-fetch-site", "same-origin"),
        ]);
        filter_request(&mut headers);
        let mut names: Vec<_> = headers.keys().map(|n| n.as_str()).collect();
        names.sort_unstable();
        assert_eq!(names, ["accept", "content-type", "range", "sec-fetch-site"]);
    }

    #[test]
    fn response_filtering() {
        let mut headers = map(&[
            ("set-cookie", "a=b"),
            ("set-cookie", "c=d"),
            ("connection", "close, x-hop"),
            ("x-hop", "1"),
            ("transfer-encoding", "chunked"),
            ("access-control-allow-origin", "*"),
            ("access-control-allow-credentials", "true"),
            ("refresh", "0; url=https://evil.example"),
            ("clear-site-data", "\"storage\""),
            ("strict-transport-security", "max-age=31536000"),
            ("alt-svc", "h3=\":443\""),
            ("service-worker-allowed", "/"),
            ("content-type", "video/mp2t"),
            ("cache-control", "no-cache"),
            ("location", "/streams"),
        ]);
        filter_response(&mut headers);
        let mut names: Vec<_> = headers.keys().map(|n| n.as_str()).collect();
        names.sort_unstable();
        assert_eq!(names, ["cache-control", "content-type", "location"]);
    }
}
