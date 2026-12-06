//! The dashboard's own address as an engine sees it, so the web app can mark the viewers that
//! play through the dashboard (the engine records the TCP peer of each viewer request).
//!
//! The address is the local end of a UDP socket `connect()`ed to the engine: the kernel picks
//! the route and source address without sending a packet. It matches the source address of the
//! proxy's TCP connections unless something between the dashboard and the engine rewrites
//! addresses (NAT, Docker port publishing towards the host, a reverse proxy).

use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};

use tokio::net::UdpSocket;

/// The local address used to reach `host:port`, or `None` when the host does not resolve or
/// no route exists. One DNS lookup and one UDP socket; no packets are sent.
pub async fn address_towards(host: &str, port: u16) -> Option<IpAddr> {
    let host = host
        .strip_prefix('[')
        .and_then(|h| h.strip_suffix(']'))
        .unwrap_or(host);
    let target = tokio::net::lookup_host((host, port)).await.ok()?.next()?;
    let local: SocketAddr = match target {
        SocketAddr::V4(_) => (Ipv4Addr::UNSPECIFIED, 0).into(),
        SocketAddr::V6(_) => (Ipv6Addr::UNSPECIFIED, 0).into(),
    };
    let socket = UdpSocket::bind(local).await.ok()?;
    socket.connect(target).await.ok()?;
    let ip = socket.local_addr().ok()?.ip();
    // The engine reports IPv4-mapped IPv6 peers as IPv4; match that.
    Some(match ip {
        IpAddr::V6(v6) => v6.to_ipv4_mapped().map_or(ip, IpAddr::V4),
        v4 => v4,
    })
}

/// Splits a URL authority (`host`, `host:port`, `[v6]:port`) into host and port, defaulting the
/// port by scheme.
pub fn host_port(authority: &str, https: bool) -> Option<(&str, u16)> {
    let default = if https { 443 } else { 80 };
    if let Some(rest) = authority.strip_prefix('[') {
        let (host, after) = rest.split_once(']')?;
        let port = match after.strip_prefix(':') {
            Some(port) => port.parse().ok()?,
            None if after.is_empty() => default,
            None => return None,
        };
        return Some((host, port));
    }
    match authority.rsplit_once(':') {
        Some((host, port)) => Some((host, port.parse().ok()?)),
        None => Some((authority, default)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splits_authorities() {
        assert_eq!(host_port("outpace:6878", false), Some(("outpace", 6878)));
        assert_eq!(host_port("outpace", false), Some(("outpace", 80)));
        assert_eq!(host_port("outpace", true), Some(("outpace", 443)));
        assert_eq!(host_port("[::1]:6878", false), Some(("::1", 6878)));
        assert_eq!(host_port("[::1]", true), Some(("::1", 443)));
        assert_eq!(host_port("host:notaport", false), None);
    }

    #[tokio::test]
    async fn loopback_engine_sees_loopback() {
        // Nothing needs to listen: a UDP connect sends no packet.
        assert_eq!(
            address_towards("127.0.0.1", 9).await,
            Some(IpAddr::V4(Ipv4Addr::LOCALHOST))
        );
    }

    #[tokio::test]
    async fn unresolvable_host_has_no_address() {
        assert_eq!(address_towards("no-such-host.invalid", 80).await, None);
    }
}
