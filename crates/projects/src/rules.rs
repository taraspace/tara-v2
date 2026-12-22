//! What may be listed. Everything here is pure, so the same rules answer Tara (who helps a person fix a draft), the
//! screen and the tests. A rule that fails says what to change, in words Tara can act on.
use reqwest::Url;
use tara_db::{Result, bad};

pub const TITLE: (usize, usize) = (3, 60);
pub const SUMMARY: (usize, usize) = (30, 200);
pub const MAX_TAGS: usize = 15;
pub const TAG: (usize, usize) = (2, 24);
pub const MAX_URL: usize = 300;

/// What a person is told before they list something. Shown by the screen and read by Tara.
pub const RULES: [&str; 8] = [
    "List something you made or are part of making: an app, a game, a tool, a site, a repository, a write-up.",
    "The link is an https address that anyone can open: no sign-in wall, no private network.",
    "The title is the project's name, 3 to 60 characters, not in capitals and with no link in it.",
    "The summary is one plain sentence of 30 to 200 characters about what it is and does. No hype, no claims it cannot back up.",
    "Give 1 to 15 tags, such as game, audio, rust or open-source.",
    "Nothing that scams, phishes, spreads malware, shows adult content, harms or targets people, or sells what is illegal.",
    "One link is listed once. Someone else's work is not yours to list.",
    "Three reports from different members hide a project.",
];

const SPAM: [&str; 8] = [
    "click here",
    "buy now",
    "guaranteed",
    "get rich",
    "free money",
    "act now",
    "limited time",
    "work from home",
];
const TRACKING: [&str; 6] = ["fbclid", "gclid", "mc_cid", "mc_eid", "igshid", "msclkid"];
const PRIVATE_ENDINGS: [&str; 8] = [".local", ".internal", ".localhost", ".lan", ".home", ".corp", ".test", ".invalid"];

/// A link in its one form: https, a public name, no sign-in in it, no tracking marks, no fragment.
pub fn address(raw: &str) -> Result<Url> {
    let raw = raw.trim();
    if raw.chars().count() > MAX_URL || raw.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err(bad("A link is one address of at most 300 characters, with no spaces"));
    }
    let mut url = Url::parse(raw).map_err(|_| bad("That is not a web address. Start it with https://"))?;
    if url.scheme() != "https" {
        return Err(bad("Only https links can be listed"));
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err(bad("A link must not hold a name or password"));
    }
    if url.port().is_some() {
        return Err(bad("A link must use the usual port, not a number after the name"));
    }
    let host = url.host_str().unwrap_or_default().to_lowercase();
    let last = host.rsplit('.').next().unwrap_or_default();
    // An address in numbers (the url crate writes every form of one as dotted or in brackets) is never a public name.
    if host.is_empty()
        || host.starts_with('[')
        || host.parse::<std::net::Ipv4Addr>().is_ok()
        || !host.contains('.')
        || !last.chars().any(|c| c.is_ascii_alphabetic())
        || host == "localhost"
        || PRIVATE_ENDINGS.iter().any(|ending| host.ends_with(ending))
    {
        return Err(bad("A link must lead to a public website name, not an address on a private network"));
    }
    url.set_fragment(None);
    let kept: Vec<(String, String)> = url
        .query_pairs()
        .filter(|(key, _)| !key.starts_with("utm_") && !TRACKING.contains(&key.as_ref()))
        .map(|(key, value)| (key.into_owned(), value.into_owned()))
        .collect();
    if kept.is_empty() {
        url.set_query(None);
    } else {
        url.query_pairs_mut().clear().extend_pairs(kept);
    }
    Ok(url)
}

/// The link as it is stored: the same address is always the same text.
pub fn stored(url: &Url) -> String {
    let text = url.as_str();
    if url.path() == "/" && url.query().is_none() {
        text.trim_end_matches('/').to_owned()
    } else {
        text.to_owned()
    }
}

fn shouting(text: &str) -> bool {
    let letters: Vec<char> = text.chars().filter(|c| c.is_alphabetic()).collect();
    letters.len() >= 6 && !letters.iter().any(|c| c.is_lowercase())
}

fn has_link(text: &str) -> bool {
    let lower = text.to_lowercase();
    lower.contains("http://") || lower.contains("https://") || lower.contains("www.")
}

/// One tag in its one form, or nothing when nothing of it is left.
pub fn tag(raw: &str) -> String {
    let mapped: String = raw
        .trim()
        .to_lowercase()
        .chars()
        .map(|c| if c.is_whitespace() || c == '_' { '-' } else { c })
        .collect();
    mapped
        .chars()
        .filter(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == '-')
        .collect::<String>()
        .trim_matches('-')
        .to_owned()
}

/// The draft made right, or what to change, all at once so one more try is enough. Returns the tags cleaned.
pub fn check(title: &str, summary: &str, tags: &[String]) -> Result<(String, String, Vec<String>)> {
    let title = title.trim();
    let summary = summary.trim();
    let mut problems: Vec<String> = Vec::new();
    let (title_len, summary_len) = (title.chars().count(), summary.chars().count());
    if !(TITLE.0..=TITLE.1).contains(&title_len) {
        problems.push(format!("the title is {title_len} characters and must be {} to {}", TITLE.0, TITLE.1));
    }
    if !(SUMMARY.0..=SUMMARY.1).contains(&summary_len) {
        problems.push(format!("the summary is {summary_len} characters and must be {} to {}", SUMMARY.0, SUMMARY.1));
    }
    if title.chars().any(char::is_control) || summary.chars().any(char::is_control) {
        problems.push("the title and summary are one line each, with no line breaks or control characters".into());
    }
    if shouting(title) || shouting(summary) {
        problems.push("write the title and summary in normal capitals, not all capitals".into());
    }
    if has_link(title) || has_link(summary) {
        problems.push("leave links out of the title and summary: the link is kept on its own".into());
    }
    if title.eq_ignore_ascii_case(summary) {
        problems.push("the summary must say more than the title does".into());
    }
    if title.matches('!').count() + summary.matches('!').count() > 1 {
        problems.push("use at most one exclamation mark".into());
    }
    let both = format!("{title} {summary}").to_lowercase();
    if let Some(phrase) = SPAM.iter().find(|phrase| both.contains(**phrase)) {
        problems.push(format!("drop the sales phrase \"{phrase}\" and say plainly what the project is"));
    }
    let mut clean: Vec<String> = Vec::new();
    for raw in tags {
        let one = tag(raw);
        if !(TAG.0..=TAG.1).contains(&one.chars().count()) {
            problems.push(format!("the tag \"{}\" must be {} to {} letters, digits or hyphens", raw.trim(), TAG.0, TAG.1));
        } else if !clean.contains(&one) {
            clean.push(one);
        }
    }
    if clean.is_empty() || clean.len() > MAX_TAGS {
        problems.push(format!("give 1 to {MAX_TAGS} different tags"));
    }
    if problems.is_empty() {
        Ok((title.to_owned(), summary.to_owned(), clean))
    } else {
        Err(bad(&format!("This does not fit the rules yet: {}.", problems.join("; "))))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tags(list: &[&str]) -> Vec<String> {
        list.iter().map(|tag| tag.to_string()).collect()
    }

    #[test]
    fn a_link_is_https_public_and_clean() {
        assert_eq!(stored(&address("https://Example.com/").unwrap()), "https://example.com");
        assert_eq!(
            stored(&address("https://example.com/a?b=1&utm_source=x&fbclid=y#top").unwrap()),
            "https://example.com/a?b=1"
        );
        for refused in [
            "http://example.com",
            "ftp://example.com",
            "https://localhost",
            "https://127.0.0.1",
            "https://2130706433",
            "https://[::1]/",
            "https://10.0.0.5/x",
            "https://intranet",
            "https://printer.local",
            "https://a.example.com:8443",
            "https://user:pass@example.com",
            "https://exa mple.com",
            "javascript:alert(1)",
            "example.com",
        ] {
            assert!(address(refused).is_err(), "{refused} should be refused");
        }
    }

    #[test]
    fn a_draft_that_fits_passes_and_tags_are_cleaned() {
        let (title, summary, clean) = check(
            " GGTF ",
            "Two browsers talk to each other with sound alone, using a speaker and a microphone.",
            &tags(&["Audio", "audio", "open source", "Rust_wasm"]),
        )
        .unwrap();
        assert_eq!(title, "GGTF");
        assert!(summary.starts_with("Two browsers"));
        assert_eq!(clean, ["audio", "open-source", "rust-wasm"]);
    }

    #[test]
    fn a_draft_that_does_not_fit_says_everything_to_change() {
        let error = check("BUY MY THING", "Click here for free money!!", &tags(&[])).unwrap_err().1;
        for part in ["summary is", "all capitals", "sales phrase", "exclamation", "1 to 15 different tags"] {
            assert!(error.contains(part), "{error} should mention {part}");
        }
        assert!(check("Site", "See https://example.com for a thing that does stuff for people.", &tags(&["web"])).is_err());
        assert!(check("Site", "Site", &tags(&["web"])).is_err());
        assert!(check("Fine", &"x".repeat(201), &tags(&["web"])).is_err());
        assert!(check("Fine", "A perfectly plain summary of what the project does today.", &tags(&["a"])).is_err());
    }

    #[test]
    fn up_to_fifteen_tags_fit_and_the_tag_length_is_capped() {
        let summary = "A perfectly plain summary of what the project does today.";
        let fifteen: Vec<String> = (1..=MAX_TAGS).map(|number| format!("tag{number}")).collect();
        let (_, _, clean) = check("Fine", summary, &fifteen).unwrap();
        assert_eq!(clean, fifteen);
        let sixteen: Vec<String> = (1..=MAX_TAGS + 1).map(|number| format!("tag{number}")).collect();
        assert!(check("Fine", summary, &sixteen).unwrap_err().1.contains("1 to 15 different tags"));
        assert!(check("Fine", summary, &tags(&["a-tag-that-is-far-too-long-to-be-one"])).is_err());
    }
}
