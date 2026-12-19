//! What starts an agent. Checked here before anything is saved; the zone and the moment of a one-off run are
//! checked by Postgres, which knows every IANA zone.
use serde::{Deserialize, Serialize};
use tara_db::{Result, bad};

use crate::cron::Cron;

/// Runs closer together than this would spend credit faster than a person can read the results.
pub const MIN_GAP_SECS: i64 = 15 * 60;
pub const MAX_EVERY_SECS: i64 = 30 * 24 * 3600;
/// A one-off run may be set this far ahead at most.
pub const MAX_ONCE_DAYS: i64 = 366;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Trigger {
    /// Five-field cron on wall-clock time in `zone`.
    Cron { cron: String, zone: String },
    /// Every `seconds`, the first one period after it is turned on.
    Every { seconds: i64 },
    /// Once, at `at` (any form Postgres reads as a `timestamptz`, ISO 8601 with an offset is best).
    Once { at: String },
    /// Whenever the core emits `topic` for the agent's owner.
    Event { topic: String },
}

impl Trigger {
    pub fn kind(&self) -> &'static str {
        match self {
            Self::Cron { .. } => "cron",
            Self::Every { .. } => "every",
            Self::Once { .. } => "once",
            Self::Event { .. } => "event",
        }
    }

    /// What can be checked without the database.
    pub fn check(&self) -> Result<()> {
        match self {
            Self::Cron { cron, zone } => {
                let parsed = Cron::parse(cron).map_err(|error| bad(&error.0))?;
                if parsed.min_gap_minutes() < (MIN_GAP_SECS / 60) as u32 {
                    return Err(bad("An agent runs at most once every 15 minutes"));
                }
                if zone.is_empty() || zone.len() > 64 || !zone.chars().all(|c| c.is_ascii_alphanumeric() || "/_+-".contains(c)) {
                    return Err(bad("Name a time zone such as Asia/Bangkok or UTC"));
                }
            }
            Self::Every { seconds } => {
                if !(MIN_GAP_SECS..=MAX_EVERY_SECS).contains(seconds) {
                    return Err(bad("Every must be from 15 minutes to 30 days"));
                }
            }
            Self::Once { at } => {
                if at.trim().is_empty() || at.len() > 64 {
                    return Err(bad("Say when to run, such as 2026-12-24T09:00:00+07:00"));
                }
            }
            Self::Event { topic } => {
                if !is_topic(topic) {
                    return Err(bad("A topic is 1 to 64 lowercase letters, digits, dots, dashes or underscores"));
                }
            }
        }
        Ok(())
    }
}

/// Topics are names like `spaces.upload`, chosen by the crate that emits them.
pub fn is_topic(topic: &str) -> bool {
    (1..=64).contains(&topic.len()) && topic.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || "._-".contains(c))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cron(cron: &str, zone: &str) -> Trigger {
        Trigger::Cron {
            cron: cron.into(),
            zone: zone.into(),
        }
    }

    #[test]
    fn checks() {
        assert!(cron("0 8 * * *", "Asia/Bangkok").check().is_ok());
        assert!(cron("*/15 * * * *", "UTC").check().is_ok());
        assert!(cron("*/5 * * * *", "UTC").check().is_err(), "too often");
        assert!(cron("0 8 * * *", "").check().is_err());
        assert!(cron("0 8 * * *", "UTC'; DROP").check().is_err());
        assert!(cron("0 8 * * *", "Etc/GMT+7").check().is_ok());
        assert!(Trigger::Every { seconds: 900 }.check().is_ok());
        assert!(Trigger::Every { seconds: 899 }.check().is_err());
        assert!(Trigger::Every { seconds: MAX_EVERY_SECS + 1 }.check().is_err());
        assert!(Trigger::Once { at: " ".into() }.check().is_err());
        assert!(Trigger::Event { topic: "spaces.upload".into() }.check().is_ok());
        assert!(Trigger::Event { topic: "Spaces Upload".into() }.check().is_err());
        assert!(Trigger::Event { topic: String::new() }.check().is_err());
    }

    #[test]
    fn reads_its_json_form() {
        let every: Trigger = serde_json::from_str(r#"{"kind":"every","seconds":3600}"#).unwrap();
        assert_eq!(every, Trigger::Every { seconds: 3600 });
        assert_eq!(every.kind(), "every");
    }
}
