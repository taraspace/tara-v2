//! The Notes app's actions: what Tara does as tools and programs do at `/v1/apps/notes`. Screens use the same ones.
//! Writing a new private note needs no yes; changing one replaces what was there, so it does.
use serde::Deserialize;
use serde_json::{Value, json};
use tara_db::{Error, Result, StatusCode, bad};
use uuid::Uuid;

use crate::{Change, MAX_BODY, MAX_TITLE, Notes};

pub struct Spec {
    /// The tool's name in a chat.
    pub name: &'static str,
    /// Its name in the Notes app's actions: `tara notes <action>`.
    pub action: &'static str,
    pub description: &'static str,
    pub input_schema: Value,
    /// The person says yes first.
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

impl Notes {
    pub fn specs(&self) -> Vec<Spec> {
        let id = json!({"type": "string", "format": "uuid"});
        let title = json!({"type": "string", "maxLength": MAX_TITLE});
        let markdown = json!({"type": "string", "maxLength": MAX_BODY, "description": "Markdown."});
        vec![
            spec(
                "list_notes",
                "list",
                "The person's own notes, newest first, with how each starts. Every word of query must match.",
                json!({"query": {"type": "string", "maxLength": 200}, "archived": {"type": "boolean", "description": "True lists the archived ones instead."}}),
                &[],
                false,
            ),
            spec(
                "read_note",
                "read",
                "One of the person's notes in full.",
                json!({"noteId": id}),
                &["noteId"],
                false,
            ),
            spec(
                "write_note",
                "write",
                "Save a new private note that only the person can read. Only when they asked to have something saved, or for the report of a research job.",
                json!({"title": title, "markdown": markdown}),
                &["title", "markdown"],
                false,
            ),
            spec(
                "update_note",
                "update",
                "Change one of the person's notes, archive it or bring it back. markdown replaces the whole text.",
                json!({"noteId": id, "title": title, "markdown": markdown, "archived": {"type": "boolean"}}),
                &["noteId"],
                true,
            ),
        ]
    }

    /// Runs one of `specs`. `once` names the request, so writing again with it makes no second note.
    pub async fn run(&self, account: Uuid, name: &str, arguments: Value, once: &str) -> Result<Value> {
        Ok(match name {
            "list_notes" => {
                let input: List = parse(arguments)?;
                json!({"notes": self.list(account, &input.query, input.archived).await?})
            }
            "read_note" => {
                let input: Read = parse(arguments)?;
                json!(self.read(account, input.note_id).await?)
            }
            "write_note" => {
                let input: Write = parse(arguments)?;
                json!({"noteId": self.write(account, &input.title, &input.markdown, once).await?})
            }
            "update_note" => {
                let input: Change = parse(arguments)?;
                let id = input.note_id;
                json!({"noteId": id, "archived": self.change(account, input).await?})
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
struct List {
    #[serde(default)]
    query: String,
    #[serde(default)]
    archived: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Read {
    note_id: Uuid,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Write {
    title: String,
    markdown: String,
}
