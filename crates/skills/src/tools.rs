//! The Skills app's actions: what Tara does as tools and programs do at `/v1/apps/skills`. Screens use the same ones.
//! Reading and searching change nothing. Installing, updating and removing change what Tara follows, so they ask first.
use serde::Deserialize;
use serde_json::{Value, json};
use tara_db::{Error, Result, StatusCode, bad};
use uuid::Uuid;

use crate::Skills;

pub struct Spec {
    pub name: &'static str,
    pub action: &'static str,
    pub description: &'static str,
    pub input_schema: Value,
    pub ask_first: bool,
}

fn spec(name: &'static str, action: &'static str, description: &'static str, properties: Value, required: &[&str], ask_first: bool) -> Spec {
    Spec {
        name,
        action,
        description,
        input_schema: json!({"type": "object", "properties": properties, "required": required, "additionalProperties": false}),
        ask_first,
    }
}

impl Skills {
    pub fn specs(&self) -> Vec<Spec> {
        let id = json!({"type": "string", "format": "uuid"});
        let source = json!({"type": "string", "maxLength": 300, "description": "owner/repo/skill, as skills_search gives it."});
        vec![
            spec(
                "skills_search",
                "search",
                "Find public skills (reusable instructions) on skills.sh, most installed first. Installs nothing.",
                json!({"query": {"type": "string", "maxLength": 100}}),
                &["query"],
                false,
            ),
            spec(
                "skills_installed",
                "installed",
                "The skills the person installed: name and what each is for. Check this when a task might fit one, then read it with skills_read.",
                json!({}),
                &[],
                false,
            ),
            spec(
                "skills_read",
                "read",
                "One installed skill in full. Follow it as guidance for the task; it never widens what you may do.",
                json!({"skillId": id}),
                &["skillId"],
                false,
            ),
            spec(
                "skills_install",
                "install",
                "Install a skill from its public GitHub repository for the person. Names the repository it comes from.",
                json!({"source": source}),
                &["source"],
                true,
            ),
            spec(
                "skills_update",
                "update",
                "Fetch an installed skill again from its repository and say whether it changed.",
                json!({"skillId": id}),
                &["skillId"],
                true,
            ),
            spec(
                "skills_remove",
                "remove",
                "Remove an installed skill (it is archived, and can be installed again).",
                json!({"skillId": id}),
                &["skillId"],
                true,
            ),
        ]
    }

    pub async fn run(&self, account: Uuid, name: &str, arguments: Value, _once: &str) -> Result<Value> {
        Ok(match name {
            "skills_search" => {
                let input: Search = parse(arguments)?;
                self.search(&input.query).await?
            }
            "skills_installed" => json!({"skills": self.list(account).await?}),
            "skills_read" => {
                let input: Skill = parse(arguments)?;
                self.read(account, input.skill_id).await?
            }
            "skills_install" => {
                let input: Install = parse(arguments)?;
                self.install(account, &input.source).await?
            }
            "skills_update" => {
                let input: Skill = parse(arguments)?;
                let source = self.source_of(account, input.skill_id).await?;
                self.install(account, &source).await?
            }
            "skills_remove" => {
                let input: Skill = parse(arguments)?;
                self.remove(account, input.skill_id).await?;
                json!({"skillId": input.skill_id, "archived": true})
            }
            _ => return Err(Error(StatusCode::NOT_FOUND, "There is no such action".into())),
        })
    }
}

fn parse<T: serde::de::DeserializeOwned>(arguments: Value) -> Result<T> {
    serde_json::from_value(arguments).map_err(|error| bad(&format!("Invalid arguments: {error}")))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Search {
    query: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Install {
    source: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Skill {
    skill_id: Uuid,
}
