//! What may be sent, and how much. No database here.
use tara_db::{Result, bad};

/// One file: 2 GiB, which one signed PUT can carry (R2 allows 5 GiB).
pub const MAX_BYTES: i64 = 2 << 30;
/// The most that may pass through the core, when the browser cannot reach the bucket itself.
pub const THROUGH_BYTES: i64 = 100 << 20;
/// Files a person starts in a day.
pub const PER_DAY: i64 = 100;
/// Bytes held at once (files not yet expired).
pub const HELD_BYTES: i64 = 10 << 30;
/// A file is kept this long; the bucket should expire `attachments/` after the same time.
pub const KEEP_DAYS: i32 = 30;
/// How long the signed upload link works.
pub const UPLOAD_SECONDS: u64 = 3 * 3600;

pub fn check_size(size: i64) -> Result<()> {
    if !(1..=MAX_BYTES).contains(&size) {
        return Err(bad("A file must be 1 byte to 2 GB"));
    }
    Ok(())
}

/// A name to show and to save under: no folders, no control characters, at most 120 characters.
pub fn clean_name(name: &str) -> Result<String> {
    let last = name.rsplit(['/', '\\']).next().unwrap_or("");
    let cleaned: String = last.chars().filter(|c| !c.is_control()).collect();
    let cleaned: String = cleaned.trim().chars().take(120).collect();
    if cleaned.is_empty() || cleaned.starts_with('.') && cleaned.chars().all(|c| c == '.') {
        return Err(bad("The file needs a name"));
    }
    Ok(cleaned)
}

/// The type the browser reports, kept only if it looks like one.
pub fn clean_type(kind: &str) -> String {
    let ok = kind.len() <= 100 && kind.split_once('/').is_some_and(|(a, b)| !a.is_empty() && !b.is_empty()) && kind.chars().all(|c| c.is_ascii_graphic());
    if ok { kind.to_ascii_lowercase() } else { "application/octet-stream".into() }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sizes() {
        assert!(check_size(0).is_err());
        assert!(check_size(1).is_ok());
        assert!(check_size(MAX_BYTES).is_ok());
        assert!(check_size(MAX_BYTES + 1).is_err());
    }

    #[test]
    fn names_lose_their_folders() {
        assert_eq!(clean_name("C:\\books\\war and peace.pdf").unwrap(), "war and peace.pdf");
        assert_eq!(clean_name("../../etc/passwd").unwrap(), "passwd");
        assert!(clean_name("..").is_err());
        assert!(clean_name("  ").is_err());
        assert_eq!(clean_name(&"a".repeat(300)).unwrap().len(), 120);
    }

    #[test]
    fn types() {
        assert_eq!(clean_type("application/pdf"), "application/pdf");
        assert_eq!(clean_type("nonsense"), "application/octet-stream");
        assert_eq!(clean_type("text/x y"), "application/octet-stream");
    }
}
