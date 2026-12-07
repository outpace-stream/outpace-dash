//! Peer country lookup: `GET /api/geoip?ip=a,b,...` answers an ISO 3166-1 alpha-2 country code
//! (or `null`) for each address, from a local IP-to-country database in MaxMind DB format, such
//! as DB-IP's free "IP to Country Lite" (CC BY 4.0). Nothing leaves the machine.
//!
//! The database path comes from [`DB_ENV`]; the container image sets it to a copy fetched at
//! build time. Without a readable database every lookup answers `503 geoip_unavailable` and the
//! web app shows no flags.
//!
//! Private, loopback, link-local, shared (CGNAT), documentation and other special-purpose
//! addresses are never looked up: they answer `null` whatever the database says.

use std::collections::BTreeMap;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};
use std::path::Path;
use std::sync::Arc;

use axum::http::{HeaderValue, StatusCode, Uri, header};
use axum::response::{IntoResponse, Response};
use maxminddb::{PathElement, Reader};
use serde_json::json;

/// Path of the country database; unset, empty or `off` disables lookups.
pub const DB_ENV: &str = "OUTPACE_DASH_GEOIP_DB";
/// Most addresses one request may name.
pub const MAX_ADDRESSES: usize = 256;
/// Longest accepted query string, enough for [`MAX_ADDRESSES`] percent-encoded IPv6 addresses.
const MAX_QUERY_LEN: usize = 16 * 1024;
const COUNTRY_PATH: [PathElement<'static>; 2] =
    [PathElement::Key("country"), PathElement::Key("iso_code")];

/// Something that maps a public address to a country code.
pub trait CountryLookup: Send + Sync {
    /// The uppercase two-letter code, or `None` when the address is not in the database.
    fn country(&self, ip: IpAddr) -> Option<[u8; 2]>;
}

/// A MaxMind DB file read into memory.
struct Mmdb(Reader<Vec<u8>>);

impl CountryLookup for Mmdb {
    fn country(&self, ip: IpAddr) -> Option<[u8; 2]> {
        let code: &str = self.0.lookup(ip).ok()?.decode_path(&COUNTRY_PATH).ok()??;
        country_code(code)
    }
}

/// Accepts exactly two ASCII letters, uppercased.
fn country_code(code: &str) -> Option<[u8; 2]> {
    match code.as_bytes() {
        [a, b] if a.is_ascii_alphabetic() && b.is_ascii_alphabetic() => {
            Some([a.to_ascii_uppercase(), b.to_ascii_uppercase()])
        }
        _ => None,
    }
}

/// The lookup service, or why there is none.
pub struct GeoIp {
    inner: Result<Box<dyn CountryLookup>, String>,
}

impl GeoIp {
    pub fn new(lookup: Box<dyn CountryLookup>) -> Arc<Self> {
        Arc::new(Self { inner: Ok(lookup) })
    }

    pub fn unavailable(reason: String) -> Arc<Self> {
        Arc::new(Self { inner: Err(reason) })
    }

    /// Opens the database named by [`DB_ENV`], logging the outcome once.
    pub fn from_env(env: Option<&str>) -> Arc<Self> {
        let path = match env.map(str::trim) {
            None | Some("") => {
                return Self::unavailable(format!("{DB_ENV} is not set"));
            }
            Some(off) if off.eq_ignore_ascii_case("off") => {
                return Self::unavailable(format!("turned off by {DB_ENV}"));
            }
            Some(path) => Path::new(path),
        };
        match Reader::open_readfile(path) {
            Ok(reader) => {
                eprintln!(
                    "outpace-dash: geoip: country lookups from {}",
                    path.display()
                );
                Self::new(Box::new(Mmdb(reader)))
            }
            Err(err) => {
                let reason = format!("cannot open {}: {err}", path.display());
                eprintln!("outpace-dash: geoip: {reason}; peers show no flags");
                Self::unavailable(reason)
            }
        }
    }

    pub fn is_available(&self) -> bool {
        self.inner.is_ok()
    }

    /// The country of one address as given (`ip`, `ip:port` or `[ipv6]:port`); `None` for
    /// anything unparsable, non-public, or not in the database.
    pub fn country(&self, address: &str) -> Option<String> {
        let lookup = self.inner.as_ref().ok()?;
        let ip = parse_address(address)?;
        if !is_public(ip) {
            return None;
        }
        let code = lookup.country(ip)?;
        Some(String::from_utf8_lossy(&code).into_owned())
    }
}

fn parse_address(address: &str) -> Option<IpAddr> {
    let address = address.trim();
    address
        .parse::<IpAddr>()
        .ok()
        .or_else(|| address.parse::<SocketAddr>().ok().map(|s| s.ip()))
        .map(|ip| match ip {
            IpAddr::V6(v6) => v6.to_ipv4_mapped().map_or(IpAddr::V6(v6), IpAddr::V4),
            v4 => v4,
        })
}

/// Globally routable unicast, by the IANA special-purpose registries.
fn is_public(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => is_public_v4(v4),
        IpAddr::V6(v6) => is_public_v6(v6),
    }
}

fn is_public_v4(ip: Ipv4Addr) -> bool {
    let [a, b, c, _] = ip.octets();
    !(ip.is_unspecified()
        || ip.is_private()
        || ip.is_loopback()
        || ip.is_link_local()
        || ip.is_broadcast()
        || ip.is_documentation()
        || ip.is_multicast()
        || a == 0
        // Shared address space (CGNAT), 100.64.0.0/10.
        || (a == 100 && (b & 0xc0) == 64)
        // IETF protocol assignments, 192.0.0.0/24.
        || (a == 192 && b == 0 && c == 0)
        // Benchmarking, 198.18.0.0/15.
        || (a == 198 && (b & 0xfe) == 18)
        // Reserved, 240.0.0.0/4.
        || a >= 240)
}

fn is_public_v6(ip: Ipv6Addr) -> bool {
    let [first, second, ..] = ip.segments();
    // Only global unicast (2000::/3) is public; within it, documentation (2001:db8::/32) and
    // the IETF protocol block (2001::/23, which holds Teredo and benchmarking) are not.
    (first & 0xe000) == 0x2000 && !(first == 0x2001 && (second == 0x0db8 || second < 0x0200))
}

/// `GET /api/geoip?ip=a,b,...`: `{"countries":{"a":"DE","b":null}}`, keyed by the addresses as
/// sent (after percent-decoding). Repeated `ip` parameters are merged.
pub async fn handle(geoip: Arc<GeoIp>, uri: Uri) -> Response {
    let query = uri.query().unwrap_or_default();
    if query.len() > MAX_QUERY_LEN {
        return error(
            StatusCode::BAD_REQUEST,
            "invalid_query",
            "query is too long",
        );
    }
    let addresses = match parse_query(query) {
        Ok(addresses) => addresses,
        Err(message) => return error(StatusCode::BAD_REQUEST, "invalid_query", &message),
    };
    if let Err(reason) = &geoip.inner {
        return error(
            StatusCode::SERVICE_UNAVAILABLE,
            "geoip_unavailable",
            &format!("country lookups are unavailable: {reason}"),
        );
    }
    let countries: BTreeMap<&str, Option<String>> = addresses
        .iter()
        .map(|address| (address.as_str(), geoip.country(address)))
        .collect();
    let body = json!({ "countries": countries }).to_string();
    (
        StatusCode::OK,
        [
            (
                header::CONTENT_TYPE,
                HeaderValue::from_static("application/json"),
            ),
            (header::CACHE_CONTROL, HeaderValue::from_static("no-store")),
        ],
        body,
    )
        .into_response()
}

fn parse_query(query: &str) -> Result<Vec<String>, String> {
    let mut addresses = Vec::new();
    for pair in query.split('&').filter(|p| !p.is_empty()) {
        let (key, value) = pair.split_once('=').unwrap_or((pair, ""));
        if key != "ip" {
            continue;
        }
        let value = percent_decode(value).ok_or("ip is not valid percent-encoded text")?;
        for address in value.split(',').map(str::trim).filter(|a| !a.is_empty()) {
            if addresses.len() == MAX_ADDRESSES {
                return Err(format!("at most {MAX_ADDRESSES} addresses per request"));
            }
            addresses.push(address.to_owned());
        }
    }
    if addresses.is_empty() {
        return Err("ip must name at least one address".to_owned());
    }
    addresses.sort_unstable();
    addresses.dedup();
    Ok(addresses)
}

fn percent_decode(value: &str) -> Option<String> {
    let bytes = value.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'%' => {
                let hex = std::str::from_utf8(bytes.get(i + 1..i + 3)?).ok()?;
                out.push(u8::from_str_radix(hex, 16).ok()?);
                i += 3;
            }
            b'+' => {
                out.push(b' ');
                i += 1;
            }
            byte => {
                out.push(byte);
                i += 1;
            }
        }
    }
    String::from_utf8(out).ok()
}

fn error(status: StatusCode, code: &str, message: &str) -> Response {
    let body = json!({ "error": code, "message": message }).to_string();
    (
        status,
        [
            (
                header::CONTENT_TYPE,
                HeaderValue::from_static("application/json"),
            ),
            (header::CACHE_CONTROL, HeaderValue::from_static("no-store")),
        ],
        body,
    )
        .into_response()
}

#[cfg(test)]
mod tests {
    use super::*;
    use http_body_util::BodyExt;

    /// Answers `XX` for every address, so a `null` in a test means the filter kept it out.
    struct Everywhere;

    impl CountryLookup for Everywhere {
        fn country(&self, _ip: IpAddr) -> Option<[u8; 2]> {
            Some(*b"XX")
        }
    }

    async fn get(geoip: Arc<GeoIp>, query: &str) -> (StatusCode, serde_json::Value) {
        let uri: Uri = format!("/api/geoip?{query}").parse().unwrap();
        let response = handle(geoip, uri).await;
        let status = response.status();
        let body = response.into_body().collect().await.unwrap().to_bytes();
        (status, serde_json::from_slice(&body).unwrap())
    }

    #[test]
    fn filters_non_public_addresses() {
        for ip in [
            "10.1.2.3",
            "172.16.0.1",
            "192.168.1.19",
            "127.0.0.1",
            "169.254.1.1",
            "100.64.0.1",
            "100.127.255.255",
            "192.0.0.8",
            "192.0.2.1",
            "198.51.100.7",
            "203.0.113.24",
            "198.18.0.1",
            "224.0.0.1",
            "240.0.0.1",
            "255.255.255.255",
            "0.0.0.0",
            "::1",
            "::",
            "fe80::1",
            "fc00::1",
            "fd12::1",
            "ff02::1",
            "2001:db8::1",
            "2001::1",
        ] {
            assert!(!is_public(ip.parse().unwrap()), "{ip} is not public");
        }
        for ip in [
            "1.1.1.1",
            "100.128.0.1",
            "8.8.8.8",
            "2a00:1450::1",
            "2001:4860::1",
        ] {
            assert!(is_public(ip.parse().unwrap()), "{ip} is public");
        }
    }

    #[test]
    fn parses_addresses_with_ports_and_mapped_v4() {
        assert_eq!(
            parse_address("1.1.1.1:8621"),
            Some("1.1.1.1".parse().unwrap())
        );
        assert_eq!(
            parse_address("[2a00:1450::1]:8621"),
            Some("2a00:1450::1".parse().unwrap())
        );
        assert_eq!(
            parse_address("::ffff:10.0.0.1"),
            Some("10.0.0.1".parse().unwrap())
        );
        assert_eq!(parse_address("hidden"), None);
    }

    #[test]
    fn country_codes_are_two_letters() {
        assert_eq!(country_code("de"), Some(*b"DE"));
        assert_eq!(country_code("DEU"), None);
        assert_eq!(country_code("1A"), None);
    }

    #[tokio::test]
    async fn answers_each_address_once() {
        let geoip = GeoIp::new(Box::new(Everywhere));
        let (status, body) = get(
            geoip,
            "ip=1.1.1.1:8621,10.0.0.1&ip=%5B2a00%3A1450%3A%3A1%5D%3A80,nope,1.1.1.1:8621",
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(
            body,
            json!({ "countries": {
                "1.1.1.1:8621": "XX",
                "10.0.0.1": null,
                "[2a00:1450::1]:80": "XX",
                "nope": null,
            }})
        );
    }

    #[tokio::test]
    async fn rejects_empty_and_oversized_queries() {
        let geoip = GeoIp::new(Box::new(Everywhere));
        let (status, body) = get(geoip.clone(), "other=1").await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(body["error"], "invalid_query");
        let many = (0..=MAX_ADDRESSES)
            .map(|i| format!("1.1.{}.{}", i / 256, i % 256))
            .collect::<Vec<_>>()
            .join(",");
        let (status, _) = get(geoip.clone(), &format!("ip={many}")).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        let (status, _) = get(geoip, "ip=%zz").await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
    }

    #[tokio::test]
    async fn reports_a_missing_database() {
        let geoip = GeoIp::from_env(Some("/nonexistent/geoip.mmdb"));
        assert!(!geoip.is_available());
        let (status, body) = get(geoip, "ip=1.1.1.1").await;
        assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
        assert_eq!(body["error"], "geoip_unavailable");
        assert!(!GeoIp::from_env(Some("off")).is_available());
        assert!(!GeoIp::from_env(None).is_available());
    }

    /// Reads a real database: `OUTPACE_DASH_GEOIP_TEST_DB=/path/to/dbip-country-lite.mmdb`.
    #[test]
    #[ignore = "needs OUTPACE_DASH_GEOIP_TEST_DB"]
    fn real_database_answers_public_resolvers() {
        let path = std::env::var("OUTPACE_DASH_GEOIP_TEST_DB").expect("set the database path");
        let geoip = GeoIp::from_env(Some(&path));
        assert!(geoip.is_available());
        // Public anycast resolvers: some country, never a private-range answer.
        assert!(geoip.country("1.1.1.1").is_some());
        assert!(geoip.country("8.8.8.8:53").is_some());
        assert_eq!(geoip.country("192.168.1.1"), None);
    }
}
