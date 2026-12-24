//! The interpreter's actions, for Tara as tools and for screens at `/v1/apps/interpreter`.
use crate::rules;
use serde::Deserialize;
use serde_json::{Value, json};
use tara_db::{Error, Result, StatusCode, bad};
use uuid::Uuid;

use crate::Interpreter;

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

impl Interpreter {
    pub fn specs(&self) -> Vec<Spec> {
        let id = json!({"type": "string", "format": "uuid"});
        let pair = json!({"type": "string", "enum": rules::PAIRS, "description": "th-en Thai/English, th-my Thai/Burmese, en-my English/Burmese, my Burmese only (write down, no translation), en-hi and the other en- pairs English with an Indian language"});
        vec![
            spec(
                "interpreter_projects",
                "projects",
                "The person's interpreting projects (a conversation or talk kept as pieces), newest first.",
                json!({"archived": {"type": "boolean"}}),
                &[],
                false,
            ),
            spec(
                "interpreter_project",
                "project",
                "One interpreting project with every piece: language, exact words, translation and who spoke.",
                json!({"projectId": id}),
                &["projectId"],
                false,
            ),
            spec(
                "interpreter_create_project",
                "create",
                "Make an interpreting project for a language pair. The person then records or types pieces in the Interpreter app; each is heard by a model on their credit.",
                json!({"title": {"type": "string"}, "pair": pair}),
                &["title", "pair"],
                false,
            ),
            spec(
                "interpreter_change_project",
                "change",
                "Rename an interpreting project, archive it or bring it back.",
                json!({"projectId": id, "title": {"type": "string"}, "archived": {"type": "boolean"}}),
                &["projectId"],
                true,
            ),
            spec(
                "interpreter_translate_text",
                "translate_text",
                "Translate text (at most 4,000 characters) and keep it as a piece. Give `pair` to translate straight away (it is kept in a project for that pair), or `projectId` to add it to one of the person's projects. The direction follows the language of the text. Returns the translation. Costs the person credit.",
                json!({"text": {"type": "string"}, "pair": pair, "projectId": id}),
                &["text"],
                false,
            ),
            spec(
                "interpreter_correct_piece",
                "correct_piece",
                "Correct the words or the translation of one piece. The version before is kept once.",
                json!({"pieceId": id, "transcript": {"type": "string"}, "translation": {"type": "string"}}),
                &["pieceId"],
                true,
            ),
            spec(
                "interpreter_remove_piece",
                "remove_piece",
                "Remove one piece from view. Nothing is deleted.",
                json!({"pieceId": id}),
                &["pieceId"],
                true,
            ),
            spec(
                "interpreter_undo_piece",
                "undo_piece",
                "Put back what a piece said before its last correction or removal.",
                json!({"pieceId": id}),
                &["pieceId"],
                true,
            ),
            spec(
                "interpreter_name_project",
                "name_project",
                "Give a project still called Untitled a short name from what is in it. Costs the person a little credit.",
                json!({"projectId": id}),
                &["projectId"],
                false,
            ),
        ]
    }

    /// The project named, or else the one Tara keeps for this pair, made the first time.
    pub async fn project_for(&self, account: Uuid, project: Option<Uuid>, pair: Option<&str>) -> Result<Uuid> {
        match (project, pair) {
            (Some(project), _) => Ok(project),
            (None, Some(pair)) => {
                let pair = rules::pair(pair)?;
                self.create(account, &format!("Translated with Tara ({pair})"), pair, &format!("tara-quick:{pair}"))
                    .await
            }
            (None, None) => Err(bad("Give `pair` or `projectId`")),
        }
    }

    /// Runs one of `specs`. `once` names the request, so sending it again keeps one piece, not two.
    pub async fn run(&self, account: Uuid, name: &str, arguments: Value, once: &str) -> Result<Value> {
        Ok(match name {
            "interpreter_projects" => {
                let input: Projects = parse(arguments)?;
                json!({"projects": self.projects(account, input.archived).await?})
            }
            "interpreter_project" => {
                let input: ProjectId = parse(arguments)?;
                self.project(account, input.project_id).await?
            }
            "interpreter_create_project" => {
                let input: Create = parse(arguments)?;
                json!({"projectId": self.create(account, &input.title, &input.pair, once).await?})
            }
            "interpreter_change_project" => {
                let input: Change = parse(arguments)?;
                self.change(account, input.project_id, input.title.as_deref(), input.archived).await?
            }
            "interpreter_translate_text" => {
                let input: Text = parse(arguments)?;
                let project = self.project_for(account, input.project_id, input.pair.as_deref()).await?;
                self.add_text(account, project, &input.text, once).await?
            }
            "interpreter_correct_piece" => {
                let input: Correct = parse(arguments)?;
                self.correct_piece(account, input.piece_id, input.transcript.as_deref(), input.translation.as_deref())
                    .await?
            }
            "interpreter_remove_piece" => {
                let input: PieceId = parse(arguments)?;
                self.remove_piece(account, input.piece_id).await?
            }
            "interpreter_undo_piece" => {
                let input: PieceId = parse(arguments)?;
                self.undo_piece(account, input.piece_id).await?
            }
            "interpreter_name_project" => {
                let input: ProjectId = parse(arguments)?;
                self.name_project(account, input.project_id).await?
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
struct Projects {
    #[serde(default)]
    archived: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ProjectId {
    project_id: Uuid,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Create {
    title: String,
    pair: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Change {
    project_id: Uuid,
    title: Option<String>,
    archived: Option<bool>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Text {
    project_id: Option<Uuid>,
    pair: Option<String>,
    text: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct PieceId {
    piece_id: Uuid,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Correct {
    piece_id: Uuid,
    transcript: Option<String>,
    translation: Option<String>,
}
