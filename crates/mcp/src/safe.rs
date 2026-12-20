//! Where the core may go. A member types the address, so it is held to the same rules as any stranger's link: https,
//! a public name (no IP, no private suffix, no login in the address), and a connection made only to the public
//! address the name had when checked. `allow_local` (development only) lifts these.
use std::net::{IpAddr, SocketAddr};

use reqwest::Url;
use tara_db::{Result, bad};

pub fn public(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(ip) => {
            !(ip.is_private()
                || ip.is_loopback()
                || ip.is_link_local()
                || ip.is_unspecified()
                || ip.is_broadcast()
                || ip.is_documentation()
                || ip.octets()[0] == 100 && (64..128).contains(&ip.octets()[1])
                || ip.octets()[0] == 0)
        }
        IpAddr::V6(ip) => {
            !(ip.is_loopback()
                || ip.is_unspecified()
                || (ip.segments()[0] & 0xfe00) == 0xfc00
                || (ip.segments()[0] & 0xffc0) == 0xfe80
                || ip.to_ipv4_mapped().is_some())
        }
    }
}

pub fn parse(raw: &str, allow_local: bool) -> Result<Url> {
    if raw.len() > 500 {
        return Err(bad("That address is too long"));
    }
    let url = Url::parse(raw.trim()).map_err(|_| bad("That is not a web address"))?;
    if url.scheme() != "https" && !(allow_local && url.scheme() == "http") {
        return Err(bad("An MCP server address must start with https://"));
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err(bad("Leave the login out of the address; use the sign-in options"));
    }
    if url.fragment().is_some() {
        return Err(bad("Leave the # part out of the address"));
    }
    if allow_local {
        return Ok(url);
    }
    let host = url.host_str().ok_or_else(|| bad("That address has no name in it"))?.to_ascii_lowercase();
    let named = !host.starts_with('[') && host.parse::<IpAddr>().is_err() && host.contains('.');
    let private = [".local", ".internal", ".localhost", ".lan", ".home", ".corp"]
        .iter()
        .any(|end| host.ends_with(end));
    if !named || private {
        return Err(bad("Use a public name for the server, not an IP address or an internal name"));
    }
    if let Some(port) = url.port()
        && port != 443
        && port < 1024
    {
        return Err(bad("That port is not allowed"));
    }
    Ok(url)
}

/// The one address the name points at, refused if any of its addresses is not public.
pub async fn resolve(url: &Url, allow_local: bool) -> Result<SocketAddr> {
    let host = url.host_str().ok_or_else(|| bad("That address has no name in it"))?;
    let port = url.port_or_known_default().unwrap_or(443);
    let unreachable = || bad("That server could not be reached");
    let addrs: Vec<SocketAddr> = tokio::net::lookup_host((host, port)).await.map_err(|_| unreachable())?.collect();
    let first = *addrs.first().ok_or_else(unreachable)?;
    if !allow_local && addrs.iter().any(|a| !public(a.ip())) {
        return Err(bad("That name leads to a private network, which is not allowed"));
    }
    Ok(first)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_public_https_names_pass() {
        assert!(parse("https://mcp.example.com/mcp", false).is_ok());
        assert!(parse("https://mcp.example.com:8443/sse", false).is_ok());
        for refused in [
            "http://mcp.example.com/mcp",
            "https://127.0.0.1/mcp",
            "https://[::1]/mcp",
            "https://localhost/mcp",
            "https://intranet/mcp",
            "https://db.internal/mcp",
            "https://user:pw@mcp.example.com/mcp",
            "https://mcp.example.com:22/mcp",
            "https://mcp.example.com/mcp#x",
            "file:///etc/passwd",
        ] {
            assert!(parse(refused, false).is_err(), "{refused} should be refused");
        }
        assert!(parse("http://127.0.0.1:9000/mcp", true).is_ok());
    }

    #[test]
    fn private_addresses_are_not_public() {
        for ip in [
            "10.0.0.1",
            "192.168.1.1",
            "127.0.0.1",
            "169.254.169.254",
            "100.64.0.1",
            "::1",
            "fd00::1",
            "fe80::1",
        ] {
            assert!(!public(ip.parse().unwrap()), "{ip}");
        }
        assert!(public("8.8.8.8".parse().unwrap()));
    }
}
