//! ARGUS's actions, for Tara as tools and for screens at `/v1/apps/argus`. Pictures come in through
//! `POST /v1/argus/projects/{id}/pictures`, not an action, because they are larger than an action's body.
use serde::Deserialize;
use serde_json::{Value, json};
use tara_db::{Error, Result, StatusCode, parse};
use uuid::Uuid;

use crate::Argus;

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

impl Argus {
    pub fn specs(&self) -> Vec<Spec> {
        let id = json!({"type": "string", "format": "uuid"});
        let alert_at = json!({"type": "integer", "minimum": 0, "maximum": 100, "description": "How sure (0-100) a defect must be to raise an alert"});
        vec![
            spec(
                "argus_projects",
                "projects",
                "The person's ARGUS projects: places they watch with pictures, with how many pictures and pending alerts each has.",
                json!({"archived": {"type": "boolean"}}),
                &[],
                false,
            ),
            spec(
                "argus_project",
                "project",
                "One ARGUS project: its latest pictures, what was seen in each (label, object or defect, confidence) and its alerts.",
                json!({"projectId": id}),
                &["projectId"],
                false,
            ),
            spec(
                "argus_trace",
                "trace",
                "What ARGUS did for a project: each model call and code step with its time, tokens and result (the Observatory).",
                json!({"projectId": id}),
                &["projectId"],
                false,
            ),
            spec(
                "argus_create_project",
                "create",
                "Make an ARGUS project. The person then adds pictures in the ARGUS app; each is read by a model on their credit.",
                json!({"name": {"type": "string"}, "description": {"type": "string", "description": "What is watched and what counts as a defect; the model is told it"}, "alertAt": alert_at}),
                &["name"],
                false,
            ),
            spec(
                "argus_change_project",
                "change",
                "Rename an ARGUS project, change its description or alert level, archive it or bring it back.",
                json!({"projectId": id, "name": {"type": "string"}, "description": {"type": "string"}, "alertAt": alert_at, "archived": {"type": "boolean"}}),
                &["projectId"],
                true,
            ),
            spec(
                "argus_alerts",
                "alerts",
                "ARGUS alerts across the person's projects, or one project's. status: pending, approved or dismissed.",
                json!({"projectId": id, "status": {"type": "string", "enum": ["pending", "approved", "dismissed"]}}),
                &[],
                false,
            ),
            spec(
                "argus_review_alert",
                "review",
                "Approve or dismiss an ARGUS alert, with a note. Only the person decides; ask them.",
                json!({"alertId": id, "status": {"type": "string", "enum": ["approved", "dismissed"]}, "note": {"type": "string"}}),
                &["alertId", "status"],
                true,
            ),
            spec(
                "argus_retry_picture",
                "retry",
                "Read a picture again after its reading failed (for example when credit ran out). It costs credit.",
                json!({"uploadId": id}),
                &["uploadId"],
                false,
            ),
        ]
    }

    /// Runs one of `specs`. `once` names the request, so making a project again with it makes no second one.
    pub async fn run(&self, account: Uuid, name: &str, arguments: Value, once: &str) -> Result<Value> {
        Ok(match name {
            "argus_projects" => {
                let input: Projects = parse(arguments)?;
                self.projects(account, input.archived).await?
            }
            "argus_project" => {
                let input: ProjectId = parse(arguments)?;
                self.project(account, input.project_id).await?
            }
            "argus_trace" => {
                let input: ProjectId = parse(arguments)?;
                self.trace(account, input.project_id).await?
            }
            "argus_create_project" => json!({"projectId": self.create(account, parse(arguments)?, once).await?}),
            "argus_change_project" => self.change(account, parse(arguments)?).await?,
            "argus_alerts" => {
                let input: Alerts = parse(arguments)?;
                self.alerts(account, input.project_id, input.status).await?
            }
            "argus_review_alert" => {
                let input: Review = parse(arguments)?;
                self.review(account, input.alert_id, &input.status, &input.note).await?
            }
            "argus_retry_picture" => {
                let input: Retry = parse(arguments)?;
                self.retry(account, input.upload_id).await?
            }
            _ => return Err(Error(StatusCode::NOT_FOUND, "There is no such action".into())),
        })
    }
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
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Alerts {
    project_id: Option<Uuid>,
    status: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Review {
    alert_id: Uuid,
    status: String,
    #[serde(default)]
    note: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Retry {
    upload_id: Uuid,
}
