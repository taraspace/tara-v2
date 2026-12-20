//! The Brain app's actions: what Tara does as tools and programs do at `/v1/apps/brain`. Both only read.
use serde::Deserialize;
use serde_json::{Value, json};
use tara_db::{Error, Result, StatusCode, bad};
use uuid::Uuid;

use crate::Brain;

pub struct Spec {
    pub name: &'static str,
    pub action: &'static str,
    pub description: &'static str,
    pub input_schema: Value,
    pub ask_first: bool,
}

impl Brain {
    pub fn specs(&self) -> Vec<Spec> {
        let id = json!({"type": "string", "format": "uuid"});
        vec![
            Spec {
                name: "brain_graph",
                action: "graph",
                description: "The person's latest chats and which tools each used (names, times and counts only, never what was said). Use it to see what they have worked on.",
                input_schema: json!({"type": "object", "properties": {}, "additionalProperties": false}),
                ask_first: false,
            },
            Spec {
                name: "brain_session",
                action: "session",
                description: "One of the person's chats as a timeline: its replies and each tool call with time and outcome, without content.",
                input_schema: json!({"type": "object", "properties": {"chatId": id}, "required": ["chatId"], "additionalProperties": false}),
                ask_first: false,
            },
        ]
    }

    pub async fn run(&self, account: Uuid, name: &str, arguments: Value) -> Result<Value> {
        Ok(match name {
            "brain_graph" => json!(self.graph(account).await?),
            "brain_session" => {
                let input: Session = serde_json::from_value(arguments).map_err(|error| bad(&format!("Invalid arguments: {error}")))?;
                json!(self.session(account, input.chat_id).await?)
            }
            _ => return Err(Error(StatusCode::NOT_FOUND, "There is no such action".into())),
        })
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Session {
    chat_id: Uuid,
}
