//! Who may audit what, and how much. Everything the audit refuses or limits is decided here.
use reqwest::Url;
use tara_db::{Result, bad};

/// Audits a signed-in member may start a day.
pub const MEMBER_PER_DAY: i64 = 30;
/// Audits one network address may start a day without signing in.
pub const GUEST_PER_IP_PER_DAY: i64 = 5;
/// Audits all signed-out visitors together may start a day (what the whole public page may cost us).
pub const GUEST_PER_DAY: i64 = 300;
/// Audits running at once on one core copy; the rest are told to try again in a moment.
pub const AT_ONCE: usize = 4;
/// The home page and at most this many inner pages of the same site.
pub const INNER_PAGES: usize = 5;
/// The most of one page that is read.
pub const PAGE_BYTES: usize = 300 * 1024;
/// The most of robots.txt, sitemap.xml or llms.txt that is read.
pub const FILE_BYTES: usize = 100 * 1024;
/// Finished audits a member sees in their history.
pub const HISTORY: i64 = 30;

/// The link as a checked address: https, a public name, no port, no login in it (the same rules as a project link).
pub fn target(raw: &str) -> Result<Url> {
    let raw = raw.trim();
    if raw.is_empty() || raw.len() > 300 {
        return Err(bad("Give the site's link: up to 300 characters"));
    }
    let with_scheme = if raw.contains("://") { raw.to_owned() } else { format!("https://{raw}") };
    tara_projects::rules::address(&with_scheme)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_link_must_be_a_public_https_site() {
        assert!(target("example.com").is_ok());
        assert!(target("https://example.com/shop?utm_source=x#top").is_ok());
        for refused in [
            "",
            "http://example.com",
            "https://127.0.0.1/",
            "https://localhost/",
            "https://user:pw@example.com",
            "https://example.com:8443/",
            "https://10.0.0.1",
            "ftp://example.com",
        ] {
            assert!(target(refused).is_err(), "{refused}");
        }
        assert!(target(&format!("https://example.com/{}", "a".repeat(300))).is_err());
    }
}
