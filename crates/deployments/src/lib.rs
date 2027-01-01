//! Tara Deployment: a catalog of open-source apps, deployed in one click onto a member's own Server
//! (`tara-cloud`), project by project. A project is a set of deployments on one server.
//!
//! How a deploy works: the core builds one shell script (files carried as base64, never spliced into text) and
//! runs it over SSH with `Servers::exec`. It starts one shared Caddy container (`tara-caddy`, ports 80 and 443,
//! Let's Encrypt certificates by itself), writes the app's `compose.yml` and `.env`, runs `docker compose up -d`
//! and adds a Caddy site for the app's addresses. Secrets live only in the member's vault as
//! `DEP_{8 hex}_{NAME}` (never shown to Tara) and are written to the server's `.env` (mode 600) at deploy.
//! Nothing a server prints is logged here; only the last lines are kept on the deployment, with vault values hidden.
use base64::Engine as _;
use serde::Serialize;
use serde_json::{Value, json};
use sqlx::{PgPool, Row as _, postgres::PgRow};
use tara_cloud::{PortRule, Servers};
use tara_db::{Error, Result, StatusCode, bad};
use tara_secrets::Secrets;
use uuid::Uuid;

pub mod catalog;
pub mod rules;
mod site;
mod tools;
pub use site::Site;

pub use tools::Spec;

const TIME: &str = "YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"";
const LOG_KEEP: usize = 4000;

#[derive(Clone)]
pub struct Deployments {
    db: PgPool,
    servers: Servers,
    secrets: Secrets,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    pub id: Uuid,
    pub name: String,
    pub server_id: Uuid,
    pub created_at: String,
}

struct Row {
    id: Uuid,
    project_id: Uuid,
    server_id: Uuid,
    app: String,
    name: String,
    slug: String,
    domain: Option<String>,
    status: String,
    error: Option<String>,
    log: String,
    created_at: String,
    updated_at: String,
}

const COLUMNS: &str = "d.id, d.project_id, p.server_id, d.app, d.name, d.slug, d.domain, d.status, d.error, d.log,
    to_char(d.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS created,
    to_char(d.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS updated";

fn read(row: &PgRow) -> Row {
    Row {
        id: row.get("id"),
        project_id: row.get("project_id"),
        server_id: row.get("server_id"),
        app: row.get("app"),
        name: row.get("name"),
        slug: row.get("slug"),
        domain: row.get("domain"),
        status: row.get("status"),
        error: row.get("error"),
        log: row.get("log"),
        created_at: row.get("created"),
        updated_at: row.get("updated"),
    }
}

fn not_found(what: &str) -> Error {
    Error(StatusCode::NOT_FOUND, format!("There is no such {what}"))
}

/// The one web server every app and site on a machine shares: started once, certificates by itself.
pub(crate) const CADDY: &str = r#"mkdir -p /opt/tara/caddy/sites
docker network inspect tara-web >/dev/null 2>&1 || docker network create tara-web >/dev/null
[ -f /opt/tara/caddy/Caddyfile ] || printf 'import /etc/caddy/sites/*\n' > /opt/tara/caddy/Caddyfile
if ! docker ps -a --format '{{.Names}}' | grep -qx tara-caddy; then
  if ss -ltnH '( sport = :80 or sport = :443 )' 2>/dev/null | grep -q .; then
    echo "Something else already answers on port 80 or 443 of this server. It was left as it is, and nothing was put online"; exit 1
  fi
  docker run -d --name tara-caddy --restart unless-stopped --network tara-web -p 80:80 -p 443:443 -p 443:443/udp \
    -v /opt/tara/caddy/Caddyfile:/etc/caddy/Caddyfile -v /opt/tara/caddy/sites:/etc/caddy/sites \
    -v tara-caddy-data:/data -v tara-caddy-config:/config caddy:2 >/dev/null
else
  docker start tara-caddy >/dev/null 2>&1 || true
fi"#;

fn b64(text: &str) -> String {
    base64::engine::general_purpose::STANDARD.encode(text)
}

/// 48 random hex characters from the system's own randomness (two version-4 ids).
fn random_secret() -> String {
    format!("{}{}", Uuid::new_v4().simple(), &Uuid::new_v4().simple().to_string()[..16])
}

impl Deployments {
    pub fn new(db: PgPool, servers: Servers, secrets: Secrets) -> Self {
        Self { db, servers, secrets }
    }

    // ---- the catalog ----

    pub fn catalog(&self) -> Value {
        json!({"apps": catalog::APPS.iter().map(|app| json!({
            "id": app.id, "name": app.name, "category": app.category, "description": app.description,
            "site": app.site, "minRamMb": app.min_ram_mb,
            "variables": app.vars.iter().map(|v| json!({"name": v.name, "label": v.label, "kind": v.kind, "optional": v.optional})).collect::<Vec<_>>(),
        })).collect::<Vec<_>>()})
    }

    // ---- projects ----

    pub async fn projects(&self, account: Uuid) -> Result<Vec<Project>> {
        let rows = sqlx::query(&format!(
            "SELECT id, name, server_id, to_char(created_at AT TIME ZONE 'UTC', '{TIME}') AS created
             FROM core.deploy_project WHERE account_id = $1 AND archived_at IS NULL ORDER BY created_at DESC"
        ))
        .bind(account)
        .fetch_all(&self.db)
        .await?;
        Ok(rows
            .iter()
            .map(|r| Project {
                id: r.get("id"),
                name: r.get("name"),
                server_id: r.get("server_id"),
                created_at: r.get("created"),
            })
            .collect())
    }

    pub async fn create_project(&self, account: Uuid, name: &str, server: Uuid) -> Result<Project> {
        let name = rules::title(name)?;
        // The server must be this person's own.
        self.servers.get(account, server).await?;
        let open: i64 = sqlx::query_scalar("SELECT count(*) FROM core.deploy_project WHERE account_id = $1 AND archived_at IS NULL")
            .bind(account)
            .fetch_one(&self.db)
            .await?;
        if open >= rules::MAX_PROJECTS {
            return Err(bad("You have too many projects; archive one first"));
        }
        let id = Uuid::new_v4();
        sqlx::query("INSERT INTO core.deploy_project (id, account_id, server_id, name) VALUES ($1, $2, $3, $4)")
            .bind(id)
            .bind(account)
            .bind(server)
            .bind(&name)
            .execute(&self.db)
            .await?;
        self.projects(account)
            .await?
            .into_iter()
            .find(|p| p.id == id)
            .ok_or_else(|| not_found("project"))
    }

    async fn project(&self, account: Uuid, id: Uuid) -> Result<(Uuid, String)> {
        let row = sqlx::query("SELECT server_id, name FROM core.deploy_project WHERE id = $1 AND account_id = $2 AND archived_at IS NULL")
            .bind(id)
            .bind(account)
            .fetch_optional(&self.db)
            .await?
            .ok_or_else(|| not_found("project"))?;
        Ok((row.get("server_id"), row.get("name")))
    }

    /// Archives a project with nothing deployed in it (remove its apps first).
    pub async fn archive_project(&self, account: Uuid, id: Uuid) -> Result<()> {
        self.project(account, id).await?;
        let live: i64 = sqlx::query_scalar("SELECT count(*) FROM core.deployment WHERE project_id = $1 AND status <> 'removed'")
            .bind(id)
            .fetch_one(&self.db)
            .await?;
        if live > 0 {
            return Err(Error(StatusCode::CONFLICT, "Remove the project's apps first".into()));
        }
        sqlx::query("UPDATE core.deploy_project SET archived_at = now() WHERE id = $1")
            .bind(id)
            .execute(&self.db)
            .await?;
        Ok(())
    }

    // ---- deployments ----

    async fn one(&self, account: Uuid, id: Uuid) -> Result<Row> {
        let row = sqlx::query(&format!(
            "SELECT {COLUMNS} FROM core.deployment d JOIN core.deploy_project p ON p.id = d.project_id WHERE d.id = $1 AND d.account_id = $2"
        ))
        .bind(id)
        .bind(account)
        .fetch_optional(&self.db)
        .await?
        .ok_or_else(|| not_found("deployment"))?;
        Ok(read(&row))
    }

    async fn address(&self, account: Uuid, server: Uuid) -> Result<String> {
        let server = self.servers.get(account, server).await?;
        server
            .public_ip
            .ok_or_else(|| Error(StatusCode::CONFLICT, "The server has no public address yet".into()))
    }

    fn free_host(slug: &str, ip: &str) -> String {
        format!("{slug}.{}.sslip.io", rules::dashed(ip))
    }

    async fn view(&self, account: Uuid, row: &Row) -> Result<Value> {
        let ip = self.address(account, row.server_id).await.ok();
        let free = ip.as_deref().map(|ip| Self::free_host(&row.slug, ip));
        let host = row.domain.clone().or(free.clone());
        let app = catalog::find(&row.app);
        Ok(json!({
            "id": row.id, "projectId": row.project_id, "serverId": row.server_id,
            "app": row.app, "appName": app.map_or(row.app.as_str(), |a| a.name), "name": row.name,
            "status": row.status, "error": row.error, "domain": row.domain,
            "freeAddress": free, "url": host.map(|h| format!("https://{h}")),
            "log": row.log, "createdAt": row.created_at, "updatedAt": row.updated_at,
            "variables": self.env_list(account, row.id).await?,
        }))
    }

    /// A deploy that never reported back is failed after twenty minutes, so a screen is never stuck.
    async fn unstick(&self, account: Uuid) -> Result<()> {
        sqlx::query(
            "UPDATE core.deployment SET status = 'failed', error = 'The deploy did not finish in time', updated_at = now()
             WHERE account_id = $1 AND status IN ('queued', 'deploying', 'removing') AND updated_at < now() - make_interval(mins => $2::int)",
        )
        .bind(account)
        .bind(rules::STUCK_MINUTES as i32)
        .execute(&self.db)
        .await?;
        Ok(())
    }

    pub async fn deployments(&self, account: Uuid, project: Option<Uuid>) -> Result<Vec<Value>> {
        self.unstick(account).await?;
        let rows = sqlx::query(&format!(
            "SELECT {COLUMNS} FROM core.deployment d JOIN core.deploy_project p ON p.id = d.project_id
             WHERE d.account_id = $1 AND d.status <> 'removed' AND ($2::uuid IS NULL OR d.project_id = $2)
             ORDER BY d.created_at DESC"
        ))
        .bind(account)
        .bind(project)
        .fetch_all(&self.db)
        .await?;
        let mut out = Vec::new();
        for row in &rows {
            out.push(self.view(account, &read(row)).await?);
        }
        Ok(out)
    }

    pub async fn deployment(&self, account: Uuid, id: Uuid) -> Result<Value> {
        self.unstick(account).await?;
        let row = self.one(account, id).await?;
        self.view(account, &row).await
    }

    /// Makes the deployment and starts it. When an app needs values only the person can give (`ask` variables)
    /// it waits (`waiting`) until they are set at `PUT /v1/deployments/{id}/env`, then `redeploy` runs it.
    pub async fn deploy(&self, account: Uuid, project: Uuid, app: &str, name: Option<&str>, domain: Option<&str>) -> Result<Value> {
        let (server_id, _) = self.project(account, project).await?;
        let app = catalog::find(app).ok_or_else(|| bad("That app is not in the catalog"))?;
        let name = match name {
            Some(n) => rules::title(n)?,
            None => app.name.to_owned(),
        };
        let domain = domain.map(rules::domain).transpose()?;
        let server = self.servers.get(account, server_id).await?;
        if server.status != "active" || server.public_ip.is_none() {
            return Err(Error(StatusCode::CONFLICT, format!("The server is {}, not running", server.status)));
        }
        if let Some(plan) = tara_cloud::CATALOG.plans.iter().find(|p| p.id == server.plan)
            && plan.ram_gb * 1024 < i64::from(app.min_ram_mb)
        {
            return Err(bad(&format!(
                "{} needs about {} MB of memory and this server has less",
                app.name, app.min_ram_mb
            )));
        }
        let count: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM core.deployment d JOIN core.deploy_project p ON p.id = d.project_id WHERE p.server_id = $1 AND d.status <> 'removed'",
        )
        .bind(server_id)
        .fetch_one(&self.db)
        .await?;
        if count >= rules::MAX_PER_SERVER {
            return Err(bad("That server already holds as many apps as it should; remove one first"));
        }
        let id = Uuid::new_v4();
        let slug = rules::slug(app.id, &id);
        sqlx::query("INSERT INTO core.deployment (id, account_id, project_id, app, name, slug, domain, status) VALUES ($1, $2, $3, $4, $5, $6, $7, 'waiting')")
            .bind(id)
            .bind(account)
            .bind(project)
            .bind(app.id)
            .bind(&name)
            .bind(&slug)
            .bind(&domain)
            .execute(&self.db)
            .await
            .map_err(|e| match e {
                sqlx::Error::Database(ref d) if d.is_unique_violation() => Error(StatusCode::CONFLICT, "That domain is already used by another app".into()),
                other => other.into(),
            })?;
        self.ensure_generated(account, id, app).await?;
        let missing = self.missing(account, id, app).await?;
        if missing.is_empty() {
            self.start(account, id).await?;
        }
        let mut view = self.deployment(account, id).await?;
        view["missing"] = json!(missing);
        Ok(view)
    }

    pub async fn redeploy(&self, account: Uuid, id: Uuid) -> Result<Value> {
        let row = self.one(account, id).await?;
        let app = catalog::find(&row.app).ok_or_else(|| bad("That app is no longer in the catalog"))?;
        self.ensure_generated(account, id, app).await?;
        let missing = self.missing(account, id, app).await?;
        if !missing.is_empty() {
            return Err(bad(&format!("Set these first: {}", missing.join(", "))));
        }
        self.start(account, id).await?;
        self.deployment(account, id).await
    }

    /// Takes the deployment for a deploy (once: a second call while it runs is refused) and runs it in the background.
    async fn start(&self, account: Uuid, id: Uuid) -> Result<()> {
        let taken = sqlx::query(
            "UPDATE core.deployment SET status = 'deploying', error = NULL, updated_at = now()
             WHERE id = $1 AND account_id = $2 AND status IN ('waiting', 'queued', 'running', 'failed') RETURNING id",
        )
        .bind(id)
        .bind(account)
        .fetch_optional(&self.db)
        .await?;
        if taken.is_none() {
            return Err(Error(StatusCode::CONFLICT, "It is busy; try again when it finishes".into()));
        }
        let this = self.clone();
        tokio::spawn(async move {
            let outcome = this.run_deploy(account, id).await;
            let (status, error, log) = match outcome {
                Ok(log) => ("running", None, log),
                Err((why, log)) => ("failed", Some(why), log),
            };
            let log = this.hide(account, &log).await;
            if let Err(e) =
                sqlx::query("UPDATE core.deployment SET status = $2, error = $3, log = $4, updated_at = now() WHERE id = $1 AND status = 'deploying'")
                    .bind(id)
                    .bind(status)
                    .bind(error)
                    .bind(log)
                    .execute(&this.db)
                    .await
            {
                tracing::warn!("could not save a deployment's outcome: {e}");
            }
        });
        Ok(())
    }

    async fn hide(&self, account: Uuid, text: &str) -> String {
        let cut: String = text.chars().rev().take(LOG_KEEP).collect::<Vec<_>>().into_iter().rev().collect();
        match self.secrets.redact(account, Value::String(cut.clone())).await {
            Ok(Value::String(clean)) => clean,
            _ => "(output hidden)".into(),
        }
    }

    // ---- secrets ----

    fn prefix(id: Uuid) -> String {
        format!("DEP_{}_", id.simple().to_string()[..8].to_uppercase())
    }

    async fn held(&self, account: Uuid, id: Uuid) -> Result<Vec<(String, String)>> {
        let prefix = Self::prefix(id);
        Ok(self
            .secrets
            .list(account, false)
            .await?
            .into_iter()
            .filter_map(|s| s.name.strip_prefix(&prefix).map(|n| (n.to_owned(), s.updated_at)))
            .collect())
    }

    pub async fn env_list(&self, account: Uuid, id: Uuid) -> Result<Vec<Value>> {
        Ok(self
            .held(account, id)
            .await?
            .into_iter()
            .map(|(name, at)| json!({"name": name, "updatedAt": at}))
            .collect())
    }

    /// Sets one value (sealed in the vault, hidden from Tara). Takes effect at the next deploy.
    pub async fn env_set(&self, account: Uuid, id: Uuid, name: &str, value: &str) -> Result<()> {
        let row = self.one(account, id).await?;
        rules::env_name(name)?;
        rules::env_value(value)?;
        let note = format!("Setting of the deployment \"{}\"", row.name.chars().take(60).collect::<String>());
        self.secrets
            .set(account, &format!("{}{name}", Self::prefix(id)), "other", value, &note, false)
            .await?;
        Ok(())
    }

    pub async fn env_remove(&self, account: Uuid, id: Uuid, name: &str) -> Result<()> {
        self.one(account, id).await?;
        let held = format!("{}{name}", Self::prefix(id));
        let found = self.secrets.list(account, false).await?.into_iter().find(|s| s.name == held);
        let Some(found) = found else { return Err(not_found("variable")) };
        self.secrets.change(account, found.id, None, None, Some(true), tara_secrets::By::Person).await?;
        Ok(())
    }

    /// Makes the random secrets an app asks for, once.
    async fn ensure_generated(&self, account: Uuid, id: Uuid, app: &catalog::App) -> Result<()> {
        let have = self.held(account, id).await?;
        for var in app.vars.iter().filter(|v| v.kind == "generate") {
            if !have.iter().any(|(n, _)| n == var.name) {
                let note = format!("Made by Tara for {}", app.name);
                self.secrets
                    .set(account, &format!("{}{}", Self::prefix(id), var.name), "other", &random_secret(), &note, false)
                    .await?;
            }
        }
        Ok(())
    }

    async fn missing(&self, account: Uuid, id: Uuid, app: &catalog::App) -> Result<Vec<String>> {
        let have = self.held(account, id).await?;
        Ok(app
            .vars
            .iter()
            .filter(|v| !v.optional && !have.iter().any(|(n, _)| n == v.name))
            .map(|v| v.name.to_owned())
            .collect())
    }

    async fn env_file(&self, account: Uuid, id: Uuid, host: &str) -> Result<String> {
        let mut body = format!("APP_HOST='{host}'\nAPP_URL='https://{host}'\n");
        let prefix = Self::prefix(id);
        for (name, _) in self.held(account, id).await? {
            if let Some(value) = self.secrets.named(account, &format!("{prefix}{name}")).await?
                && rules::env_value(&value).is_ok()
            {
                body.push_str(&format!("{name}='{value}'\n"));
            }
        }
        Ok(body)
    }

    // ---- the server side ----

    /// Ports 80 and 443 must be open for certificates and visitors; other rules are kept as they are.
    async fn open_web_ports(&self, account: Uuid, server: Uuid) -> Result<()> {
        // Theirs from elsewhere: its firewall is not ours to change.
        if self.servers.get(account, server).await?.own {
            return Ok(());
        }
        let rules_now = self.servers.firewall(account, server).await?;
        let covers = |port: u64| {
            rules_now
                .iter()
                .any(|r| r["protocol"] == "tcp" && r["fromPort"].as_u64().unwrap_or(0) <= port && r["toPort"].as_u64().unwrap_or(0) >= port)
        };
        if covers(80) && covers(443) {
            return Ok(());
        }
        let mut next: Vec<PortRule> = rules_now
            .iter()
            .filter_map(|r| {
                Some(PortRule {
                    protocol: r["protocol"].as_str()?.to_owned(),
                    from_port: u16::try_from(r["fromPort"].as_u64()?).ok()?,
                    to_port: u16::try_from(r["toPort"].as_u64()?).ok()?,
                    sources: r["sources"]
                        .as_array()
                        .map(|a| a.iter().filter_map(|s| s.as_str().map(str::to_owned)).collect())
                        .unwrap_or_default(),
                })
            })
            .collect();
        for port in [80u16, 443] {
            if !covers(u64::from(port)) {
                next.push(PortRule {
                    protocol: "tcp".into(),
                    from_port: port,
                    to_port: port,
                    sources: vec![],
                });
            }
        }
        self.servers.set_firewall(account, server, &next).await
    }

    async fn run_on(&self, account: Uuid, server: Uuid, script: &str, seconds: u64) -> std::result::Result<String, (String, String)> {
        let command = format!("echo {} | base64 -d | sudo bash 2>&1", b64(script));
        let result = self
            .servers
            .exec(account, server, &command, seconds)
            .await
            .map_err(|e| (e.1.clone(), String::new()))?;
        let out = format!("{}{}", result["stdout"].as_str().unwrap_or(""), result["stderr"].as_str().unwrap_or(""));
        if result["exitCode"].as_i64() == Some(0) {
            Ok(out)
        } else {
            let last = out
                .lines()
                .rev()
                .find(|l| !l.trim().is_empty())
                .unwrap_or("The command failed")
                .chars()
                .take(300)
                .collect::<String>();
            Err((format!("It failed: {last}"), out))
        }
    }

    async fn run_deploy(&self, account: Uuid, id: Uuid) -> std::result::Result<String, (String, String)> {
        let fail = |e: Error| (e.1, String::new());
        let row = self.one(account, id).await.map_err(fail)?;
        let app = catalog::find(&row.app).ok_or_else(|| ("That app is no longer in the catalog".to_owned(), String::new()))?;
        let ip = self.address(account, row.server_id).await.map_err(fail)?;
        self.open_web_ports(account, row.server_id).await.map_err(fail)?;
        let free = Self::free_host(&row.slug, &ip);
        let primary = row.domain.clone().unwrap_or_else(|| free.clone());
        let hosts = match &row.domain {
            Some(d) => format!("{d}, {free}"),
            None => free.clone(),
        };
        let compose = app.compose.replace("@SLUG@", &row.slug).replace("@PORT@", &app.port.to_string());
        let env = self.env_file(account, id, &primary).await.map_err(fail)?;
        let site = format!("{hosts} {{\n\tencode zstd gzip\n\treverse_proxy {}-app:{}\n}}\n", row.slug, app.port);
        let slug = &row.slug;
        let script = format!(
            r#"set -eu
umask 077
mkdir -p /opt/tara/apps/{slug}
{CADDY}
cd /opt/tara/apps/{slug}
echo {compose} | base64 -d > compose.yml
echo {env} | base64 -d > .env
chmod 600 .env
docker compose -p {slug} pull --quiet
docker compose -p {slug} up -d --remove-orphans
echo {site} | base64 -d > /opt/tara/caddy/sites/{slug}.caddy
sleep 2
docker exec tara-caddy caddy reload --config /etc/caddy/Caddyfile
docker compose -p {slug} ps
"#,
            compose = b64(&compose),
            env = b64(&env),
            site = b64(&site),
        );
        self.run_on(account, row.server_id, &script, 900).await
    }

    pub async fn remove(&self, account: Uuid, id: Uuid, delete_data: bool) -> Result<Value> {
        let row = self.one(account, id).await?;
        let taken = sqlx::query(
            "UPDATE core.deployment SET status = 'removing', error = NULL, updated_at = now()
             WHERE id = $1 AND status IN ('waiting', 'queued', 'running', 'failed') RETURNING id",
        )
        .bind(id)
        .fetch_optional(&self.db)
        .await?;
        if taken.is_none() {
            return Err(Error(StatusCode::CONFLICT, "It is busy; try again when it finishes".into()));
        }
        let this = self.clone();
        tokio::spawn(async move {
            let slug = &row.slug;
            let wipe = if delete_data { "-v" } else { "" };
            let script = format!(
                "set -u\ncd /opt/tara/apps/{slug} 2>/dev/null && docker compose -p {slug} down {wipe} --remove-orphans || true\n\
                 rm -f /opt/tara/caddy/sites/{slug}.caddy\n\
                 docker exec tara-caddy caddy reload --config /etc/caddy/Caddyfile >/dev/null 2>&1 || true\n\
                 {}",
                if delete_data {
                    format!("rm -rf /opt/tara/apps/{slug}\n")
                } else {
                    String::new()
                }
            );
            // A server that is gone leaves nothing to clean; the row is removed either way once the person asked.
            let note = match this.run_on(account, row.server_id, &script, 300).await {
                Ok(_) => None,
                Err((why, _)) => Some(why),
            };
            let status = if note.is_some() { "failed" } else { "removed" };
            sqlx::query("UPDATE core.deployment SET status = $2, error = $3, updated_at = now() WHERE id = $1")
                .bind(id)
                .bind(status)
                .bind(note)
                .execute(&this.db)
                .await
                .ok();
            if delete_data && status == "removed" {
                for (name, _) in this.held(account, id).await.unwrap_or_default() {
                    this.env_remove(account, id, &name).await.ok();
                }
            }
        });
        self.deployment(account, id).await
    }

    pub async fn logs(&self, account: Uuid, id: Uuid, lines: u32) -> Result<Value> {
        let row = self.one(account, id).await?;
        let lines = lines.clamp(10, 500);
        let script = format!("cd /opt/tara/apps/{0} && docker compose -p {0} logs --tail {lines} --no-color 2>&1", row.slug);
        let text = match self.run_on(account, row.server_id, &script, 60).await {
            Ok(out) => out,
            Err((why, out)) => format!("{why}\n{out}"),
        };
        Ok(json!({"logs": self.hide(account, &text).await}))
    }

    // ---- domains ----

    /// Whether `domain` already points at the server. Nothing is changed.
    pub async fn check_domain(&self, account: Uuid, id: Uuid, domain: &str) -> Result<Value> {
        let row = self.one(account, id).await?;
        let domain = rules::domain(domain)?;
        let ip = self.address(account, row.server_id).await?;
        let found: Vec<String> = match tokio::net::lookup_host((domain.as_str(), 443)).await {
            Ok(addrs) => addrs.map(|a| a.ip().to_string()).collect(),
            Err(_) => vec![],
        };
        let ready = found.contains(&ip);
        Ok(json!({
            "domain": domain, "serverAddress": ip, "found": found, "ready": ready,
            "instructions": format!("At your domain's DNS, add an A record for {domain} pointing to {ip}. It can take a few minutes to spread."),
        }))
    }

    /// Saves a domain (or removes it with `None`) and deploys again so the certificate is asked for.
    pub async fn set_domain(&self, account: Uuid, id: Uuid, domain: Option<&str>) -> Result<Value> {
        self.one(account, id).await?;
        let domain = domain.map(rules::domain).transpose()?;
        sqlx::query("UPDATE core.deployment SET domain = $2, updated_at = now() WHERE id = $1 AND account_id = $3")
            .bind(id)
            .bind(&domain)
            .bind(account)
            .execute(&self.db)
            .await
            .map_err(|e| match e {
                sqlx::Error::Database(ref d) if d.is_unique_violation() => Error(StatusCode::CONFLICT, "That domain is already used by another app".into()),
                other => other.into(),
            })?;
        self.redeploy(account, id).await
    }
}
