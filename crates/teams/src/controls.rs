//! What a team may use. The owner and admins choose; the core enforces it wherever work starts, for replies, helpers
//! and tools alike. Only features that work in a team today have a control: a new paid one starts off.

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::{PgPool, Row};
use tara_db::{Result, bad};
use uuid::Uuid;

pub const MAX_MODELS: usize = 60;
pub const MAX_FELLOWS_EACH: i64 = 3;
/// Minutes: a quarter of an hour, an hour, a day.
pub const FELLOWS_EVERY: [i64; 3] = [15, 60, 1440];

/// The defaults are what a new team has.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default, deny_unknown_fields)]
pub struct Controls {
    /// The models members may pick. `None`: all of them.
    pub models: Option<Vec<String>>,
    /// Tara may search the web in team sessions. Each search costs the team credit.
    pub web_search: bool,
    /// Fellows work in the team: the shared one and members' own. They spend while nobody watches, so they start off.
    pub fellows: bool,
    /// How many Fellows of their own each member may have. 0 leaves only the shared one.
    pub fellows_each: i64,
    /// A task runs at most once in this many minutes, one of `FELLOWS_EVERY`.
    pub fellows_every: i64,
}

impl Default for Controls {
    fn default() -> Self {
        Self {
            models: None,
            web_search: true,
            fellows: false,
            fellows_each: MAX_FELLOWS_EACH,
            fellows_every: FELLOWS_EVERY[0],
        }
    }
}

impl Controls {
    pub fn allows_model(&self, model: &str) -> bool {
        self.models.as_ref().is_none_or(|list| list.iter().any(|one| one == model))
    }

    pub fn check(&self) -> Result<()> {
        if let Some(models) = &self.models {
            if models.is_empty() {
                return Err(bad("Choose at least one model"));
            }
            if models.len() > MAX_MODELS || models.iter().any(|model| model.is_empty() || model.len() > 100) {
                return Err(bad("That list of models is not valid"));
            }
        }
        if !(0..=MAX_FELLOWS_EACH).contains(&self.fellows_each) {
            return Err(bad("Each member has 0 to 3 Fellows"));
        }
        if !FELLOWS_EVERY.contains(&self.fellows_every) {
            return Err(bad("A Fellow's task runs every 15 minutes, hour or day at the most often"));
        }
        Ok(())
    }

    /// Each control's name and value, as the table holds them.
    pub fn rows(&self) -> [(&'static str, Value); 5] {
        [
            ("models", json!(self.models)),
            ("webSearch", json!(self.web_search)),
            ("fellows", json!(self.fellows)),
            ("fellowsEach", json!(self.fellows_each)),
            ("fellowsEvery", json!(self.fellows_every)),
        ]
    }

    /// What Fellows run on here: their usual model, or the first one the team allows when that is off.
    pub fn fellow_model<'a>(&'a self, usual: &'a str) -> &'a str {
        match &self.models {
            Some(list) if !self.allows_model(usual) => list.first().map_or(usual, String::as_str),
            _ => usual,
        }
    }
}

/// A row that cannot be read counts as off or as nothing allowed, never as everything.
pub async fn load(db: &PgPool, team: Uuid) -> Result<Controls> {
    let mut controls = Controls::default();
    for row in sqlx::query("SELECT control, value FROM core.team_control WHERE team_id = $1")
        .bind(team)
        .fetch_all(db)
        .await?
    {
        let value: Value = row.get("value");
        match row.get::<&str, _>("control") {
            "models" => controls.models = serde_json::from_value(value).unwrap_or_else(|_| Some(Vec::new())),
            "webSearch" => controls.web_search = value == json!(true),
            "fellows" => controls.fellows = value == json!(true),
            "fellowsEach" => controls.fellows_each = value.as_i64().unwrap_or(0).clamp(0, MAX_FELLOWS_EACH),
            "fellowsEvery" => controls.fellows_every = value.as_i64().unwrap_or(FELLOWS_EVERY[2]).max(FELLOWS_EVERY[0]),
            _ => {}
        }
    }
    Ok(controls)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_model_is_allowed_only_from_the_list_when_there_is_one() {
        assert!(Controls::default().allows_model("any"));
        let some = Controls {
            models: Some(vec!["a".into()]),
            ..Controls::default()
        };
        assert!(some.allows_model("a") && !some.allows_model("b"));
        assert_eq!((some.fellow_model("a"), some.fellow_model("b")), ("a", "a"));
        assert_eq!(Controls::default().fellow_model("b"), "b");
        assert!(
            Controls {
                models: Some(vec![]),
                ..Controls::default()
            }
            .check()
            .is_err()
        );
    }
}
