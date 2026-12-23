//! A small reader for the HTML of a stranger's page: only what the audit looks at, never run or kept. What a page
//! says is data. Offsets are into the lowercase copy, which has the same byte length as the page.
use reqwest::Url;
use serde::Serialize;

/// The attributes of one tag, names in lowercase.
pub fn attributes(tag: &str) -> Vec<(String, String)> {
    let mut out = Vec::new();
    let bytes = tag.as_bytes();
    let mut i = tag.find(|c: char| c.is_whitespace()).unwrap_or(tag.len());
    while i < bytes.len() {
        while i < bytes.len() && (bytes[i].is_ascii_whitespace() || bytes[i] == b'/' || bytes[i] == b'>') {
            i += 1;
        }
        let start = i;
        while i < bytes.len() && !bytes[i].is_ascii_whitespace() && bytes[i] != b'=' && bytes[i] != b'>' && bytes[i] != b'/' {
            i += 1;
        }
        if start == i {
            break;
        }
        let name = tag[start..i].to_ascii_lowercase();
        while i < bytes.len() && bytes[i].is_ascii_whitespace() {
            i += 1;
        }
        let mut value = String::new();
        if i < bytes.len() && bytes[i] == b'=' {
            i += 1;
            while i < bytes.len() && bytes[i].is_ascii_whitespace() {
                i += 1;
            }
            if i < bytes.len() && (bytes[i] == b'"' || bytes[i] == b'\'') {
                let quote = bytes[i];
                i += 1;
                let from = i;
                while i < bytes.len() && bytes[i] != quote {
                    i += 1;
                }
                value = tag[from..i].to_owned();
                i += 1;
            } else {
                let from = i;
                while i < bytes.len() && !bytes[i].is_ascii_whitespace() && bytes[i] != b'>' {
                    i += 1;
                }
                value = tag[from..i].to_owned();
            }
        }
        out.push((name, value));
    }
    out
}

pub fn attr(tag: &str, name: &str) -> Option<String> {
    attributes(tag).into_iter().find(|(key, _)| key == name).map(|(_, value)| value)
}

pub fn decode(text: &str) -> String {
    let text = text
        .replace("&nbsp;", " ")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&apos;", "'")
        .replace("&amp;", "&");
    text.chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

/// Text with its tags, scripts, styles and comments taken out.
pub fn text(html: &str) -> String {
    let lower = html.to_ascii_lowercase();
    let mut out = String::with_capacity(html.len() / 3);
    let mut i = 0;
    while i < html.len() {
        let Some(open) = html[i..].find('<').map(|n| i + n) else {
            out.push_str(&html[i..]);
            break;
        };
        out.push_str(&html[i..open]);
        if lower[open..].starts_with("<!--") {
            i = lower[open..].find("-->").map_or(html.len(), |n| open + n + 3);
            continue;
        }
        let skipped = ["script", "style", "noscript", "svg"].into_iter().find(|name| {
            lower[open + 1..].starts_with(name) && lower[open + 1 + name.len()..].starts_with(|c: char| c == '>' || c == '/' || c.is_whitespace())
        });
        if let Some(name) = skipped {
            let close = format!("</{name}");
            i = lower[open..].find(&close).map_or(html.len(), |n| {
                let at = open + n;
                lower[at..].find('>').map_or(html.len(), |m| at + m + 1)
            });
            continue;
        }
        out.push(' ');
        i = tag_end(html, open);
    }
    decode(&out)
}

/// The page with comments, scripts and styles cut out, so a link or tag inside one is never read as the page's own.
pub fn inert_removed(html: &str) -> String {
    let lower = html.to_ascii_lowercase();
    let mut out = String::with_capacity(html.len());
    let mut i = 0;
    while i < html.len() {
        let Some(open) = html[i..].find('<').map(|n| i + n) else {
            out.push_str(&html[i..]);
            break;
        };
        out.push_str(&html[i..open]);
        if lower[open..].starts_with("<!--") {
            i = lower[open..].find("-->").map_or(html.len(), |n| open + n + 3);
            continue;
        }
        let skipped = ["script", "style"].into_iter().find(|name| {
            lower[open + 1..].starts_with(name) && lower[open + 1 + name.len()..].starts_with(|c: char| c == '>' || c == '/' || c.is_whitespace())
        });
        if let Some(name) = skipped {
            let close = format!("</{name}");
            i = lower[open..].find(&close).map_or(html.len(), |n| {
                let at = open + n;
                lower[at..].find('>').map_or(html.len(), |m| at + m + 1)
            });
            continue;
        }
        let end = tag_end(html, open);
        out.push_str(&html[open..end]);
        i = end;
    }
    out
}

/// The byte after the `>` that closes the tag opened at `open`, with quotes respected.
fn tag_end(html: &str, open: usize) -> usize {
    let bytes = html.as_bytes();
    let mut quote = 0u8;
    let mut i = open + 1;
    while i < bytes.len() {
        let b = bytes[i];
        if quote != 0 {
            if b == quote {
                quote = 0;
            }
        } else if b == b'"' || b == b'\'' {
            quote = b;
        } else if b == b'>' {
            return i + 1;
        }
        i += 1;
    }
    bytes.len()
}

/// Every `<name ...>` as (the tag's text, what is between it and its closing tag, tags removed).
pub fn elements(html: &str, name: &str, with_inner: bool) -> Vec<(String, String)> {
    let lower = html.to_ascii_lowercase();
    let open_pat = format!("<{name}");
    let close_pat = format!("</{name}");
    let mut out = Vec::new();
    let mut at = 0;
    while let Some(found) = lower[at..].find(&open_pat) {
        let begin = at + found;
        let after = begin + open_pat.len();
        if !lower[after..].starts_with(|c: char| c == '>' || c == '/' || c.is_whitespace()) {
            at = after;
            continue;
        }
        let end = tag_end(html, begin);
        let tag = html[begin..end].to_owned();
        let mut inner = String::new();
        if with_inner {
            let stop = lower[end..].find(&close_pat).map_or(html.len(), |n| end + n).min(end + 4000);
            inner = text(&html[end..stop.max(end)]);
        }
        out.push((tag, inner));
        at = end.max(after);
    }
    out
}

fn words(text: &str) -> usize {
    let spaced = text.split_whitespace().count();
    // Thai, Burmese and Lao are written without spaces: about six letters make a word.
    let unspaced = text.chars().filter(|c| matches!(*c as u32, 0x0E00..=0x0EFF | 0x1000..=0x109F)).count() / 6;
    spaced + unspaced
}

/// A page that hides from search with fewer words than this is an app's screen, not a page to read.
const APP_SCREEN_WORDS: usize = 50;
/// A page with a password box and fewer words than this is a sign-in page.
const SIGN_IN_WORDS: usize = 150;

const MESSAGING: &[&str] = &[
    "wa.me",
    "api.whatsapp.com",
    "whatsapp.com",
    "line.me",
    "lin.ee",
    "m.me",
    "t.me",
    "viber.com",
    "wechat.com",
    "messenger.com",
];
const SOCIAL: &[&str] = &[
    "facebook.com",
    "instagram.com",
    "tiktok.com",
    "youtube.com",
    "x.com",
    "twitter.com",
    "linkedin.com",
    "pinterest.com",
];
const ACTION: &[&str] = &[
    "book",
    "buy",
    "order",
    "contact",
    "call",
    "get started",
    "get a quote",
    "quote",
    "reserve",
    "sign up",
    "subscribe",
    "try",
    "start",
    "shop",
    "จอง",
    "สั่ง",
    "ติดต่อ",
    "โทร",
    "สมัคร",
    "ซื้อ",
];

#[derive(Debug, Default, Clone, Serialize)]
pub struct Link {
    pub url: String,
    pub text: String,
}

/// What one page shows about itself. Nothing in it is the page's own text beyond short fields, and none is logged.
#[derive(Debug, Default, Clone, Serialize)]
pub struct PageInfo {
    pub url: String,
    pub status: u16,
    pub html: bool,
    pub title: String,
    pub description: String,
    pub canonical: String,
    pub h1: Vec<String>,
    pub h2: usize,
    /// Pictures that need a text description; decorative ones are counted apart.
    pub images: usize,
    pub images_missing_alt: usize,
    pub images_decorative: usize,
    /// Meant for signed-in people, so there is nothing to judge from outside.
    pub members_only: bool,
    pub viewport: bool,
    pub lang: String,
    pub noindex: bool,
    pub og_image: bool,
    pub schema: Vec<String>,
    pub words: usize,
    pub tel: bool,
    pub mailto: bool,
    pub messaging: bool,
    pub social: bool,
    pub forms: usize,
    pub actions: usize,
    #[serde(skip)]
    pub links: Vec<Link>,
}

fn short(text: &str, to: usize) -> String {
    text.chars().take(to).collect()
}

pub fn parse(url: &Url, status: u16, html_type: bool, body: &str) -> PageInfo {
    let mut page = PageInfo {
        url: url.as_str().trim_end_matches('/').to_owned(),
        status,
        html: html_type,
        ..PageInfo::default()
    };
    if !html_type || !(200..300).contains(&status) {
        return page;
    }
    let schema = jsonld_types(body);
    let owned = inert_removed(body);
    let body = owned.as_str();
    page.title = elements(body, "title", true).first().map(|(_, inner)| short(inner, 200)).unwrap_or_default();
    for (tag, _) in elements(body, "meta", false) {
        let name = attr(&tag, "name").or_else(|| attr(&tag, "property")).unwrap_or_default().to_ascii_lowercase();
        let content = decode(&attr(&tag, "content").unwrap_or_default());
        match name.as_str() {
            "description" if page.description.is_empty() => page.description = short(&content, 400),
            "viewport" => page.viewport = !content.is_empty(),
            "robots" | "googlebot" => page.noindex |= content.to_ascii_lowercase().contains("noindex"),
            "og:image" => page.og_image |= !content.is_empty(),
            _ => {}
        }
    }
    for (tag, _) in elements(body, "link", false) {
        if attr(&tag, "rel").is_some_and(|rel| rel.to_ascii_lowercase().split_whitespace().any(|r| r == "canonical")) {
            page.canonical = short(&attr(&tag, "href").unwrap_or_default(), 300);
        }
    }
    if let Some((tag, _)) = elements(body, "html", false).first() {
        page.lang = short(&attr(tag, "lang").unwrap_or_default(), 20);
    }
    page.h1 = elements(body, "h1", true)
        .into_iter()
        .map(|(_, inner)| short(&inner, 160))
        .filter(|t| !t.is_empty())
        .collect();
    page.h2 = elements(body, "h2", true).len();
    for (tag, _) in elements(body, "img", false) {
        let is = |name: &str, value: &str| attr(&tag, name).is_some_and(|found| found.trim().eq_ignore_ascii_case(value));
        // An empty `alt` is how a page says a picture is only decoration; leaving `alt` out is the mistake.
        if is("alt", "") || is("aria-hidden", "true") || is("role", "presentation") || is("role", "none") {
            page.images_decorative += 1;
            continue;
        }
        page.images += 1;
        if attr(&tag, "alt").is_none() {
            page.images_missing_alt += 1;
        }
    }
    page.schema = schema;
    page.words = words(&text(body));
    page.forms = elements(body, "form", false).len();
    let password = elements(body, "input", false)
        .iter()
        .any(|(tag, _)| attr(tag, "type").is_some_and(|kind| kind.eq_ignore_ascii_case("password")));
    // An app's own screen hides from search and has almost no words until someone signs in. A page with real words that
    // hides from search is not one: that may be a mistake, and is reported.
    page.members_only = (page.noindex && page.words < APP_SCREEN_WORDS) || (password && page.words < SIGN_IN_WORDS);
    page.actions += elements(body, "button", false).len();
    for (tag, inner) in elements(body, "a", true) {
        let Some(href) = attr(&tag, "href") else { continue };
        let href = href.trim().to_owned();
        let lower = href.to_ascii_lowercase();
        let label = inner.to_lowercase();
        if lower.starts_with("tel:") {
            page.tel = true;
        } else if lower.starts_with("mailto:") {
            page.mailto = true;
        } else if let Ok(target) = url.join(&href) {
            let host = target.host_str().unwrap_or_default().to_ascii_lowercase();
            if MESSAGING.iter().any(|m| host == *m || host.ends_with(&format!(".{m}"))) {
                page.messaging = true;
            }
            if SOCIAL.iter().any(|s| host == *s || host.ends_with(&format!(".{s}"))) {
                page.social = true;
            }
            if matches!(target.scheme(), "http" | "https") {
                let mut target = target;
                target.set_fragment(None);
                page.links.push(Link {
                    url: target.to_string(),
                    text: short(&inner, 80),
                });
            }
        }
        let class = attr(&tag, "class").unwrap_or_default().to_ascii_lowercase();
        let role = attr(&tag, "role").unwrap_or_default().to_ascii_lowercase();
        let looks_like_button = class.contains("btn") || class.contains("button") || class.contains("cta") || role == "button";
        if lower.starts_with("tel:") || (looks_like_button && ACTION.iter().any(|a| label.contains(a))) {
            page.actions += 1;
        }
    }
    page
}

fn jsonld_types(body: &str) -> Vec<String> {
    let lower = body.to_ascii_lowercase();
    let mut found: Vec<String> = Vec::new();
    let mut at = 0;
    while let Some(n) = lower[at..].find("ld+json") {
        let from = at + n;
        let Some(start) = lower[from..].find('>').map(|m| from + m + 1) else { break };
        let end = lower[start..].find("</script").map_or(lower.len(), |m| start + m);
        let block = &lower[start..end];
        for kind in [
            "localbusiness",
            "organization",
            "product",
            "service",
            "website",
            "faqpage",
            "article",
            "breadcrumblist",
            "restaurant",
            "hotel",
            "person",
        ] {
            if block.contains(&format!("\"{kind}\"")) || block.contains(&format!("schema.org/{kind}")) {
                found.push(kind.to_owned());
            }
        }
        if found.is_empty() {
            found.push("other".into());
        }
        at = end;
    }
    found.sort();
    found.dedup();
    found
}

#[cfg(test)]
mod tests {
    use super::*;

    const PAGE: &str = r#"<!doctype html><html lang="th"><head><title> Shop &amp; Spa </title>
<meta name="description" content="A calm spa in Chiang Mai"><meta name="viewport" content="width=device-width">
<meta property="og:image" content="/a.png"><meta name="robots" content="NOINDEX, follow">
<link rel="canonical" href="https://x.test/"><script type="application/ld+json">{"@type":"LocalBusiness"}</script>
<style>p{color:red}</style></head><body><h1>Welcome</h1><h2>One</h2><img src=a.png alt="a"><img src=b.png>
<script>var a = "<a href='/hidden'>x</a>";</script>
<p>Hello world, this is text.</p><a class="btn primary" href="/contact">Book now</a>
<a href="tel:+66123">Call</a><a href="https://wa.me/66123">Chat</a><a href="https://facebook.com/x">fb</a>
<a href='/services#top'>Services</a><form action="/x"><input></form><!-- <a href="/c">no</a> --></body></html>"#;

    #[test]
    fn a_page_is_read_for_what_the_audit_needs() {
        let url = Url::parse("https://x.test/").unwrap();
        let page = parse(&url, 200, true, PAGE);
        assert_eq!(page.title, "Shop & Spa");
        assert_eq!(page.description, "A calm spa in Chiang Mai");
        assert!(page.viewport && page.noindex && page.og_image && page.tel && page.messaging && page.social);
        assert_eq!((page.lang.as_str(), page.canonical.as_str()), ("th", "https://x.test/"));
        assert_eq!((page.h1.len(), page.h2, page.images, page.images_missing_alt, page.forms), (1, 1, 2, 1, 1));
        assert_eq!(page.schema, vec!["localbusiness".to_owned()]);
        assert!(page.actions >= 2);
        let urls: Vec<&str> = page.links.iter().map(|l| l.url.as_str()).collect();
        assert!(urls.contains(&"https://x.test/contact") && urls.contains(&"https://x.test/services"));
        assert!(!urls.iter().any(|u| u.ends_with("/hidden") || u.ends_with("/c")));
    }

    #[test]
    fn decoration_is_not_a_missing_description() {
        let url = Url::parse("https://x.test/").unwrap();
        let page = parse(
            &url,
            200,
            true,
            r#"<img src=1 alt=""><img src=2 alt><img src=3 aria-hidden="true"><img src=4 role=presentation><img src=5 alt="A room"><img src=6>"#,
        );
        assert_eq!((page.images_decorative, page.images, page.images_missing_alt), (4, 2, 1));
    }

    #[test]
    fn a_page_for_members_is_told_from_a_hidden_public_one() {
        let url = Url::parse("https://x.test/app").unwrap();
        let members = |body: &str| parse(&url, 200, true, body).members_only;
        let hide = r#"<meta name="robots" content="noindex">"#;
        assert!(members(&format!("{hide}<p>Loading…</p>")));
        assert!(members(r#"<form><input type="password"></form>"#));
        assert!(!members(&format!("{hide}<p>{}</p>", "word ".repeat(60))));
        assert!(!members("<p>Short page</p>"));
    }

    #[test]
    fn visible_text_leaves_out_scripts_and_comments() {
        let t = text("<p>One</p><script>x()</script><!-- no --><b>two</b>");
        assert_eq!(t, "One two");
    }

    #[test]
    fn a_page_that_failed_has_nothing_to_read() {
        let url = Url::parse("https://x.test/").unwrap();
        let page = parse(&url, 404, true, PAGE);
        assert!(page.title.is_empty() && page.links.is_empty());
    }
}
