//! The audit itself: read the home page, pick the inner pages that matter, read them, and judge by fixed checks.
//! No model is called and nothing is spent, so the same site gives the same answer. Judged on the HTML the site
//! sends: a page that builds itself in JavaScript, its pictures and its real speed are not looked at (see AGENTS.md).
use std::time::Instant;

use futures_util::future::join_all;
use reqwest::Url;
use serde::Serialize;
use serde_json::{Value, json};
use tara_db::{Result, bad};
use tara_projects::fetch;

use crate::{
    html::{PageInfo, parse},
    rules::{FILE_BYTES, INNER_PAGES, PAGE_BYTES},
};

/// What a link or its words say a page is for, and how much it matters to a visitor (English and Thai).
const VALUE: &[(&[&str], u32)] = &[
    (&["contact", "ติดต่อ", "reach-us", "get-in-touch", "location", "map"], 5),
    (&["book", "booking", "reserve", "appointment", "จอง", "order", "checkout-now"], 5),
    (&["price", "pricing", "package", "rates", "ราคา", "แพ็คเกจ", "fees", "cost"], 4),
    (
        &["service", "บริการ", "treatment", "what-we-do", "solutions", "menu", "room", "course", "class"],
        4,
    ),
    (&["product", "shop", "store", "สินค้า", "collection", "catalog"], 3),
    (&["about", "เกี่ยวกับ", "story", "team"], 2),
    (&["faq", "questions", "คำถาม"], 2),
    (&["blog", "news", "article", "บทความ", "gallery", "review", "testimonial"], 1),
];

/// Pages that are not part of the site's story.
const NOISE: &[&str] = &[
    "login",
    "signin",
    "sign-in",
    "register",
    "signup",
    "cart",
    "wp-admin",
    "wp-json",
    "wp-login",
    "account",
    "privacy",
    "terms",
    "cookie",
    "policy",
    "feed",
    "/tag/",
    "/category/",
    "/author/",
    "logout",
    "?replytocom",
    "xmlrpc",
    "/cdn-cgi/",
    "javascript:",
    "unsubscribe",
];
const FILES: &[&str] = &[
    ".pdf", ".jpg", ".jpeg", ".png", ".gif", ".webp", ".svg", ".zip", ".mp4", ".mp3", ".css", ".js", ".xml", ".ico", ".doc", ".docx",
];

fn bare(host: &str) -> &str {
    host.strip_prefix("www.").unwrap_or(host)
}

fn same_site(a: &Url, b: &Url) -> bool {
    bare(a.host_str().unwrap_or_default()).eq_ignore_ascii_case(bare(b.host_str().unwrap_or_default()))
}

fn depth(url: &Url) -> usize {
    url.path_segments().map_or(0, |s| s.filter(|p| !p.is_empty()).count())
}

fn value(url: &Url, text: &str) -> u32 {
    let hay = format!("{} {}", url.path().to_lowercase(), text.to_lowercase());
    VALUE
        .iter()
        .filter(|(words, _)| words.iter().any(|w| hay.contains(w)))
        .map(|(_, v)| *v)
        .max()
        .unwrap_or(0)
}

/// Same-site pages from the home page's links: the ones that matter first, shallow before deep. Twice `INNER_PAGES` at
/// most, so a page only for members can give its place to the next.
pub fn pick_pages(home: &PageInfo) -> Vec<Url> {
    let Ok(base) = Url::parse(&home.url) else { return Vec::new() };
    let mut seen = vec![base.path().trim_end_matches('/').to_owned()];
    let mut scored: Vec<(i64, Url)> = Vec::new();
    for link in &home.links {
        let Ok(mut url) = Url::parse(&link.url) else { continue };
        if !same_site(&base, &url) {
            continue;
        }
        let _ = url.set_scheme("https");
        let _ = url.set_port(None);
        url.set_query(None);
        url.set_fragment(None);
        let lower = url.as_str().to_lowercase();
        if NOISE.iter().any(|n| lower.contains(n)) || FILES.iter().any(|f| url.path().to_lowercase().ends_with(f)) {
            continue;
        }
        let key = url.path().trim_end_matches('/').to_owned();
        if seen.contains(&key) {
            continue;
        }
        seen.push(key);
        let score = i64::from(value(&url, &link.text)) * 3 - depth(&url) as i64;
        scored.push((score, url));
    }
    scored.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.as_str().cmp(b.1.as_str())));
    scored.into_iter().take(INNER_PAGES * 2).map(|(_, url)| url).collect()
}

/// The three files every site may have beside its pages.
#[derive(Debug, Default, Clone)]
pub struct Files {
    pub robots: Option<String>,
    pub sitemap: bool,
    pub llms: bool,
}

#[derive(Serialize)]
struct Check {
    id: &'static str,
    group: &'static str,
    label: &'static str,
    pass: bool,
    detail: String,
    weight: u32,
    fix: &'static str,
}

fn check(id: &'static str, group: &'static str, label: &'static str, pass: bool, detail: impl Into<String>, weight: u32, fix: &'static str) -> Check {
    Check {
        id,
        group,
        label,
        pass,
        detail: detail.into(),
        weight,
        fix,
    }
}

fn path(page: &PageInfo) -> String {
    Url::parse(&page.url)
        .map(|u| if u.path().is_empty() { "/".to_owned() } else { u.path().to_owned() })
        .unwrap_or_default()
}

fn list(pages: &[&PageInfo], none: &str) -> String {
    if pages.is_empty() {
        return none.to_owned();
    }
    let shown: Vec<String> = pages.iter().take(4).map(|p| path(p)).collect();
    let more = if pages.len() > 4 {
        format!(" and {} more", pages.len() - 4)
    } else {
        String::new()
    };
    format!("{}{more}", shown.join(", "))
}

/// A link on the home page, by what its address or words say.
fn home_links_to(home: &PageInfo, words: &[&str]) -> Option<String> {
    let base = Url::parse(&home.url).ok()?;
    home.links.iter().find_map(|link| {
        let url = Url::parse(&link.url).ok()?;
        if !same_site(&base, &url) {
            return None;
        }
        let hay = format!("{} {}", url.path().to_lowercase(), link.text.to_lowercase());
        words.iter().any(|w| hay.contains(w)).then(|| url.path().to_owned())
    })
}

fn blocks_everything(robots: &str) -> bool {
    let mut star = false;
    for line in robots.lines() {
        let line = line.split('#').next().unwrap_or_default().trim().to_ascii_lowercase();
        if let Some(agent) = line.strip_prefix("user-agent:") {
            star = agent.trim() == "*";
        } else if star && line.replace(' ', "") == "disallow:/" {
            return true;
        }
    }
    false
}

/// The checks over what was read. `pages[0]` is the home page. Pure, so it is tested without a network.
pub fn evaluate(pages: &[PageInfo], files: &Files, home_ms: u128) -> Value {
    let home = &pages[0];
    let read: Vec<&PageInfo> = pages.iter().filter(|p| (200..300).contains(&p.status) && p.html).collect();
    let broken: Vec<&PageInfo> = pages.iter().filter(|p| !(200..300).contains(&p.status) || !p.html).collect();
    let mut checks: Vec<Check> = Vec::new();

    let title_len = home.title.chars().count();
    checks.push(check(
        "title",
        "search",
        "The home page has a title of 15 to 65 characters",
        (15..=65).contains(&title_len),
        format!("{title_len} characters"),
        3,
        "Write a title that names the business and what it does, in about 50 characters.",
    ));
    let desc_len = home.description.chars().count();
    checks.push(check(
        "description",
        "search",
        "The home page has a description of 50 to 170 characters",
        (50..=170).contains(&desc_len),
        format!("{desc_len} characters"),
        2,
        "Add a meta description that says who it is for and what they can do here.",
    ));
    checks.push(check(
        "h1",
        "search",
        "The home page has exactly one main heading",
        home.h1.len() == 1,
        format!("{} main headings", home.h1.len()),
        2,
        "Give the page one h1 that says what the site offers.",
    ));
    checks.push(check(
        "content",
        "search",
        "The home page has at least 150 words",
        home.words >= 150,
        format!("{} words", home.words),
        1,
        "Say what you do, for whom and where, in plain words a visitor and a search engine can read.",
    ));
    checks.push(check(
        "canonical",
        "search",
        "The home page names its canonical address",
        !home.canonical.is_empty(),
        if home.canonical.is_empty() { "none".into() } else { home.canonical.clone() },
        1,
        "Add a canonical link so one address stands for the page.",
    ));
    checks.push(check(
        "og-image",
        "search",
        "The home page has a sharing picture",
        home.og_image,
        if home.og_image { "set" } else { "no og:image" },
        1,
        "Add an og:image so links to the site show a picture.",
    ));
    checks.push(check(
        "schema",
        "search",
        "The home page describes the business in structured data",
        !home.schema.is_empty(),
        if home.schema.is_empty() {
            "no JSON-LD".into()
        } else {
            home.schema.join(", ")
        },
        1,
        "Add JSON-LD (LocalBusiness or Organization) with name, address, phone and hours.",
    ));

    let missing_title: Vec<&PageInfo> = read.iter().copied().filter(|p| p.title.is_empty()).collect();
    let mut dupes: Vec<&PageInfo> = Vec::new();
    for (i, p) in read.iter().enumerate() {
        if !p.title.is_empty() && read[..i].iter().any(|q| q.title == p.title) {
            dupes.push(p);
        }
    }
    let both = missing_title.len() + dupes.len();
    checks.push(check(
        "titles",
        "search",
        "Every page has its own title",
        both == 0,
        if both == 0 {
            format!("{} pages, all different", read.len())
        } else {
            format!("missing or repeated on {}", list(&[missing_title.clone(), dupes.clone()].concat(), ""))
        },
        2,
        "Give each page a title that tells it apart from the others.",
    ));
    let mut dupe_desc: Vec<&PageInfo> = Vec::new();
    for (i, p) in read.iter().enumerate() {
        if p.description.is_empty() || read[..i].iter().any(|q| q.description == p.description) {
            dupe_desc.push(p);
        }
    }
    checks.push(check(
        "descriptions",
        "search",
        "Every page has its own description",
        dupe_desc.is_empty(),
        if dupe_desc.is_empty() {
            "all different".into()
        } else {
            format!("missing or repeated on {}", list(&dupe_desc, ""))
        },
        1,
        "Write a different description for each page.",
    ));
    let images: usize = read.iter().map(|p| p.images).sum();
    let no_alt: usize = read.iter().map(|p| p.images_missing_alt).sum();
    checks.push(check(
        "alt",
        "search",
        "At least 90% of pictures have a text description",
        images == 0 || (images - no_alt) * 100 >= images * 90,
        match (images, read.iter().map(|p| p.images_decorative).sum::<usize>()) {
            (0, _) => "no picture needs one".into(),
            (_, 0) => format!("{} of {images} pictures have alt text", images - no_alt),
            (_, decorative) => format!(
                "{} of {images} pictures have alt text ({decorative} decorative ones not counted)",
                images - no_alt
            ),
        },
        1,
        "Add alt text to every picture that carries meaning.",
    ));
    let hidden: Vec<&PageInfo> = read.iter().copied().filter(|p| p.noindex).collect();
    checks.push(check(
        "indexable",
        "search",
        "No page asks search engines to skip it",
        hidden.is_empty(),
        if hidden.is_empty() {
            "no noindex".into()
        } else {
            format!("noindex on {}", list(&hidden, ""))
        },
        3,
        "Remove the noindex tag from pages you want people to find.",
    ));
    let blocked = files.robots.as_deref().is_some_and(blocks_everything);
    checks.push(check(
        "robots",
        "search",
        "robots.txt exists and lets search engines in",
        files.robots.is_some() && !blocked,
        match (&files.robots, blocked) {
            (None, _) => "no robots.txt",
            (_, true) => "it disallows everything",
            _ => "present",
        },
        1,
        "Add a robots.txt that does not disallow the whole site and names your sitemap.",
    ));
    checks.push(check(
        "sitemap",
        "search",
        "sitemap.xml exists",
        files.sitemap,
        if files.sitemap { "present" } else { "not found" },
        1,
        "Publish a sitemap.xml listing your pages.",
    ));
    checks.push(check(
        "llms",
        "ai",
        "llms.txt exists for AI assistants",
        files.llms,
        if files.llms { "present" } else { "not found" },
        1,
        "Add a short llms.txt that says what the site is and links the key pages.",
    ));

    let no_view: Vec<&PageInfo> = read.iter().copied().filter(|p| !p.viewport).collect();
    checks.push(check(
        "mobile",
        "technical",
        "Every page is set up for phones",
        no_view.is_empty(),
        if no_view.is_empty() {
            "viewport set".into()
        } else {
            format!("no viewport on {}", list(&no_view, ""))
        },
        2,
        "Add <meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">.",
    ));
    checks.push(check(
        "lang",
        "technical",
        "The home page names its language",
        !home.lang.is_empty(),
        if home.lang.is_empty() { "no lang".into() } else { home.lang.clone() },
        1,
        "Set the lang attribute on the html tag.",
    ));
    checks.push(check(
        "working",
        "technical",
        "Every page that was picked opens",
        broken.is_empty(),
        if broken.is_empty() {
            format!("{} of {} opened", pages.len(), pages.len())
        } else {
            format!("not working: {}", list(&broken, ""))
        },
        3,
        "Fix or remove the links that lead to pages that do not open.",
    ));
    checks.push(check(
        "response",
        "technical",
        "The home page answers within 3 seconds",
        home_ms <= 3000,
        format!("{home_ms} ms to the first 300 KB, from our server"),
        1,
        "Make the server answer faster: caching, a nearer host or a lighter page.",
    ));

    let any = |f: fn(&PageInfo) -> bool| read.iter().any(|p| f(p));
    checks.push(check(
        "phone",
        "trust",
        "A phone number can be tapped to call",
        any(|p| p.tel),
        if any(|p| p.tel) { "tel: link found" } else { "no tel: link" },
        2,
        "Make the phone number a tel: link.",
    ));
    checks.push(check(
        "write",
        "trust",
        "A visitor can write to the business",
        any(|p| p.mailto || p.forms > 0),
        if any(|p| p.mailto || p.forms > 0) {
            "email link or form found"
        } else {
            "no email link or form"
        },
        2,
        "Add an email link or a contact form.",
    ));
    checks.push(check(
        "messaging",
        "trust",
        "A chat app link is offered (LINE, WhatsApp, Messenger…)",
        any(|p| p.messaging),
        if any(|p| p.messaging) { "found" } else { "none found" },
        1,
        "Link the chat app your customers already use.",
    ));
    checks.push(check(
        "social",
        "trust",
        "The site links its social pages",
        any(|p| p.social),
        if any(|p| p.social) { "found" } else { "none found" },
        1,
        "Link your Facebook, Instagram or other pages so visitors can see the business is real.",
    ));

    let contact = home_links_to(home, &["contact", "ติดต่อ", "reach-us", "get-in-touch", "location"]);
    checks.push(check(
        "flow-contact",
        "flow",
        "The home page leads to a contact page",
        contact.is_some() || home.tel || home.mailto,
        contact.clone().unwrap_or_else(|| {
            if home.tel || home.mailto {
                "contact details are on the home page".into()
            } else {
                "no link to a contact page".into()
            }
        }),
        3,
        "Link a Contact page from the main menu, or put the contact details on the home page.",
    ));
    let offer = home_links_to(
        home,
        &[
            "service",
            "บริการ",
            "price",
            "pricing",
            "ราคา",
            "product",
            "menu",
            "room",
            "package",
            "shop",
            "course",
        ],
    );
    checks.push(check(
        "flow-offer",
        "flow",
        "The home page leads to what is offered and what it costs",
        offer.is_some(),
        offer.unwrap_or_else(|| "no link to services, products or prices".into()),
        2,
        "Link your services, products or prices from the main menu.",
    ));
    let step = home.actions > 0 || home.forms > 0 || home_links_to(home, &["book", "reserve", "จอง", "order", "buy", "quote"]).is_some();
    checks.push(check(
        "flow-action",
        "flow",
        "The home page offers a next step (book, order, call, ask)",
        step,
        if step { "found" } else { "no button, form or booking link" },
        3,
        "Put one clear button on the home page for the thing you most want visitors to do.",
    ));
    let internal = home
        .links
        .iter()
        .filter(|l| Url::parse(&l.url).is_ok_and(|u| Url::parse(&home.url).is_ok_and(|b| same_site(&b, &u))))
        .count();
    checks.push(check(
        "flow-menu",
        "flow",
        "The home page links to at least 5 other pages of the site",
        internal >= 5,
        format!("{internal} links to the site's own pages"),
        1,
        "Give the home page a menu that reaches the main pages.",
    ));
    let dead_ends: Vec<&PageInfo> = read
        .iter()
        .copied()
        .skip(1)
        .filter(|p| p.actions == 0 && p.forms == 0 && !p.tel && !p.mailto && !p.messaging)
        .collect();
    checks.push(check(
        "flow-dead-ends",
        "flow",
        "Every page checked has a next step",
        dead_ends.is_empty() && read.len() > 1 || read.len() <= 1,
        if dead_ends.is_empty() {
            "each page has a button, form or contact link".into()
        } else {
            format!("no next step on {}", list(&dead_ends, ""))
        },
        2,
        "End each page with a button or contact link so a visitor is never left with nowhere to go.",
    ));

    let total: u32 = checks.iter().map(|c| c.weight).sum();
    let earned: u32 = checks.iter().filter(|c| c.pass).map(|c| c.weight).sum();
    let percent = |of: u32, out_of: u32| (of * 100 + out_of / 2).checked_div(out_of).unwrap_or(100);
    let mut scores: Vec<Value> = Vec::new();
    for (group, name) in [
        ("search", "Search"),
        ("technical", "Technical"),
        ("trust", "Trust"),
        ("flow", "Flow"),
        ("ai", "AI search"),
    ] {
        let (e, t) = checks
            .iter()
            .filter(|c| c.group == group)
            .fold((0, 0), |(e, t), c| (e + if c.pass { c.weight } else { 0 }, t + c.weight));
        scores.push(json!({"id": group, "label": name, "score": percent(e, t)}));
    }
    let score = percent(earned, total);
    let mut issues: Vec<Value> = checks
        .iter()
        .filter(|c| !c.pass)
        .map(|c| json!({"id": c.id, "title": c.label, "severity": if c.weight >= 3 { "high" } else if c.weight == 2 { "medium" } else { "low" }, "evidence": c.detail, "fix": c.fix, "weight": c.weight}))
        .collect();
    issues.sort_by(|a, b| b["weight"].as_u64().cmp(&a["weight"].as_u64()));
    let passed = checks.iter().filter(|c| c.pass).count();
    let host = Url::parse(&home.url).ok().and_then(|u| u.host_str().map(str::to_owned)).unwrap_or_default();
    let top: Vec<String> = issues.iter().take(3).filter_map(|i| i["title"].as_str().map(str::to_owned)).collect();
    let summary = if top.is_empty() {
        format!("{host}: all {} checks pass on the {} pages read.", checks.len(), pages.len())
    } else {
        format!(
            "{host}: {passed} of {} checks pass on the {} pages read. Fix first: {}.",
            checks.len(),
            pages.len(),
            top.join("; ")
        )
    };
    json!({
        "url": home.url,
        "host": host,
        "score": score,
        "summary": summary,
        "scores": scores,
        "checks": checks,
        "issues": issues,
        "pages": pages.iter().map(|p| json!({
            "url": p.url, "status": p.status, "title": p.title, "description": p.description, "h1": p.h1.first(),
            "words": p.words, "images": p.images, "imagesMissingAlt": p.images_missing_alt, "nextSteps": p.actions + p.forms,
        })).collect::<Vec<_>>(),
        "notes": "Judged on the HTML the site sends, by fixed checks (no AI). Pages that build themselves in JavaScript, pictures, real speed and how the site looks are not looked at.",
    })
}

async fn side_file(origin: &Url, name: &str) -> Option<(bool, String)> {
    let at = origin.join(name).ok()?;
    let got = fetch(at.as_str(), FILE_BYTES).await.ok()?;
    (got.status == 200 && !got.html).then_some((true, got.body))
}

/// An address that is a sign-in page.
fn is_sign_in(url: &str) -> bool {
    let Ok(url) = Url::parse(url) else { return false };
    let path = url.path().to_lowercase();
    path.split('/')
        .any(|part| matches!(part, "login" | "log-in" | "signin" | "sign-in" | "auth" | "sso"))
}

fn once_each(pages: &mut Vec<PageInfo>) {
    let mut seen = std::collections::HashSet::new();
    pages.retain(|page| seen.insert(page.url.trim_end_matches('/').to_owned()));
}

/// The pages anyone can read, and the ones only for members.
fn sorted_out(pages: Vec<PageInfo>) -> (Vec<PageInfo>, Vec<PageInfo>) {
    pages.into_iter().partition(|page| !page.members_only)
}

/// Audit the site at `raw`: judges at most 6 pages (opening up to 11, when some are only for members) and 3 files of it, all through the same checked fetch as a project link.
pub async fn audit(raw: &str) -> Result<Value> {
    let start = crate::rules::target(raw)?;
    let began = Instant::now();
    let first = fetch(start.as_str(), PAGE_BYTES).await?;
    let home_ms = began.elapsed().as_millis();
    if !(200..300).contains(&first.status) {
        return Err(bad(&format!("The site answers with {}, so there is nothing to audit", first.status)));
    }
    let home_url = Url::parse(&first.url).map_err(|_| bad("That site's address could not be read"))?;
    let home = parse(&home_url, first.status, first.html, &first.body);
    if !home.html {
        return Err(bad("That address is not a web page"));
    }
    let picks = pick_pages(&home);
    let (site, picked) = (&home_url, picks.as_slice());
    let read = |from: usize, to: usize| {
        join_all(picked[from.min(picked.len())..to.min(picked.len())].iter().map(|url| async move {
            match fetch(url.as_str(), PAGE_BYTES).await {
                // The server itself asks for a sign-in, or sends us to one.
                Ok(got) if matches!(got.status, 401 | 403) || (got.url != url.as_str() && is_sign_in(&got.url)) => PageInfo {
                    url: url.as_str().into(),
                    status: got.status,
                    members_only: true,
                    ..PageInfo::default()
                },
                Ok(got) => {
                    let at = Url::parse(&got.url).unwrap_or_else(|_| url.clone());
                    // A page that left the site is judged as not found: the audit stays on the one site.
                    if same_site(site, &at) {
                        parse(&at, got.status, got.html, &got.body)
                    } else {
                        PageInfo {
                            url: url.as_str().into(),
                            status: 0,
                            ..PageInfo::default()
                        }
                    }
                }
                Err(_) => PageInfo {
                    url: url.as_str().into(),
                    status: 0,
                    ..PageInfo::default()
                },
            }
        }))
    };
    let (mut inner, mut skipped) = sorted_out(read(0, INNER_PAGES).await);
    if !skipped.is_empty() {
        // The next best pages take the places of the ones only members can see.
        let (more, also) = sorted_out(read(INNER_PAGES, INNER_PAGES + skipped.len()).await);
        inner.extend(more);
        skipped.extend(also);
    }
    let (robots, sitemap, llms) = tokio::join!(
        side_file(&home_url, "/robots.txt"),
        side_file(&home_url, "/sitemap.xml"),
        side_file(&home_url, "/llms.txt")
    );
    let files = Files {
        robots: robots.map(|(_, body)| body),
        sitemap: sitemap.is_some_and(|(_, body)| body.to_ascii_lowercase().contains("<urlset") || body.to_ascii_lowercase().contains("<sitemapindex")),
        llms: llms.is_some(),
    };
    let mut pages = vec![home];
    pages.extend(inner);
    // Two links may lead to one page.
    once_each(&mut pages);
    once_each(&mut skipped);
    let mut result = evaluate(&pages, &files, home_ms);
    result["skipped"] = json!(skipped.iter().map(path).collect::<Vec<_>>());
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::html::Link;

    fn page(url: &str, links: &[(&str, &str)]) -> PageInfo {
        PageInfo {
            url: url.into(),
            status: 200,
            html: true,
            links: links
                .iter()
                .map(|(u, t)| Link {
                    url: (*u).into(),
                    text: (*t).into(),
                })
                .collect(),
            ..PageInfo::default()
        }
    }

    #[test]
    fn the_pages_that_matter_are_picked_and_noise_is_left() {
        let home = page(
            "https://shop.test",
            &[
                ("https://shop.test/blog/2020/a-long-story", "Read"),
                ("https://www.shop.test/contact", "Contact us"),
                ("https://shop.test/login", "Log in"),
                ("https://other.test/pricing", "Pricing"),
                ("https://shop.test/th/ราคา", "ราคา"),
                ("https://shop.test/files/menu.pdf", "Menu"),
                ("https://shop.test/contact?x=1", "Contact again"),
                ("https://shop.test/about", "About"),
                ("https://shop.test/book", "Book"),
                ("https://shop.test/services", "Services"),
                ("https://shop.test/faq", "FAQ"),
                ("https://shop.test/news", "News"),
            ],
        );
        let picked: Vec<String> = pick_pages(&home).iter().map(|u| u.path().to_owned()).collect();
        assert_eq!(picked.len(), 8);
        let picked = &picked[..INNER_PAGES];
        assert!(picked.contains(&"/contact".to_owned()) && picked.contains(&"/book".to_owned()) && picked.contains(&"/services".to_owned()));
        assert!(!picked.iter().any(|p| p.contains("login") || p.ends_with(".pdf")));
        assert_eq!(picked.iter().filter(|p| p.as_str() == "/contact").count(), 1);
    }

    #[test]
    fn a_bare_site_scores_low_and_says_what_to_fix() {
        let mut home = page("https://bare.test/", &[]);
        home.title = "Hi".into();
        let result = evaluate(&[home], &Files::default(), 100);
        assert!(result["score"].as_u64().unwrap() < 40);
        let issues = result["issues"].as_array().unwrap();
        assert!(issues.iter().any(|i| i["id"] == "flow-contact" && i["severity"] == "high"));
        assert!(issues.windows(2).all(|w| w[0]["weight"].as_u64() >= w[1]["weight"].as_u64()));
        assert!(result["summary"].as_str().unwrap().contains("bare.test"));
    }

    #[test]
    fn a_good_site_passes_and_a_broken_page_is_named() {
        let mut home = page(
            "https://good.test/",
            &[
                ("https://good.test/contact", "Contact"),
                ("https://good.test/services", "Services"),
                ("https://good.test/a", "A"),
                ("https://good.test/b", "B"),
                ("https://good.test/c", "C"),
            ],
        );
        home.title = "Good Spa in Chiang Mai: massage and wellness".into();
        home.description = "A calm spa in Chiang Mai with massage, steam and herbal treatments, booked online or by phone.".into();
        home.h1 = vec!["Welcome".into()];
        home.words = 400;
        home.canonical = "https://good.test/".into();
        home.og_image = true;
        home.schema = vec!["localbusiness".into()];
        home.viewport = true;
        home.lang = "en".into();
        home.tel = true;
        home.mailto = true;
        home.messaging = true;
        home.social = true;
        home.actions = 2;
        let files = Files {
            robots: Some("User-agent: *\nDisallow: /admin".into()),
            sitemap: true,
            llms: true,
        };
        let ok = evaluate(&[home.clone()], &files, 200);
        assert_eq!(ok["score"], 100, "{}", ok["issues"]);
        let mut gone = page("https://good.test/contact", &[]);
        gone.status = 404;
        let bad = evaluate(&[home, gone], &files, 200);
        let working = bad["checks"].as_array().unwrap().iter().find(|c| c["id"] == "working").unwrap();
        assert_eq!(working["pass"], false);
        assert!(working["detail"].as_str().unwrap().contains("/contact"));
    }

    #[test]
    fn pages_for_members_are_left_out() {
        let mut app = page("https://x.test/app", &[]);
        app.members_only = true;
        let (kept, skipped) = sorted_out(vec![page("https://x.test/about", &[]), app]);
        assert_eq!(
            (path(&kept[0]), path(&skipped[0]), kept.len(), skipped.len()),
            ("/about".into(), "/app".into(), 1, 1)
        );
        let mut twice = vec![page("https://x.test/a", &[]), page("https://x.test/a/", &[]), page("https://x.test/b", &[])];
        once_each(&mut twice);
        assert_eq!(twice.len(), 2);
        assert!(is_sign_in("https://x.test/login?next=%2Fapp") && is_sign_in("https://x.test/en/sign-in"));
        assert!(!is_sign_in("https://x.test/authors") && !is_sign_in("https://x.test/design-in-practice"));
    }

    #[test]
    fn a_robots_file_that_blocks_everything_is_seen() {
        assert!(blocks_everything("User-agent: *\nDisallow: /"));
        assert!(!blocks_everything("User-agent: bad\nDisallow: /\nUser-agent: *\nDisallow:"));
        assert!(!blocks_everything("User-agent: *\nDisallow: /private"));
    }
}
