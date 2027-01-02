//! The Tarafold app's actions: what Tara does as tools and programs do at `/v1/apps/tarafold`. Screens use the same
//! ones. A run spends credit, so it asks first; keeping a dataset spends nothing and only the person can read it.
use serde::Deserialize;
use serde_json::{Value, json};
use tara_db::{Error, Result, StatusCode, parse};
use uuid::Uuid;

use crate::{MAX_SECONDS, MIN_CHARGE, PER_SECOND, Settings, Tarafold};

pub struct Spec {
    /// The tool's name in a chat.
    pub name: &'static str,
    /// Its name in the app's actions.
    pub action: &'static str,
    pub description: String,
    pub input_schema: Value,
    /// The person says yes first.
    pub ask_first: bool,
}

fn spec(name: &'static str, action: &'static str, description: String, properties: Value, required: &[&str], ask_first: bool) -> Spec {
    Spec {
        name,
        action,
        description,
        input_schema: json!({"type": "object", "properties": properties, "required": required, "additionalProperties": false}),
        ask_first,
    }
}

impl Tarafold {
    pub fn specs(&self) -> Vec<Spec> {
        let id = json!({"type": "string", "format": "uuid"});
        let list = json!({"type": "array", "items": {"type": "string", "maxLength": 120}});
        let dollars = |units: i64| format!("${:.3}", units as f64 / 1000.0);
        vec![
            spec(
                "add_dataset",
                "add_dataset",
                "Keep a CSV of the person's numbers (a first line of column names, one row each after) under a short name, to analyse. Only the person can read it.".into(),
                json!({"name": {"type": "string", "maxLength": 60}, "csv": {"type": "string"}}),
                &["name", "csv"],
                false,
            ),
            spec("list_datasets", "datasets", "The person's datasets and their columns.".into(), json!({}), &[], false),
            spec(
                "analyze_dataset",
                "analyze",
                format!(
                    "Find readable equations in a dataset, how far to trust them, and settings to try next. targets are the columns to explain; controls the ones the person can change; prefer and require are goals such as \"min:bacteria\" and \"growth>=0.8\"; suggest asks for that many next experiments; ordered is for data in time order. It runs in the background: answer with the id, then read it with get_analysis. It costs {} a second it runs ({} at least), at most {} for {MAX_SECONDS} seconds, taken from the person's credit; a run that fails on our side is free. The result says association unless the person set the inputs on purpose. Afterwards a chart or a calculator can be made from it as an artifact.",
                    dollars(PER_SECOND),
                    dollars(MIN_CHARGE),
                    dollars(MAX_SECONDS as i64 * PER_SECOND)
                ),
                json!({"dataset": {"type": "string", "maxLength": 60}, "targets": list, "controls": list, "prefer": list, "require": list,
                    "suggest": {"type": "integer", "minimum": 1, "maximum": 10}, "ordered": {"type": "boolean"}}),
                &["dataset", "targets"],
                true,
            ),
            spec("get_analysis", "get", "One analysis: its state (queued, running, done, failed), what it cost and, when done, the report (cut if long).".into(), json!({"analysisId": id}), &["analysisId"], false),
            spec("list_analyses", "analyses", "The person's recent analyses, newest first.".into(), json!({}), &[], false),
        ]
    }

    /// Runs one of `specs`. `once` names the request, so running it again makes nothing twice.
    pub async fn run(&self, account: Uuid, name: &str, arguments: Value, once: &str) -> Result<Value> {
        Ok(match name {
            "add_dataset" => {
                let input: Add = parse(arguments)?;
                self.add_dataset(account, &input.name, &input.csv).await?
            }
            "list_datasets" => json!({"datasets": self.datasets(account).await?, "available": self.available()}),
            "analyze_dataset" => self.analyze(account, parse::<Settings>(arguments)?, once).await?,
            "get_analysis" => {
                let input: One = parse(arguments)?;
                self.get(account, input.analysis_id, false).await?
            }
            "list_analyses" => json!({"analyses": self.list(account).await?}),
            _ => return Err(Error(StatusCode::NOT_FOUND, "There is no such action".into())),
        })
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Add {
    name: String,
    csv: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct One {
    analysis_id: Uuid,
}
