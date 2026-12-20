//! Tara Factory's actions: what Tara does as tools and programs do at `/v1/apps/factory`.
use serde::Deserialize;
use serde_json::{Value, json};
use tara_app_kit::Manifest;
use tara_db::{Error, Result, StatusCode, bad};
use uuid::Uuid;

use crate::{Factory, MAX_FILE_BYTES, check_capabilities};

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

impl Factory {
    pub fn specs(&self) -> Vec<Spec> {
        vec![
            spec(
                "factory_create",
                "create",
                "Create or update a private Tara Factory app project. It starts as an empty project; write its app.ts, screen.tsx and data files with factory_write_file, then factory_lint and factory_publish.",
                json!({
                    "id": {"type": "string", "description": "Lowercase kebab-case app id, e.g. astroguru"},
                    "name": {"type": "string", "maxLength": 60},
                    "description": {"type": "string", "maxLength": 240},
                    "keywords": {"type": "array", "items": {"type": "string"}, "maxItems": 20},
                    "group": {"type": "string", "enum": ["everyday", "people", "cloud", "tara", "more"]},
                    "icon": {"type": "string", "description": "PascalCase Lucide icon name such as Sparkles"},
                    "capabilities": {"type": "array", "items": {"type": "string", "enum": ["identity", "storage", "wallet", "gateway", "spaces", "realtime", "core.actions"]}, "description": "What the app may ask the core for. Declare only what it needs."}
                }),
                &["id", "name", "description", "capabilities"],
                false,
            ),
            spec(
                "factory_write_file",
                "write_file",
                "Write one source file of a Factory project. Allowed paths: app.ts, screen.tsx, README.md, or data/*.json. Use this to build the app's manifest/actions/handlers in app.ts and its screen in screen.tsx.",
                json!({
                    "project": {"type": "string"},
                    "path": {"type": "string", "description": "app.ts, screen.tsx, README.md or data/<name>.json"},
                    "content": {"type": "string", "description": "The full file text."}
                }),
                &["project", "path", "content"],
                false,
            ),
            spec(
                "factory_lint",
                "lint",
                "Lint and compile a Factory project with Tara lint: checks the contract, scans for unsafe code and secrets, and returns the compiled artifact summary (native tool names, ask_first, show, hash) or the exact errors to fix.",
                json!({"project": {"type": "string"}}),
                &["project"],
                false,
            ),
            spec(
                "factory_publish",
                "publish",
                "Compile a Factory project and publish a new version. visibility private (only you), unlisted (link only) or public (Explore/search). The author is installed automatically; others install with factory_install. Publishing asks first.",
                json!({
                    "project": {"type": "string"},
                    "visibility": {"type": "string", "enum": ["private", "unlisted", "public"], "description": "Default private."}
                }),
                &["project"],
                true,
            ),
            spec(
                "factory_install",
                "install",
                "Install a published Factory app for the person: records their consent to the app's declared capabilities so they can use its actions and screen. Asks first.",
                json!({"app": {"type": "string"}}),
                &["app"],
                true,
            ),
            spec(
                "factory_apps",
                "apps",
                "List published Factory apps the person can see (public listings and their own), with actions, capabilities and visibility. Optional query narrows by words.",
                json!({"query": {"type": "string", "maxLength": 200}}),
                &[],
                false,
            ),
            spec(
                "factory_my_apps",
                "my_apps",
                "List the person's own Factory projects (private workspaces) with their capabilities.",
                json!({}),
                &[],
                false,
            ),
        ]
    }

    pub async fn run_action(&self, account: Uuid, tool: &str, arguments: Value, _once: &str) -> Result<Value> {
        Ok(match tool {
            "factory_create" => self.action_create(account, parse(arguments)?).await?,
            "factory_write_file" => self.action_write_file(account, parse(arguments)?).await?,
            "factory_lint" => self.action_lint(account, parse(arguments)?).await?,
            "factory_publish" => self.action_publish(account, parse(arguments)?).await?,
            "factory_install" => self.action_install(account, parse(arguments)?).await?,
            "factory_apps" => {
                let input: Apps = parse(arguments)?;
                self.apps(account, &input.query.unwrap_or_default()).await?
            }
            "factory_my_apps" => {
                parse::<Empty>(arguments)?;
                self.my_projects(account).await?
            }
            _ => return Err(Error(StatusCode::NOT_FOUND, "There is no such action".into())),
        })
    }

    async fn action_create(&self, account: Uuid, input: Create) -> Result<Value> {
        let keywords = if input.keywords.is_empty() { vec![input.id.clone()] } else { input.keywords };
        let manifest = Manifest {
            id: input.id.clone(),
            name: input.name.clone(),
            description: input.description.clone(),
            keywords: keywords.clone(),
            group: input.group.unwrap_or_else(|| "more".into()),
            icon: input.icon.unwrap_or_else(|| "Sparkles".into()),
            needs_account: true,
            paid: false,
            keyless: false,
            screen: true,
        };
        let mut problems = manifest.validate();
        problems.extend(check_capabilities(&input.capabilities).err().map(|error| error.1));
        if !problems.is_empty() {
            return Err(bad(&problems.join("; ")));
        }
        let seller: Option<Uuid> = sqlx::query_scalar("SELECT seller_id FROM core.app WHERE id = $1")
            .bind(&input.id)
            .fetch_optional(&self.db)
            .await?;
        if seller.is_some_and(|owner| owner != account) {
            return Err(Error(StatusCode::CONFLICT, "That app id belongs to another seller".into()));
        }
        let done = sqlx::query(
            "INSERT INTO core.factory_project (id, account_id, name, description, keywords, group_name, icon, capabilities)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
             ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, description = EXCLUDED.description, keywords = EXCLUDED.keywords,
                 group_name = EXCLUDED.group_name, icon = EXCLUDED.icon, capabilities = EXCLUDED.capabilities, updated_at = now()
             WHERE core.factory_project.account_id = EXCLUDED.account_id",
        )
        .bind(&input.id)
        .bind(account)
        .bind(&input.name)
        .bind(&input.description)
        .bind(json!(keywords))
        .bind(&manifest.group)
        .bind(&manifest.icon)
        .bind(json!(input.capabilities))
        .execute(&self.db)
        .await?;
        if done.rows_affected() == 0 {
            return Err(Error(StatusCode::CONFLICT, "That project id belongs to another account".into()));
        }
        Ok(json!({"project": input.id, "name": input.name, "capabilities": input.capabilities}))
    }

    async fn action_write_file(&self, account: Uuid, input: WriteFile) -> Result<Value> {
        self.owned_project(account, &input.project).await?;
        let path = input.path.trim();
        let safe = path == "app.ts" || path == "screen.tsx" || path == "README.md" || (path.starts_with("data/") && path.ends_with(".json") && path.len() > 10);
        if !safe
            || path.contains("..")
            || path.contains('\\')
            || path.starts_with('/')
            || path.contains('\0')
            || !path.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.' | '/'))
        {
            return Err(bad("Allowed paths are app.ts, screen.tsx, README.md or data/<name>.json"));
        }
        if input.content.len() > MAX_FILE_BYTES {
            return Err(bad(&format!("A file is at most {MAX_FILE_BYTES} bytes")));
        }
        sqlx::query(
            "INSERT INTO core.factory_file (project_id, path, content, updated_at) VALUES ($1, $2, $3, now())
             ON CONFLICT (project_id, path) DO UPDATE SET content = EXCLUDED.content, updated_at = now()",
        )
        .bind(&input.project)
        .bind(path)
        .bind(&input.content)
        .execute(&self.db)
        .await?;
        sqlx::query("UPDATE core.factory_project SET updated_at = now() WHERE id = $1")
            .bind(&input.project)
            .execute(&self.db)
            .await?;
        Ok(json!({"project": input.project, "path": path, "bytes": input.content.len()}))
    }

    async fn action_lint(&self, account: Uuid, input: Project) -> Result<Value> {
        let (report, compiled) = self.compile_project(account, &input.project).await?;
        if let Some((artifact, dir)) = compiled {
            let _ = std::fs::remove_dir_all(dir);
            return Ok(json!({
                "ok": true,
                "errors": [],
                "warnings": report["warnings"],
                "app": artifact.manifest.id,
                "hash": artifact.hash,
                "capabilities": artifact.capabilities,
                "actions": artifact.actions.iter().map(|action| json!({"name": action.name, "action": action.action, "ask_first": action.ask_first, "show": action.show})).collect::<Vec<_>>(),
            }));
        }
        Ok(json!({"ok": false, "errors": report["errors"], "warnings": report["warnings"]}))
    }

    async fn action_publish(&self, account: Uuid, input: Publish) -> Result<Value> {
        self.owned_project(account, &input.project).await?;
        let visibility = input.visibility.unwrap_or_else(|| "private".into());
        if !["private", "unlisted", "public"].contains(&visibility.as_str()) {
            return Err(bad("visibility must be private, unlisted or public"));
        }
        let seller: Option<Uuid> = sqlx::query_scalar("SELECT seller_id FROM core.app WHERE id = $1")
            .bind(&input.project)
            .fetch_optional(&self.db)
            .await?;
        if seller.is_some_and(|owner| owner != account) {
            return Err(Error(StatusCode::CONFLICT, "That app id belongs to another seller".into()));
        }
        let (report, compiled) = self.compile_project(account, &input.project).await?;
        let Some((artifact, dir)) = compiled else {
            let errors = report["errors"]
                .as_array()
                .map(|items| items.iter().filter_map(Value::as_str).collect::<Vec<_>>().join("; "))
                .unwrap_or_else(|| "lint failed".into());
            return Err(bad(&format!("Fix the lint errors first: {errors}")));
        };
        let version: i32 = sqlx::query_scalar("SELECT COALESCE(MAX(version), 0) + 1 FROM core.app_version WHERE app_id = $1")
            .bind(&input.project)
            .fetch_one(&self.db)
            .await?;
        let bundle_key = self.store_bundle(&input.project, version, &dir);
        let _ = std::fs::remove_dir_all(&dir);
        let bundle_key = bundle_key?;
        let mut tx = self.db.begin().await?;
        sqlx::query(
            "INSERT INTO core.app (id, seller_id, status, visibility, current_version)
             VALUES ($1, $2, 'published', $3, $4)
             ON CONFLICT (id) DO UPDATE SET status = 'published', visibility = EXCLUDED.visibility, current_version = EXCLUDED.current_version, updated_at = now()
             WHERE core.app.seller_id = EXCLUDED.seller_id",
        )
        .bind(&input.project)
        .bind(account)
        .bind(&visibility)
        .bind(version)
        .execute(&mut *tx)
        .await?;
        sqlx::query(
            "INSERT INTO core.app_version (app_id, version, manifest, actions, capabilities, artifact_hash, bundle_key)
             VALUES ($1, $2, $3, $4, $5, $6, $7)",
        )
        .bind(&input.project)
        .bind(version)
        .bind(serde_json::to_value(&artifact.manifest).map_err(|_| bad("manifest could not be saved"))?)
        .bind(serde_json::to_value(&artifact.actions).map_err(|_| bad("actions could not be saved"))?)
        .bind(json!(artifact.capabilities))
        .bind(&artifact.hash)
        .bind(&bundle_key)
        .execute(&mut *tx)
        .await?;
        sqlx::query(
            "INSERT INTO core.app_install (app_id, account_id, capabilities, version, enabled, consented_at, disabled_at)
             VALUES ($1, $2, $3, $4, true, now(), NULL)
             ON CONFLICT (app_id, account_id) DO UPDATE SET capabilities = EXCLUDED.capabilities, version = EXCLUDED.version,
                 enabled = true, consented_at = now(), disabled_at = NULL",
        )
        .bind(&input.project)
        .bind(account)
        .bind(json!(artifact.capabilities))
        .bind(version)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        self.refresh().await?;
        Ok(json!({
            "app": artifact.manifest.id,
            "version": version,
            "hash": artifact.hash,
            "visibility": visibility,
            "installed": true,
            "capabilities": artifact.capabilities,
            "actions": artifact.actions.iter().map(|action| json!({"name": action.name, "action": action.action, "ask_first": action.ask_first, "show": action.show})).collect::<Vec<_>>(),
        }))
    }

    async fn action_install(&self, account: Uuid, input: Install) -> Result<Value> {
        if self.find(&input.app).is_none() {
            let _ = self.refresh().await;
        }
        let app = self
            .find(&input.app)
            .ok_or_else(|| Error(StatusCode::NOT_FOUND, "There is no such app".into()))?;
        if app.visibility == "private" && app.seller_id != account {
            return Err(Error(StatusCode::NOT_FOUND, "There is no such app".into()));
        }
        sqlx::query(
            "INSERT INTO core.app_install (app_id, account_id, capabilities, version, enabled, consented_at, disabled_at)
             VALUES ($1, $2, $3, $4, true, now(), NULL)
             ON CONFLICT (app_id, account_id) DO UPDATE SET capabilities = EXCLUDED.capabilities, version = EXCLUDED.version,
                 enabled = true, consented_at = now(), disabled_at = NULL",
        )
        .bind(&app.id)
        .bind(account)
        .bind(json!(app.capabilities))
        .bind(app.version)
        .execute(&self.db)
        .await?;
        Ok(json!({"installed": app.id, "version": app.version, "capabilities": app.capabilities}))
    }
}

fn parse<T: serde::de::DeserializeOwned>(arguments: Value) -> Result<T> {
    serde_json::from_value(arguments).map_err(|error| bad(&format!("Invalid arguments: {error}")))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Create {
    id: String,
    name: String,
    description: String,
    #[serde(default)]
    keywords: Vec<String>,
    group: Option<String>,
    icon: Option<String>,
    capabilities: Vec<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct WriteFile {
    project: String,
    path: String,
    content: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Project {
    project: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Publish {
    project: String,
    visibility: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Install {
    app: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Apps {
    query: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Empty {}
