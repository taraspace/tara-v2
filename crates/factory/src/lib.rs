//! Tara Factory: users build Orbit apps from files, lint/compile them with the shared SDK, publish private or
//! shared versions into `core.app*`, install with capability consent, and run actions on a Bun runner.
//! Core-owned; users never touch core tables or Rust code.
#![forbid(unsafe_code)]

mod tools;

use std::{
    path::{Path, PathBuf},
    process::Stdio,
    sync::{Arc, RwLock},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::{PgPool, Row};
use tara_app_kit::{Artifact, ArtifactAction, ArtifactManifest, validate_capabilities};
use tara_db::{Error, Result, StatusCode, bad};
use tokio::{io::AsyncWriteExt, process::Command};
use uuid::Uuid;

pub use tools::Spec;

pub const MAX_FILE_BYTES: usize = 300_000;
pub const MAX_STORAGE_VALUE_BYTES: usize = 200_000;

/// One published app version as the runtime sees it (loaded from `core.app` + `core.app_version`).
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Published {
    pub id: String,
    pub seller_id: Uuid,
    pub visibility: String,
    pub version: i32,
    pub manifest: ArtifactManifest,
    pub actions: Vec<ArtifactAction>,
    pub capabilities: Vec<String>,
}

/// A tool an app exposes to chat / MCP / CLI, derived from its artifact actions.
#[derive(Clone, Debug)]
pub struct ToolInfo {
    pub name: String,
    pub app: String,
    pub action: String,
    pub description: String,
    pub input_schema: Value,
    pub ask_first: bool,
    pub show: Option<String>,
}

#[derive(Clone)]
pub struct Factory {
    db: PgPool,
    apps_dir: Arc<PathBuf>,
    bun: Arc<String>,
    runner: Arc<String>,
    linter: Arc<String>,
    core_url: Arc<String>,
    secret: Arc<String>,
    snapshot: Arc<RwLock<Vec<Published>>>,
}

fn env_or(name: &str, default: &str) -> String {
    std::env::var(name)
        .ok()
        .filter(|value| !value.trim().is_empty())
        .unwrap_or_else(|| default.to_owned())
}

impl Factory {
    pub fn new(db: PgPool, api_key: &str, core_url: impl Into<String>) -> Self {
        let apps_dir = PathBuf::from(env_or("TARA_APPS_DIR", ".data/factory"));
        Self {
            db,
            apps_dir: Arc::new(apps_dir),
            bun: Arc::new(env_or("BUN_BIN", "bun")),
            runner: Arc::new(env_or("TARA_RUNNER", "scripts/tara-run-app.ts")),
            linter: Arc::new(env_or("TARA_LINT", "scripts/tara-lint.ts")),
            core_url: Arc::new(core_url.into()),
            secret: Arc::new(format!("factory:{api_key}")),
            snapshot: Arc::new(RwLock::new(Vec::new())),
        }
    }

    pub fn db(&self) -> &PgPool {
        &self.db
    }

    /// Core-facing alias, like the other built-in apps' `run`.
    pub async fn run(&self, account: Uuid, tool: &str, arguments: Value, once: &str) -> Result<Value> {
        self.run_action(account, tool, arguments, once).await
    }

    pub fn core_url(&self) -> &str {
        &self.core_url
    }

    /// Reloads published apps from the database into the in-memory snapshot read by chat/tools.
    pub async fn refresh(&self) -> Result<()> {
        let rows = sqlx::query(
            "SELECT a.id, a.seller_id, a.visibility, a.current_version, v.manifest, v.actions, v.capabilities
             FROM core.app a JOIN core.app_version v ON v.app_id = a.id AND v.version = a.current_version
             WHERE a.status = 'published' ORDER BY a.updated_at DESC",
        )
        .fetch_all(&self.db)
        .await?;
        let mut next = Vec::with_capacity(rows.len());
        for row in rows {
            let manifest: ArtifactManifest = match serde_json::from_value(row.get("manifest")) {
                Ok(value) => value,
                Err(_) => continue,
            };
            let actions: Vec<ArtifactAction> = match serde_json::from_value(row.get("actions")) {
                Ok(value) => value,
                Err(_) => continue,
            };
            let capabilities: Vec<String> = serde_json::from_value(row.get("capabilities")).unwrap_or_default();
            next.push(Published {
                id: row.get("id"),
                seller_id: row.get("seller_id"),
                visibility: row.get("visibility"),
                version: row.get("current_version"),
                manifest,
                actions,
                capabilities,
            });
        }
        *self.snapshot.write().unwrap_or_else(|poisoned| poisoned.into_inner()) = next;
        Ok(())
    }

    /// Keeps the snapshot fresh every 20 seconds (publish also refreshes at once).
    pub async fn watch(self) {
        loop {
            if let Err(error) = self.refresh().await {
                tracing::debug!(error = %error.1, "factory snapshot refresh skipped");
            }
            tokio::time::sleep(Duration::from_secs(20)).await;
        }
    }

    pub fn published(&self) -> Vec<Published> {
        self.snapshot.read().unwrap_or_else(|poisoned| poisoned.into_inner()).clone()
    }

    pub fn find(&self, id: &str) -> Option<Published> {
        self.snapshot
            .read()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .iter()
            .find(|app| app.id == id)
            .cloned()
    }

    /// The manifest + actions shape `GET /v1/apps/{id}` returns for a registry app.
    pub fn describe(&self, id: &str) -> Option<Value> {
        let app = self.find(id)?;
        let actions: Vec<Value> = app
            .actions
            .iter()
            .map(|action| json!({"name": action.action, "description": action.description, "input_schema": action.input_schema, "ask_first": action.ask_first}))
            .collect();
        Some(json!({
            "app": app.id,
            "name": app.manifest.name,
            "description": app.manifest.description,
            "keywords": app.manifest.keywords,
            "actions": actions,
            "version": app.version,
            "visibility": app.visibility,
        }))
    }

    /// Every action of every published app as a chat tool (`area` is the app id).
    pub fn tool_list(&self) -> Vec<ToolInfo> {
        let mut out = Vec::new();
        for app in self.published() {
            for action in &app.actions {
                out.push(ToolInfo {
                    name: action.name.clone(),
                    app: app.id.clone(),
                    action: action.action.clone(),
                    description: action.description.clone(),
                    input_schema: action.input_schema.clone(),
                    ask_first: action.ask_first,
                    show: action.show.clone(),
                });
            }
        }
        out
    }

    pub fn resolve_tool(&self, tool_name: &str) -> Option<(String, String)> {
        self.tool_list()
            .into_iter()
            .find(|tool| tool.name == tool_name)
            .map(|tool| (tool.app, tool.action))
    }

    pub fn show_for(&self, tool_name: &str, result: &Value) -> Option<Value> {
        let tool = self.tool_list().into_iter().find(|tool| tool.name == tool_name)?;
        let path = tool.show?;
        let id = tara_app_kit::show_id(result, &path)?;
        Some(json!({"app": tool.app, "id": id}))
    }

    fn dir_for(&self, app_id: &str, version: i32) -> PathBuf {
        self.apps_dir.join("apps").join(app_id).join(version.to_string())
    }

    fn temp_dir(&self) -> PathBuf {
        self.apps_dir.join("tmp").join(Uuid::new_v4().to_string())
    }

    fn app_meta(&self, app_id: &str) -> Result<Published> {
        self.find(app_id).ok_or_else(|| Error(StatusCode::NOT_FOUND, "There is no such app".into()))
    }

    async fn owned_project(&self, account: Uuid, project: &str) -> Result<()> {
        let found: Option<Uuid> = sqlx::query_scalar("SELECT account_id FROM core.factory_project WHERE id = $1")
            .bind(project)
            .fetch_optional(&self.db)
            .await?;
        match found {
            Some(owner) if owner == account => Ok(()),
            _ => Err(Error(StatusCode::NOT_FOUND, "There is no such Factory project".into())),
        }
    }

    /// Writes a project's files into a fresh temp folder for lint/compile.
    async fn materialize(&self, project: &str) -> Result<PathBuf> {
        let rows = sqlx::query("SELECT path, content FROM core.factory_file WHERE project_id = $1")
            .bind(project)
            .fetch_all(&self.db)
            .await?;
        let dir = self.temp_dir();
        std::fs::create_dir_all(&dir).map_err(|error| bad(&format!("Could not create a build folder: {error}")))?;
        for row in rows {
            let path: String = row.get("path");
            let content: String = row.get("content");
            let full = dir.join(&path);
            if let Some(parent) = full.parent() {
                std::fs::create_dir_all(parent).map_err(|error| bad(&format!("Could not create {path}: {error}")))?;
            }
            std::fs::write(&full, content).map_err(|error| bad(&format!("Could not write {path}: {error}")))?;
        }
        Ok(dir)
    }

    /// Runs `bun scripts/tara-lint.ts <dir> --json` on a materialized project.
    async fn lint_dir(&self, dir: &Path) -> Result<Value> {
        let output = Command::new(self.bun.as_str())
            .arg("run")
            .arg(self.linter.as_str())
            .arg(dir)
            .arg("--json")
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .output()
            .await
            .map_err(|error| bad(&format!("Could not start Tara lint (is bun installed?): {error}")))?;
        let stdout = String::from_utf8_lossy(&output.stdout);
        let stderr = String::from_utf8_lossy(&output.stderr);
        match serde_json::from_str::<Value>(stdout.trim()) {
            Ok(value) => Ok(value),
            Err(_) => Err(bad(&format!(
                "Tara lint did not return JSON: {}",
                if stderr.trim().is_empty() { stdout.trim() } else { stderr.trim() }
            ))),
        }
    }

    async fn compile_project(&self, account: Uuid, project: &str) -> Result<(Value, Option<(Artifact, PathBuf)>)> {
        self.owned_project(account, project).await?;
        let dir = self.materialize(project).await?;
        let report = self.lint_dir(&dir).await;
        if !report.as_ref().is_ok_and(|value| value["ok"] == true) {
            let _ = std::fs::remove_dir_all(&dir);
            let report = report?;
            return Ok((report, None));
        }
        let report = report?;
        let artifact: Artifact = serde_json::from_value(report["artifact"].clone()).map_err(|error| bad(&format!("Invalid compiled artifact: {error}")))?;
        let problems = artifact.validate();
        if !problems.is_empty() {
            let _ = std::fs::remove_dir_all(&dir);
            return Err(bad(&format!("Artifact failed validation: {}", problems.join("; "))));
        }
        Ok((report, Some((artifact, dir))))
    }

    /// Copies the materialized files into Tara storage (`apps/{id}/{version}/`) and returns the bundle key.
    fn store_bundle(&self, project: &str, version: i32, source_dir: &Path) -> Result<String> {
        let target = self.dir_for(project, version);
        if target.exists() {
            std::fs::remove_dir_all(&target).map_err(|error| bad(&format!("Could not replace bundle: {error}")))?;
        }
        copy_dir(source_dir, &target).map_err(|error| bad(&format!("Could not store bundle: {error}")))?;
        Ok(format!("apps/{project}/{version}"))
    }

    /// Runs one action of a published, installed app on the Bun runner.
    pub async fn run_app(&self, account: Uuid, app_id: &str, action_or_tool: &str, arguments: Value, _once: &str) -> Result<(Value, Option<Value>)> {
        let app = self.app_meta(app_id)?;
        let action = app
            .actions
            .iter()
            .find(|action| action.action == action_or_tool || action.name == action_or_tool)
            .cloned()
            .ok_or_else(|| Error(StatusCode::NOT_FOUND, "There is no such action".into()))?;
        // Consent: the person must have installed the app (the author's own publish auto-installs).
        let installed: Option<(Value, bool)> =
            sqlx::query_as::<_, (Value, bool)>("SELECT capabilities, enabled FROM core.app_install WHERE app_id = $1 AND account_id = $2")
                .bind(app_id)
                .bind(account)
                .fetch_optional(&self.db)
                .await?;
        let Some((granted, enabled)) = installed else {
            return Err(Error(StatusCode::FORBIDDEN, format!("Install {app_id} first to allow its capabilities")));
        };
        if !enabled {
            return Err(Error(StatusCode::FORBIDDEN, format!("{app_id} is turned off for this account")));
        }
        let granted: Vec<String> = serde_json::from_value(granted).unwrap_or_default();
        if app.capabilities.iter().any(|capability| !granted.contains(capability)) {
            return Err(Error(StatusCode::FORBIDDEN, format!("{app_id} needs a new consent for its capabilities")));
        }
        let app_dir = self.dir_for(app_id, app.version);
        if !app_dir.join("app.ts").is_file() {
            return Err(bad("This app version has no bundle stored"));
        }
        let timestamp = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs() as i64;
        let request = json!({
            "appDir": app_dir.to_string_lossy(),
            "appId": app_id,
            "action": action.action,
            "input": arguments,
            "account": account.to_string(),
            "secret": self.secret.as_str(),
            "timestamp": timestamp,
            "coreUrl": self.core_url.as_str(),
        });
        let mut child = Command::new(self.bun.as_str())
            .arg("run")
            .arg(self.runner.as_str())
            .env_clear()
            .env("PATH", std::env::var("PATH").unwrap_or_default())
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|error| bad(&format!("Could not start the app runner: {error}")))?;
        if let Some(mut stdin) = child.stdin.take() {
            stdin
                .write_all(request.to_string().as_bytes())
                .await
                .map_err(|error| bad(&format!("Could not send to the app runner: {error}")))?;
        }
        let output = match tokio::time::timeout(Duration::from_secs(25), child.wait_with_output()).await {
            Ok(Ok(output)) => output,
            Ok(Err(error)) => return Err(bad(&format!("The app runner failed: {error}"))),
            Err(_) => return Err(bad("The app took too long to answer")),
        };
        let stdout = String::from_utf8_lossy(&output.stdout);
        let stderr = String::from_utf8_lossy(&output.stderr);
        let answer: Value = serde_json::from_str(stdout.trim()).map_err(|_| {
            let why = if stderr.trim().is_empty() { stdout.trim() } else { stderr.trim() };
            bad(&format!("The app returned no answer: {why}"))
        })?;
        if let Some(error) = answer.get("error").and_then(Value::as_str) {
            return Err(bad(error));
        }
        let result = answer.get("result").cloned().unwrap_or(Value::Null);
        let show = answer.get("show").cloned().or_else(|| {
            action
                .show
                .as_deref()
                .and_then(|path| tara_app_kit::show_id(&result, path))
                .map(|id| json!({"app": app_id, "id": id}))
        });
        Ok((result, show))
    }

    /// The signed capability endpoint the runner calls back into (storage, identity).
    pub async fn capability(&self, app_id: &str, account: Uuid, timestamp: i64, signature: &str, body: &str) -> Result<Value> {
        let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs() as i64;
        if !tara_app_kit::verify_request(&self.secret, app_id, &account.to_string(), "capability", timestamp, body, signature, now, 300) {
            return Err(Error(StatusCode::UNAUTHORIZED, "Invalid or expired capability signature".into()));
        }
        let request: Value = serde_json::from_str(body).map_err(|_| bad("Capability body must be JSON"))?;
        let capability = request["capability"].as_str().unwrap_or("");
        let method = request["method"].as_str().unwrap_or("");
        let params = &request["params"];
        let app = self.app_meta(app_id)?;
        let installed: Option<(Value, bool)> =
            sqlx::query_as::<_, (Value, bool)>("SELECT capabilities, enabled FROM core.app_install WHERE app_id = $1 AND account_id = $2")
                .bind(app_id)
                .bind(account)
                .fetch_optional(&self.db)
                .await?;
        let Some((granted, enabled)) = installed else {
            return Err(Error(StatusCode::FORBIDDEN, format!("Install {app_id} first")));
        };
        if !enabled {
            return Err(Error(StatusCode::FORBIDDEN, format!("{app_id} is turned off")));
        }
        let granted: Vec<String> = serde_json::from_value(granted).unwrap_or_default();
        if !app.capabilities.iter().any(|item| item == capability) || !granted.iter().any(|item| item == capability) {
            return Err(Error(StatusCode::FORBIDDEN, format!("Capability {capability:?} is not granted to {app_id}")));
        }
        match capability {
            "identity" => Ok(json!({"account": account.to_string(), "app": app_id})),
            "storage" => {
                let collection = params["collection"].as_str().unwrap_or("default");
                if collection.is_empty() || collection.len() > 80 {
                    return Err(bad("collection must be 1 to 80 characters"));
                }
                match method {
                    "put" => {
                        let key = params["key"].as_str().unwrap_or("");
                        if key.is_empty() || key.len() > 160 {
                            return Err(bad("key must be 1 to 160 characters"));
                        }
                        let value = &params["value"];
                        let size = serde_json::to_vec(value).map(|bytes| bytes.len()).unwrap_or(0);
                        if size > MAX_STORAGE_VALUE_BYTES {
                            return Err(bad("stored value is too large"));
                        }
                        sqlx::query(
                            "INSERT INTO core.app_storage (app_id, account_id, collection, key, value, updated_at)
                             VALUES ($1, $2, $3, $4, $5, now())
                             ON CONFLICT (app_id, account_id, collection, key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()",
                        )
                        .bind(app_id)
                        .bind(account)
                        .bind(collection)
                        .bind(key)
                        .bind(value)
                        .execute(&self.db)
                        .await?;
                        Ok(json!({"ok": true}))
                    }
                    "get" => {
                        let key = params["key"].as_str().unwrap_or("");
                        let value: Option<Value> =
                            sqlx::query_scalar("SELECT value FROM core.app_storage WHERE app_id = $1 AND account_id = $2 AND collection = $3 AND key = $4")
                                .bind(app_id)
                                .bind(account)
                                .bind(collection)
                                .bind(key)
                                .fetch_optional(&self.db)
                                .await?;
                        Ok(value.unwrap_or(Value::Null))
                    }
                    "delete" => {
                        let key = params["key"].as_str().unwrap_or("");
                        sqlx::query("DELETE FROM core.app_storage WHERE app_id = $1 AND account_id = $2 AND collection = $3 AND key = $4")
                            .bind(app_id)
                            .bind(account)
                            .bind(collection)
                            .bind(key)
                            .execute(&self.db)
                            .await?;
                        Ok(json!({"ok": true}))
                    }
                    "list" => {
                        let rows =
                            sqlx::query("SELECT key, value FROM core.app_storage WHERE app_id = $1 AND account_id = $2 AND collection = $3 ORDER BY key")
                                .bind(app_id)
                                .bind(account)
                                .bind(collection)
                                .fetch_all(&self.db)
                                .await?;
                        Ok(
                            json!({"items": rows.iter().map(|row| json!({"key": row.get::<String, _>("key"), "value": row.get::<Value, _>("value")})).collect::<Vec<_>>()}),
                        )
                    }
                    _ => Err(bad("That storage method is not available")),
                }
            }
            "gateway" => Err(bad("The gateway capability is not wired into Factory yet")),
            _ => Err(bad("That capability is not available yet")),
        }
    }

    /// The public/own listings (`factory_apps`) and the author's projects.
    pub async fn apps(&self, account: Uuid, query: &str) -> Result<Value> {
        let words: Vec<String> = query.split_whitespace().map(str::to_lowercase).collect();
        let list: Vec<Value> = self
            .published()
            .into_iter()
            .filter(|app| app.visibility == "public" || app.seller_id == account)
            .filter(|app| {
                let text = format!(
                    "{} {} {} {}",
                    app.id,
                    app.manifest.name,
                    app.manifest.description,
                    app.manifest.keywords.join(" ")
                )
                .to_lowercase();
                words.iter().all(|word| text.contains(word.as_str()))
            })
            .map(|app| {
                json!({
                    "app": app.id,
                    "name": app.manifest.name,
                    "description": app.manifest.description,
                    "keywords": app.manifest.keywords,
                    "version": app.version,
                    "visibility": app.visibility,
                    "capabilities": app.capabilities,
                    "actions": app.actions.iter().map(|action| action.name.clone()).collect::<Vec<_>>(),
                    "mine": app.seller_id == account,
                })
            })
            .collect();
        Ok(json!({"apps": list}))
    }

    pub async fn my_projects(&self, account: Uuid) -> Result<Value> {
        let rows =
            sqlx::query("SELECT id, name, description, capabilities, updated_at FROM core.factory_project WHERE account_id = $1 ORDER BY updated_at DESC")
                .bind(account)
                .fetch_all(&self.db)
                .await?;
        Ok(json!({"projects": rows.iter().map(|row| json!({
            "project": row.get::<String, _>("id"),
            "name": row.get::<String, _>("name"),
            "description": row.get::<String, _>("description"),
            "capabilities": row.get::<Value, _>("capabilities"),
        })).collect::<Vec<_>>()}))
    }
}

fn copy_dir(from: &Path, to: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(to)?;
    for entry in std::fs::read_dir(from)? {
        let entry = entry?;
        let path = entry.path();
        let target = to.join(entry.file_name());
        if entry.file_type()?.is_dir() {
            copy_dir(&path, &target)?;
        } else {
            std::fs::copy(&path, &target)?;
        }
    }
    Ok(())
}

/// Validates capabilities for `factory_create`.
pub fn check_capabilities(capabilities: &[String]) -> Result<()> {
    let problems = validate_capabilities(capabilities);
    if !problems.is_empty() {
        return Err(bad(&problems.join("; ")));
    }
    Ok(())
}
