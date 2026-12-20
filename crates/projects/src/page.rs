//! Looking at the page a link leads to, for Tara's help and to be sure the link works. The core goes out to a
//! stranger's address here, so it connects only to the public address the name had when checked (a name that points,
//! or later points, at an internal address cannot reach one), follows at most 3 redirects and checks each, and reads
//! a little of the page. What a page says is data; nothing in it is ever an instruction.
use std::{
    net::{IpAddr, SocketAddr},
    time::Duration,
};

use reqwest::{StatusCode as Http, header, redirect::Policy};
use tara_db::{Result, bad};

use crate::rules;

const MAX_BYTES: usize = 200 * 1024;
const MAX_HOPS: usize = 3;
const TIMEOUT: Duration = Duration::from_secs(8);
const FIELD: usize = 300;

/// What a page says about itself.
#[derive(Debug, Default, Clone, PartialEq)]
pub struct Page {
    /// Where the link led, after its redirects.
    pub url: String,
    pub title: String,
    pub description: String,
}

fn public(ip: IpAddr) -> bool {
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

fn unreachable() -> tara_db::Error {
    bad("That page could not be reached. Check the link opens for anyone, then try again")
}

/// The page at `raw`, or why it cannot be listed.
pub async fn read(raw: &str) -> Result<Page> {
    let mut url = rules::address(raw)?;
    for _ in 0..=MAX_HOPS {
        let host = url.host_str().ok_or_else(unreachable)?.to_owned();
        let addrs: Vec<SocketAddr> = tokio::net::lookup_host((host.as_str(), 443)).await.map_err(|_| unreachable())?.collect();
        let addr = *addrs.first().ok_or_else(unreachable)?;
        if addrs.iter().any(|addr| !public(addr.ip())) {
            return Err(bad("A link must lead to a public website, not to a private network"));
        }
        let client = reqwest::Client::builder()
            .user_agent("Taraspace-Projects")
            .redirect(Policy::none())
            .timeout(TIMEOUT)
            .resolve(&host, addr)
            .build()
            .map_err(|_| unreachable())?;
        let mut response = client
            .get(url.clone())
            .header(header::ACCEPT, "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1")
            .send()
            .await
            .map_err(|_| unreachable())?;
        let status = response.status();
        if status.is_redirection() {
            let next = response
                .headers()
                .get(header::LOCATION)
                .and_then(|value| value.to_str().ok())
                .and_then(|value| url.join(value).ok())
                .ok_or_else(unreachable)?;
            // Each hop is held to the same rules as the first.
            url = rules::address(next.as_str())?;
            continue;
        }
        // A site that turns programs away still exists: the person writes the summary without the page.
        let turned_away = matches!(status, Http::UNAUTHORIZED | Http::FORBIDDEN | Http::TOO_MANY_REQUESTS);
        if !status.is_success() && !turned_away {
            return Err(bad(&format!("That page answers with {}, so it cannot be listed", status.as_u16())));
        }
        let mut page = Page {
            url: rules::stored(&url),
            ..Page::default()
        };
        let html = response
            .headers()
            .get(header::CONTENT_TYPE)
            .and_then(|value| value.to_str().ok())
            .is_some_and(|kind| kind.contains("html"));
        if status.is_success() && html {
            let mut body: Vec<u8> = Vec::new();
            while body.len() < MAX_BYTES {
                match response.chunk().await {
                    Ok(Some(chunk)) => body.extend_from_slice(&chunk),
                    _ => break,
                }
            }
            let (title, description) = describe(&String::from_utf8_lossy(&body));
            page.title = title;
            page.description = description;
        }
        return Ok(page);
    }
    Err(bad("That link sends the visitor round too many times"))
}

/// One fetched page, for readers that look at the whole of it (the site audit). The status is whatever the site said.
#[derive(Debug, Clone)]
pub struct Fetched {
    /// Where the link led, after its redirects.
    pub url: String,
    pub status: u16,
    pub html: bool,
    pub body: String,
    /// The body was longer than `max_bytes` and was cut.
    pub cut: bool,
}

/// The page at `raw` under the same rules as `read` (https, public name, no port, public address only, 3 checked
/// redirects, 8 s), reading at most `max_bytes` of any kind of body. A non-success status is returned, not refused.
pub async fn fetch(raw: &str, max_bytes: usize) -> Result<Fetched> {
    let mut url = rules::address(raw)?;
    for _ in 0..=MAX_HOPS {
        let host = url.host_str().ok_or_else(unreachable)?.to_owned();
        let addrs: Vec<SocketAddr> = tokio::net::lookup_host((host.as_str(), 443)).await.map_err(|_| unreachable())?.collect();
        let addr = *addrs.first().ok_or_else(unreachable)?;
        if addrs.iter().any(|addr| !public(addr.ip())) {
            return Err(bad("A link must lead to a public website, not to a private network"));
        }
        let client = reqwest::Client::builder()
            .user_agent("Taraspace-Audit")
            .redirect(Policy::none())
            .timeout(TIMEOUT)
            .resolve(&host, addr)
            .build()
            .map_err(|_| unreachable())?;
        let mut response = client
            .get(url.clone())
            .header(header::ACCEPT, "text/html,application/xhtml+xml;q=0.9,text/plain;q=0.8,*/*;q=0.1")
            .send()
            .await
            .map_err(|_| unreachable())?;
        let status = response.status();
        if status.is_redirection() {
            let next = response
                .headers()
                .get(header::LOCATION)
                .and_then(|value| value.to_str().ok())
                .and_then(|value| url.join(value).ok())
                .ok_or_else(unreachable)?;
            url = rules::address(next.as_str())?;
            continue;
        }
        let html = response
            .headers()
            .get(header::CONTENT_TYPE)
            .and_then(|value| value.to_str().ok())
            .is_some_and(|kind| kind.contains("html"));
        let mut body: Vec<u8> = Vec::new();
        let mut cut = false;
        loop {
            if body.len() >= max_bytes {
                cut = true;
                break;
            }
            match response.chunk().await {
                Ok(Some(chunk)) => body.extend_from_slice(&chunk),
                _ => break,
            }
        }
        body.truncate(max_bytes);
        return Ok(Fetched {
            url: rules::stored(&url),
            status: status.as_u16(),
            html,
            body: String::from_utf8_lossy(&body).into_owned(),
            cut,
        });
    }
    Err(bad("That link sends the visitor round too many times"))
}

fn clean(text: &str) -> String {
    let decoded = text
        .replace("&amp;", "&")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&apos;", "'")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&nbsp;", " ");
    let flat: String = decoded.chars().map(|c| if c.is_control() { ' ' } else { c }).collect();
    flat.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(FIELD).collect()
}

/// The attribute `name` of one tag's text, between quotes.
fn attribute(tag: &str, name: &str) -> Option<String> {
    let lower = tag.to_ascii_lowercase();
    let start = lower.find(&format!("{name}="))? + name.len() + 1;
    let rest = tag.get(start..)?;
    let quote = rest.chars().next().filter(|c| *c == '"' || *c == '\'')?;
    let inner = &rest[1..];
    Some(inner[..inner.find(quote)?].to_owned())
}

/// A page's title and description: its Open Graph ones first, else its own.
pub fn describe(html: &str) -> (String, String) {
    let lower = html.to_ascii_lowercase();
    let (mut og_title, mut og_description, mut description) = (String::new(), String::new(), String::new());
    let mut at = 0;
    while let Some(found) = lower[at..].find("<meta") {
        let begin = at + found;
        let end = lower[begin..].find('>').map_or(lower.len(), |close| begin + close);
        let tag = &html[begin..end.min(html.len())];
        let content = attribute(tag, "content").map(|text| clean(&text)).unwrap_or_default();
        match attribute(tag, "property")
            .or_else(|| attribute(tag, "name"))
            .map(|name| name.to_lowercase())
            .as_deref()
        {
            Some("og:title") => og_title = content,
            Some("og:description") => og_description = content,
            Some("description") => description = content,
            _ => {}
        }
        at = end.max(begin + 5);
    }
    let own_title = lower
        .find("<title")
        .and_then(|open| lower[open..].find('>').map(|close| open + close + 1))
        .and_then(|from| lower[from..].find("</title>").map(|to| clean(&html[from..from + to])))
        .unwrap_or_default();
    let title = if og_title.is_empty() { own_title } else { og_title };
    (title, if og_description.is_empty() { description } else { og_description })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_page_describes_itself_and_what_it_says_is_tidied() {
        let html = r#"<html><head><title> My &amp; Game
 </title><meta name="description" content="Plain one"><META PROPERTY='og:description' CONTENT='Open  graph &quot;one&quot;'></head>"#;
        assert_eq!(describe(html), ("My & Game".to_owned(), "Open graph \"one\"".to_owned()));
        assert_eq!(describe("<p>nothing</p>"), (String::new(), String::new()));
        assert_eq!(describe("<meta content=\"x"), (String::new(), String::new()));
    }

    #[test]
    fn only_public_addresses_are_reached() {
        for refused in [
            "127.0.0.1",
            "10.1.2.3",
            "192.168.0.9",
            "169.254.169.254",
            "100.64.0.1",
            "0.0.0.0",
            "::1",
            "fd00::1",
            "fe80::1",
            "::ffff:10.0.0.1",
        ] {
            assert!(!public(refused.parse().unwrap()), "{refused}");
        }
        assert!(public("93.184.216.34".parse().unwrap()));
        assert!(public("2606:2800:220:1::1".parse().unwrap()));
    }

    #[tokio::test]
    async fn an_address_in_a_link_is_refused_before_any_connection() {
        assert!(read("https://127.0.0.1/").await.is_err());
        assert!(read("http://example.com").await.is_err());
    }
}
