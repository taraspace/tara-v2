//! What may be saved or written to a server. Every value that reaches a shell, a Caddyfile or a compose file is
//! checked here first; scripts carry their files as base64, so nothing is ever spliced into shell text.
use tara_db::{Result, bad};

pub const MAX_PER_SERVER: i64 = 12;
pub const MAX_PROJECTS: i64 = 20;
/// A deploy that has been running this long without finishing is called failed.
pub const STUCK_MINUTES: i64 = 20;
/// Written by the core for every deployment, so a person cannot set them.
pub const RESERVED: [&str; 2] = ["APP_HOST", "APP_URL"];

pub fn title(text: &str) -> Result<String> {
    let text = text.trim();
    if text.is_empty() || text.chars().count() > 60 || text.chars().any(char::is_control) {
        return Err(bad("A name is 1 to 60 characters on one line"));
    }
    Ok(text.to_owned())
}

/// `NAME`: capitals, digits and underscores, at most 50 characters (the vault name adds a prefix).
pub fn env_name(name: &str) -> Result<()> {
    let mut chars = name.chars();
    let first = chars.next().is_some_and(|c| c.is_ascii_uppercase());
    if !first || name.len() > 50 || !name.chars().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == '_') {
        return Err(bad(
            "A variable name is capitals, digits and underscores, starting with a capital, at most 50 characters",
        ));
    }
    if RESERVED.contains(&name) {
        return Err(bad("APP_HOST and APP_URL are set by Tara"));
    }
    Ok(())
}

/// One line, no quote that could end the `.env` value early.
pub fn env_value(value: &str) -> Result<()> {
    if value.is_empty() || value.len() > 4000 || value.contains(['\n', '\r', '\0', '\'']) {
        return Err(bad("A value is one line of text without a single quote (') and at most 4,000 characters"));
    }
    Ok(())
}

/// A domain someone points at their server: letters, digits, dots and hyphens, at least one dot, no wildcard, not an address.
pub fn domain(input: &str) -> Result<String> {
    let host = input.trim().trim_end_matches('.').to_ascii_lowercase();
    let labels: Vec<&str> = host.split('.').collect();
    let good = host.len() <= 253
        && labels.len() >= 2
        && labels
            .iter()
            .all(|l| !l.is_empty() && l.len() <= 63 && !l.starts_with('-') && !l.ends_with('-') && l.chars().all(|c| c.is_ascii_alphanumeric() || c == '-'))
        && !labels.last().is_some_and(|tld| tld.chars().all(|c| c.is_ascii_digit()));
    if !good {
        return Err(bad(
            "Give a domain such as app.example.com (letters, digits, dots and hyphens; no address, no wildcard)",
        ));
    }
    if host.ends_with(".sslip.io") || host.ends_with(".local") || host.ends_with(".internal") || host.ends_with(".localhost") {
        return Err(bad("Use a domain you own"));
    }
    Ok(host)
}

pub fn dashed(ip: &str) -> String {
    ip.replace('.', "-")
}

/// `ghost-ab12cd`: the app and six characters of the id. It names containers, folders and the free address.
pub fn slug(app: &str, id: &uuid::Uuid) -> String {
    format!("{app}-{}", &id.simple().to_string()[..6])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names() {
        assert!(env_name("API_KEY").is_ok());
        assert!(env_name("api").is_err());
        assert!(env_name("1A").is_err());
        assert!(env_name("APP_HOST").is_err());
        assert!(env_name(&"A".repeat(51)).is_err());
    }

    #[test]
    fn values() {
        assert!(env_value("abc 123").is_ok());
        assert!(env_value("it's").is_err());
        assert!(env_value("a\nb").is_err());
        assert!(env_value("").is_err());
    }

    #[test]
    fn domains() {
        assert_eq!(domain(" App.Example.com. ").unwrap(), "app.example.com");
        for bad in ["localhost", "1.2.3.4", "*.example.com", "a b.com", "-a.com", "x.sslip.io", "a..com", "a/b.com"] {
            assert!(domain(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn every_app_is_sound() {
        for app in crate::catalog::APPS {
            assert!(app.compose.contains("@SLUG@-app"), "{}", app.id);
            assert!(app.compose.contains("tara-web"), "{}", app.id);
            for var in app.vars {
                env_name(var.name).unwrap();
                assert!(app.compose.contains(var.name) || app.compose.contains("env_file"), "{} {}", app.id, var.name);
            }
        }
    }
}
