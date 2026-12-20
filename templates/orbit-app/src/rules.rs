//! The Example app's rules: pure functions, tested without a database or a network.
//! Every app keeps its own `rules.rs`; the core's routes and tools call these, never a copy of them.

pub const MAX_TITLE: usize = 80;
pub const MAX_QUERY: usize = 120;

/// A title for an item: trimmed, one line, no control characters, 1 to 80 characters.
pub fn clean_title(raw: &str) -> Result<String, String> {
    let title = raw.split_whitespace().collect::<Vec<_>>().join(" ");
    if title.is_empty() {
        return Err("Give the item a title.".into());
    }
    if title.chars().count() > MAX_TITLE {
        return Err(format!("Keep the title to {MAX_TITLE} characters."));
    }
    if title.chars().any(char::is_control) {
        return Err("The title has a character that cannot be saved.".into());
    }
    Ok(title)
}

/// A search phrase: trimmed, one line, at most 120 characters. Empty is allowed (lists everything).
pub fn clean_query(raw: &str) -> Result<String, String> {
    let query = raw.split_whitespace().collect::<Vec<_>>().join(" ");
    if query.chars().count() > MAX_QUERY {
        return Err(format!("Keep the search to {MAX_QUERY} characters."));
    }
    if query.chars().any(char::is_control) {
        return Err("The search has a character that cannot be used.".into());
    }
    Ok(query)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn titles_are_trimmed_and_bounded() {
        assert_eq!(clean_title("  hello   world ").unwrap(), "hello world");
        assert!(clean_title("").is_err());
        assert!(clean_title("   ").is_err());
        assert!(clean_title(&"x".repeat(MAX_TITLE + 1)).is_err());
        assert!(clean_title("bad\u{0007}title").is_err());
    }

    #[test]
    fn queries_allow_empty_but_not_giant_or_control_text() {
        assert_eq!(clean_query("  ").unwrap(), "");
        assert_eq!(clean_query(" two   words ").unwrap(), "two words");
        assert!(clean_query(&"x".repeat(MAX_QUERY + 1)).is_err());
        assert!(clean_query("a\u{0000}b").is_err());
    }
}
