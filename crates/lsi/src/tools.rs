//! LSI's actions: what Tara does as tools and programs do at `/v1/apps/lsi`. Reading needs no yes; publishing does,
//! because a finding is public at once and cannot be taken back from here.
use serde::Deserialize;
use serde_json::{Value, json};
use tara_db::{Error, Result, StatusCode, bad, parse};
use uuid::Uuid;

use crate::{Lsi, NewQuestion, Submission};

pub struct Spec {
    pub name: &'static str,
    /// Its name in the app's actions: `tara lsi <action>`.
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

impl Lsi {
    pub fn specs(&self) -> Vec<Spec> {
        let text = |max: u32| json!({"type": "string", "maxLength": max});
        let list = |max: u32| json!({"type": "array", "items": {"type": "string", "maxLength": 20000}, "maxItems": max});
        let page = json!({"type": "integer", "minimum": 1, "maximum": 50});
        vec![
            spec(
                "lsi_domains",
                "domains",
                "LSI's research fields with how many findings and open questions each holds.",
                json!({}),
                &[],
                false,
            ),
            spec(
                "lsi_topics",
                "topics",
                "The topics of one LSI field.",
                json!({"domain": text(41)}),
                &["domain"],
                false,
            ),
            spec(
                "lsi_search",
                "search",
                "Search published LSI research (1,600+ findings). Every word must match. With no query, the newest.",
                json!({"query": text(300), "domain": text(41), "topic": text(100), "limit": page, "offset": {"type": "integer", "minimum": 0}}),
                &[],
                false,
            ),
            spec(
                "lsi_read",
                "read",
                "One published finding in full, such as LSI-R-000123, with its links.",
                json!({"id": text(12)}),
                &["id"],
                false,
            ),
            spec(
                "lsi_questions",
                "questions",
                "Questions the community wants researched. status open lists the ones still waiting for an answer.",
                json!({"query": text(300), "domain": text(41), "topic": text(100), "status": {"enum": ["open", "answered"]}, "limit": page, "offset": {"type": "integer", "minimum": 0}}),
                &[],
                false,
            ),
            spec(
                "lsi_novelty",
                "novelty",
                "Check an idea against the published research before pursuing it: the findings that overlap it most.",
                json!({"text": text(2000)}),
                &["text"],
                false,
            ),
            spec(
                "lsi_add_question",
                "add-question",
                "Add an open research question to LSI so someone can answer it. Public at once.",
                json!({"text": {"type": "string", "minLength": 10, "maxLength": 1000}, "domain": text(41), "topic": text(100)}),
                &["text", "domain"],
                true,
            ),
            spec(
                "lsi_submit",
                "submit",
                "Publish a finding to LSI: it answers one existing question (answers_question) and is public at once. Call lsi_novelty and lsi_questions first. Light text only: no files.",
                json!({
                    "title": text(300), "domain": text(41), "topic": text(100),
                    "question": text(20000), "hypothesis": text(20000), "method": text(20000),
                    "findings": list(100), "limitations": text(20000), "conclusion": text(20000),
                    "open_questions": list(50), "references": {"type": "array", "items": text(1000), "maxItems": 200},
                    "answers_question": {"type": "string", "description": "A question id like LSI-Q-000001."},
                    "relations": {"type": "array", "maxItems": 100, "items": {"type": "object", "additionalProperties": false, "required": ["type", "id"],
                        "properties": {"type": {"enum": ["supporting", "conflicting", "related"]}, "id": {"type": "string"}}}},
                    "provenance": {"type": "object", "description": "What produced this: tool, version, models, cost_usd, run_id.", "additionalProperties": false,
                        "required": ["tool"], "properties": {"tool": text(60), "version": text(40), "models": {"type": "array", "items": text(100)}, "cost_usd": {"type": "number"}, "run_id": text(100)}},
                }),
                &[
                    "title",
                    "domain",
                    "question",
                    "method",
                    "findings",
                    "limitations",
                    "conclusion",
                    "answers_question",
                ],
                true,
            ),
        ]
    }

    pub async fn run(&self, account: Uuid, name: &str, arguments: Value, once: &str) -> Result<Value> {
        Ok(match name {
            "lsi_domains" => self.domains().await?,
            "lsi_topics" => {
                let input: Topics = parse(arguments)?;
                self.topics(&input.domain).await?
            }
            "lsi_search" => {
                let input: Search = parse(arguments)?;
                self.search(&input.query, input.domain.as_deref(), input.topic.as_deref(), input.limit, input.offset)
                    .await?
            }
            "lsi_read" => {
                let input: Read = parse(arguments)?;
                if !crate::rules::research_id(&input.id) {
                    return Err(bad("An id looks like LSI-R-000123"));
                }
                self.read(&input.id).await?
            }
            "lsi_questions" => {
                let input: Questions = parse(arguments)?;
                self.questions(
                    &input.query,
                    input.domain.as_deref(),
                    input.topic.as_deref(),
                    input.status.as_deref(),
                    input.limit,
                    input.offset,
                )
                .await?
            }
            "lsi_novelty" => {
                let input: Novelty = parse(arguments)?;
                json!({"similar": self.similar(&input.text, 8).await?})
            }
            "lsi_add_question" => self.add_question(account, parse::<NewQuestion>(arguments)?).await?,
            "lsi_submit" => self.submit(account, Submission::parse(arguments)?, once).await?,
            _ => return Err(Error(StatusCode::NOT_FOUND, "There is no such action".into())),
        })
    }
}

const fn page() -> i64 {
    20
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Topics {
    domain: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Search {
    #[serde(default)]
    query: String,
    domain: Option<String>,
    topic: Option<String>,
    #[serde(default = "page")]
    limit: i64,
    #[serde(default)]
    offset: i64,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Read {
    id: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Questions {
    #[serde(default)]
    query: String,
    domain: Option<String>,
    topic: Option<String>,
    status: Option<String>,
    #[serde(default = "page")]
    limit: i64,
    #[serde(default)]
    offset: i64,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Novelty {
    text: String,
}
