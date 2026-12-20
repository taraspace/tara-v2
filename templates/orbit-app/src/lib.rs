//! The Example Orbit app: a small, copyable contract.
//!
//! Keep the manifest (`app.json`), the actions (`specs`) and the rules (`rules.rs`) separate. The screen is
//! `screen.tsx`; `scripts/new-app.ts` copies this folder and renames everything. Replace the in-memory `run`
//! with your crate's real storage and add a refusal test for every route or action you expose.
#![forbid(unsafe_code)]

use std::future::Future;
use std::pin::Pin;

use serde_json::{Value, json};
use tara_app_kit::{ActionSpec, Manifest, OrbitApp, schema, validate_app};
use uuid::Uuid;

pub mod rules;

/// The app's manifest, read from `app.json` beside the crate.
pub fn manifest() -> Manifest {
    serde_json::from_str(include_str!("../app.json")).expect("app.json is a valid Orbit app manifest")
}

/// Every action of the app. `area` in the core is the manifest id (`example`).
pub fn specs() -> Vec<ActionSpec> {
    vec![
        ActionSpec {
            name: "example_list",
            action: "list",
            description: "List the person's saved example items, newest first.",
            input_schema: schema(json!({"query": {"type": "string", "maxLength": 120, "description": "Optional words to filter titles."}}), &[]),
            ask_first: false,
        },
        ActionSpec {
            name: "example_save",
            action: "save",
            description: "Save a new example item for the person with the given title.",
            input_schema: schema(json!({"title": {"type": "string", "maxLength": 80}}), &["title"]),
            ask_first: true,
        },
    ]
}

/// The manifest and actions checked together; `scripts/app-lint.ts` runs the same checks.
pub fn validate() -> Vec<String> {
    validate_app(&manifest(), &specs())
}

#[derive(Clone, Default)]
pub struct ExampleApp;

impl ExampleApp {
    pub fn new() -> Self {
        Self
    }
}

impl OrbitApp for ExampleApp {
    fn manifest(&self) -> Manifest {
        manifest()
    }

    fn specs(&self) -> Vec<ActionSpec> {
        specs()
    }

    fn run<'a>(
        &'a self,
        _account: Uuid,
        tool: &'a str,
        arguments: Value,
        once: &'a str,
    ) -> Pin<Box<dyn Future<Output = Result<Value, String>> + Send + 'a>> {
        Box::pin(async move {
            let input = tara_app_kit::object(&arguments)?;
            match tool {
                // A read: safe to repeat and needs no yes.
                "example_list" => {
                    let query = input.get("query").and_then(Value::as_str).map(rules::clean_query).transpose()?;
                    // TODO: replace with your crate's own query. The template keeps no data.
                    Ok(json!({"items": [], "query": query.unwrap_or_default()}))
                }
                // A change: asks first in chat; `once` is stable across retries, so use it as the idempotency key.
                "example_save" => {
                    let title = rules::clean_title(input.get("title").and_then(Value::as_str).unwrap_or(""))?;
                    // TODO: store the item in your own table, keyed by `(account, once)` so a retry keeps one.
                    Ok(json!({"id": once, "title": title}))
                }
                _ => Err("There is no such action.".into()),
            }
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn manifest_and_actions_validate() {
        assert_eq!(validate(), Vec::<String>::new());
    }

    #[test]
    fn discovery_finds_the_actions_by_task_words() {
        let actions = specs();
        let found = tara_app_kit::discover(&manifest(), &actions, "save an item");
        assert_eq!(found.first().map(|action| action.name), Some("example_save"));
        let found = tara_app_kit::discover(&manifest(), &actions, "list saved");
        assert_eq!(found.first().map(|action| action.name), Some("example_list"));
    }
}
