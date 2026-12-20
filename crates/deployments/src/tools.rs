//! Actions of the Deployments app: what Tara does as tools and programs do at `/v1/apps/deployments`.
//! Values of secrets never pass through here; they are set only through the session-only routes.
use serde::Deserialize;
use serde_json::{Value, json};
use tara_db::{Result, bad};
use uuid::Uuid;

use crate::Deployments;

pub struct Spec {
    pub name: &'static str,
    pub action: &'static str,
    pub description: &'static str,
    pub input_schema: Value,
    pub repeatable: bool,
    pub ask_first: bool,
}

fn object(properties: Value, required: &[&str]) -> Value {
    json!({"type": "object", "properties": properties, "required": required, "additionalProperties": false})
}

fn spec(name: &'static str, action: &'static str, description: &'static str, input_schema: Value) -> Spec {
    Spec {
        name,
        action,
        description,
        input_schema,
        repeatable: true,
        ask_first: false,
    }
}

fn parse<T: serde::de::DeserializeOwned>(arguments: Value) -> Result<T> {
    serde_json::from_value(arguments).map_err(|error| bad(&format!("Invalid arguments: {error}")))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Nothing {}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct NewProject {
    name: String,
    server_id: Uuid,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ProjectId {
    project_id: Uuid,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Listing {
    #[serde(default)]
    project_id: Option<Uuid>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Deploy {
    project_id: Uuid,
    app: String,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    domain: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct One {
    deployment_id: Uuid,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Remove {
    deployment_id: Uuid,
    #[serde(default)]
    delete_data: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Logs {
    deployment_id: Uuid,
    #[serde(default)]
    lines: Option<u32>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Domain {
    deployment_id: Uuid,
    #[serde(default)]
    domain: Option<String>,
}

impl Deployments {
    pub fn specs(&self) -> Vec<Spec> {
        let project = json!({"type": "string", "format": "uuid", "description": "From list_deploy_projects."});
        let deployment = json!({"type": "string", "format": "uuid", "description": "From list_deployments."});
        vec![
            spec(
                "deploy_catalog",
                "catalog",
                "The open-source apps that can be deployed in one click onto the person's own server: name, what it is, memory needed, and the secrets it uses.",
                object(json!({}), &[]),
            ),
            spec(
                "list_deploy_projects",
                "projects",
                "The person's deployment projects. A project is a group of apps on one of their servers.",
                object(json!({}), &[]),
            ),
            spec(
                "create_deploy_project",
                "create-project",
                "Make a deployment project on one of the person's running servers (see list_servers). The server must be running.",
                object(
                    json!({"name": {"type": "string", "maxLength": 60}, "serverId": {"type": "string", "format": "uuid"}}),
                    &["name", "serverId"],
                ),
            ),
            Spec {
                ask_first: true,
                ..spec(
                    "archive_deploy_project",
                    "archive-project",
                    "Archive a project that has no apps left.",
                    object(json!({"projectId": project}), &["projectId"]),
                )
            },
            spec(
                "list_deployments",
                "deployments",
                "The apps deployed: status (running, deploying, failed...), their web address, domain, and the names of their secrets (never values).",
                object(json!({"projectId": project}), &[]),
            ),
            Spec {
                ask_first: true,
                repeatable: false,
                ..spec(
                    "deploy_app",
                    "deploy",
                    "Deploy a catalog app onto the project's server in one click. It starts working in the background (watch list_deployments). Gives a free web address with a certificate, or the person's own domain if they pass one that already points at the server. Secrets are made by Tara and kept in the person's vault; this tool never sees or sets a secret value.",
                    object(
                        json!({"projectId": project, "app": {"type": "string", "description": "An app id from deploy_catalog."}, "name": {"type": "string", "maxLength": 60}, "domain": {"type": "string"}}),
                        &["projectId", "app"],
                    ),
                )
            },
            Spec {
                ask_first: true,
                repeatable: false,
                ..spec(
                    "redeploy_app",
                    "redeploy",
                    "Deploy a deployment again: pulls newer images and applies changed secrets and domain.",
                    object(json!({"deploymentId": deployment}), &["deploymentId"]),
                )
            },
            Spec {
                ask_first: true,
                repeatable: false,
                ..spec(
                    "remove_deployment",
                    "remove",
                    "Stop and take away a deployed app. Its data is kept on the server unless deleteData is true, which erases it and its secrets for good.",
                    object(json!({"deploymentId": deployment, "deleteData": {"type": "boolean"}}), &["deploymentId"]),
                )
            },
            spec(
                "deployment_logs",
                "logs",
                "The latest log lines of a deployed app, to see why it fails.",
                object(
                    json!({"deploymentId": deployment, "lines": {"type": "integer", "minimum": 10, "maximum": 500}}),
                    &["deploymentId"],
                ),
            ),
            spec(
                "check_deploy_domain",
                "check-domain",
                "Check whether a domain already points at the app's server, and say which DNS record to add if not. Changes nothing.",
                object(json!({"deploymentId": deployment, "domain": {"type": "string"}}), &["deploymentId", "domain"]),
            ),
            Spec {
                ask_first: true,
                repeatable: false,
                ..spec(
                    "set_deploy_domain",
                    "set-domain",
                    "Connect the person's own domain to an app (it must already point at the server) or remove it by leaving domain out. The app is deployed again to get its certificate.",
                    object(json!({"deploymentId": deployment, "domain": {"type": "string"}}), &["deploymentId"]),
                )
            },
        ]
    }

    pub async fn run(&self, account: Uuid, name: &str, arguments: Value, _once: &str) -> Result<Value> {
        Ok(match name {
            "deploy_catalog" => {
                let _: Nothing = parse(arguments)?;
                self.catalog()
            }
            "list_deploy_projects" => {
                let _: Nothing = parse(arguments)?;
                json!({"projects": self.projects(account).await?})
            }
            "create_deploy_project" => {
                let input: NewProject = parse(arguments)?;
                json!(self.create_project(account, &input.name, input.server_id).await?)
            }
            "archive_deploy_project" => {
                let input: ProjectId = parse(arguments)?;
                self.archive_project(account, input.project_id).await?;
                json!({"archived": true})
            }
            "list_deployments" => {
                let input: Listing = parse(arguments)?;
                json!({"deployments": self.deployments(account, input.project_id).await?})
            }
            "deploy_app" => {
                let input: Deploy = parse(arguments)?;
                self.deploy(account, input.project_id, &input.app, input.name.as_deref(), input.domain.as_deref())
                    .await?
            }
            "redeploy_app" => {
                let input: One = parse(arguments)?;
                self.redeploy(account, input.deployment_id).await?
            }
            "remove_deployment" => {
                let input: Remove = parse(arguments)?;
                self.remove(account, input.deployment_id, input.delete_data).await?
            }
            "deployment_logs" => {
                let input: Logs = parse(arguments)?;
                self.logs(account, input.deployment_id, input.lines.unwrap_or(100)).await?
            }
            "check_deploy_domain" => {
                let input: Domain = parse(arguments)?;
                let domain = input.domain.ok_or_else(|| bad("Give a domain"))?;
                self.check_domain(account, input.deployment_id, &domain).await?
            }
            "set_deploy_domain" => {
                let input: Domain = parse(arguments)?;
                self.set_domain(account, input.deployment_id, input.domain.as_deref()).await?
            }
            other => return Err(bad(&format!("Unknown action {other}"))),
        })
    }
}
