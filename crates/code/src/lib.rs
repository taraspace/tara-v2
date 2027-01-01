//! Code projects: work Tara and the person come back to, on a Linux machine of the size they chose. This crate owns
//! `core.code_project`. A project runs on a sandbox (`tara-sandboxes`, billed by the second) in `/home/user/project`;
//! between sessions its files live where the person chose:
//!
//! - `snapshot`: packed (without dependencies and build output) into our private storage, and unpacked on open.
//! - `github`: a repository of theirs, cloned on open and pushed on save, with their GitHub connector's token passed
//!   for each command and never written to disk.
//! - `pause`: the machine itself is paused and resumed, running programs and all. Nothing is copied.
//!
//! Only the owner sees a project; anyone else gets 404. Projects are archived, never deleted.
#![forbid(unsafe_code)]

mod git;
mod machine;
mod publish;
mod tools;

use base64::Engine as _;
use bytes::Bytes;
use serde::Serialize;
use sqlx::{PgPool, Row as _, postgres::PgRow};
use tara_connectors::Connectors;
use tara_db::{Error, Result, StatusCode, bad};
use tara_sandboxes::{Sandboxes, Source, quote};
use tara_spaces::Storage;
use uuid::Uuid;

pub use tools::Spec;

/// Where the project is on its machine.
pub const FOLDER: &str = "/home/user/project";
const ARCHIVE: &str = "/tmp/tara-project.tar.gz";
pub const HOMES: [&str; 3] = ["snapshot", "github", "pause"];
pub const PROJECTS_PER_DAY: i64 = 50;
/// What a snapshot leaves out: dependencies and build output, which the project can make again.
const SKIP: [&str; 10] = [
    "node_modules",
    ".next",
    "dist",
    "build",
    "target",
    ".venv",
    "__pycache__",
    ".turbo",
    ".cache",
    ".env",
];

#[derive(Clone)]
pub struct Code {
    db: PgPool,
    sandboxes: Sandboxes,
    storage: Storage,
    connectors: Connectors,
    secrets: tara_secrets::Secrets,
    files: tara_files::Files,
    deployments: Option<tara_deployments::Deployments>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    pub id: Uuid,
    pub name: String,
    pub size: String,
    pub home: String,
    pub repo: Option<String>,
    pub branch: Option<String>,
    /// The machine it runs on now, or sleeps on.
    pub sandbox_id: Option<Uuid>,
    /// `running`, `paused` or `closed`.
    pub state: String,
    pub snapshot_bytes: Option<i64>,
    pub saved_at: Option<String>,
    pub archived: bool,
    pub updated_at: String,
}

const COLUMNS: &str = "p.id, p.name, p.size, p.home, p.repo, p.branch, p.sandbox_id, p.snapshot_bytes, p.archived_at IS NOT NULL AS archived,
    to_char(p.saved_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS saved_at,
    to_char(p.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS updated_at,
    CASE WHEN s.status = 'running' AND s.expires_at > now() THEN 'running' WHEN s.status = 'paused' THEN 'paused' ELSE 'closed' END AS state";
const FROM: &str = "core.code_project p LEFT JOIN core.sandbox s ON s.id = p.sandbox_id";

fn project(row: &PgRow) -> Project {
    Project {
        id: row.get("id"),
        name: row.get("name"),
        size: row.get("size"),
        home: row.get("home"),
        repo: row.get("repo"),
        branch: row.get("branch"),
        sandbox_id: row.get("sandbox_id"),
        state: row.get("state"),
        snapshot_bytes: row.get("snapshot_bytes"),
        saved_at: row.get("saved_at"),
        archived: row.get("archived"),
        updated_at: row.get("updated_at"),
    }
}

/// The same answer for a project that is not there and one that is someone else's.
fn missing() -> Error {
    Error(StatusCode::NOT_FOUND, "There is no such project".into())
}

fn name(text: &str) -> Result<String> {
    let text = text.trim();
    if text.is_empty() || text.chars().count() > 80 || text.chars().any(char::is_control) {
        return Err(bad("A project name is one line of 1 to 80 characters"));
    }
    Ok(text.into())
}

/// `owner/name`, as GitHub writes it.
pub fn repo(text: &str) -> Result<String> {
    let text = text
        .trim()
        .trim_start_matches("https://github.com/")
        .trim_end_matches(".git")
        .trim_end_matches('/');
    let ok = |part: &str| {
        !part.is_empty() && part.len() <= 100 && part != "." && part != ".." && part.bytes().all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b))
    };
    match text.split_once('/') {
        Some((owner, name)) if ok(owner) && ok(name) => Ok(format!("{owner}/{name}")),
        _ => Err(bad("repo is owner/name on GitHub")),
    }
}

pub fn branch(text: &str) -> Result<String> {
    let text = text.trim();
    let ok = !text.is_empty()
        && text.len() <= 100
        && !text.starts_with(['-', '/', '.'])
        && !text.ends_with(['/', '.'])
        && !text.contains("..")
        && !text.ends_with(".lock")
        && text.bytes().all(|b| b.is_ascii_alphanumeric() || b"-_./".contains(&b));
    if ok { Ok(text.into()) } else { Err(bad("That is not a branch name")) }
}

/// The header git sends to GitHub, built for one command and never saved in the repository.
fn auth_header(token: &str) -> String {
    let basic = base64::engine::general_purpose::STANDARD.encode(format!("x-access-token:{token}"));
    format!("-c http.extraheader={}", quote(&format!("Authorization: Basic {basic}")))
}

fn failed(what: &str, output: &tara_sandboxes::Output) -> Error {
    let tail: String = output.stderr.chars().rev().take(1500).collect::<Vec<_>>().into_iter().rev().collect();
    Error(StatusCode::BAD_GATEWAY, format!("{what} did not work: {}", tail.trim()))
}

pub struct New<'a> {
    pub name: &'a str,
    pub size: &'a str,
    pub home: &'a str,
    pub repo: Option<&'a str>,
    pub branch: Option<&'a str>,
}

impl Code {
    pub fn new(db: PgPool, sandboxes: Sandboxes, storage: Storage, connectors: Connectors, secrets: tara_secrets::Secrets) -> Self {
        Self {
            files: tara_files::Files::new(db.clone()),
            db,
            sandboxes,
            storage,
            connectors,
            secrets,
            deployments: None,
        }
    }

    /// With what runs a project on a server of the member's own.
    pub fn with_deployments(mut self, deployments: tara_deployments::Deployments) -> Self {
        self.deployments = Some(deployments);
        self
    }

    /// A project's own working files, for its owner only (404 for anyone else's project).
    pub async fn files(&self, account: Uuid, project: Uuid) -> Result<&tara_files::Files> {
        self.get(account, project).await?;
        Ok(&self.files)
    }

    /// Loads the project's repository into its own files (text only, within the file limits), so they show and edit
    /// with no machine running. Replaces what was there. Only a project kept on GitHub has a repository.
    pub async fn import(&self, account: Uuid, id: Uuid) -> Result<serde_json::Value> {
        let found = self.get(account, id).await?;
        let (Some(repo), "github") = (found.repo.as_deref(), found.home.as_str()) else {
            return Err(bad("Only a project kept on GitHub has a repository to import"));
        };
        let branch = found.branch.as_deref().unwrap_or("tara");
        let files = self
            .connectors
            .github_files(account, repo, branch, &tara_files::SKIP, tara_files::MAX_FILE, tara_files::MAX_FILES as usize)
            .await?;
        let seen: Vec<String> = files.iter().map(|(path, _)| path.clone()).collect();
        self.files.sync(account, id, &files, &seen).await?;
        self.same_now(account, id).await?;
        tracing::info!(project = %id, %account, files = files.len(), "code project files imported");
        Ok(serde_json::json!({"imported": files.len()}))
    }

    pub async fn list(&self, account: Uuid, archived: bool) -> Result<Vec<Project>> {
        let rows = sqlx::query(&format!(
            "SELECT {COLUMNS} FROM {FROM} WHERE p.account_id = $1 AND (p.archived_at IS NOT NULL) = $2 ORDER BY p.updated_at DESC LIMIT 200"
        ))
        .bind(account)
        .bind(archived)
        .fetch_all(&self.db)
        .await?;
        Ok(rows.iter().map(project).collect())
    }

    pub async fn get(&self, account: Uuid, id: Uuid) -> Result<Project> {
        let row = sqlx::query(&format!("SELECT {COLUMNS} FROM {FROM} WHERE p.id = $1 AND p.account_id = $2"))
            .bind(id)
            .bind(account)
            .fetch_optional(&self.db)
            .await?
            .ok_or_else(missing)?;
        Ok(project(&row))
    }

    /// Makes a project; it costs nothing until it is opened. `once` names the request, so asking again makes no second.
    pub async fn create(&self, account: Uuid, new: New<'_>, once: &str) -> Result<Project> {
        let name = name(new.name)?;
        if !tara_sandboxes::SIZES.iter().any(|size| size.name == new.size) {
            return Err(bad("size is small, medium or large"));
        }
        if !HOMES.contains(&new.home) {
            return Err(bad("home is snapshot, github or pause"));
        }
        let (repo, branch) = match (new.home, new.repo) {
            ("github", Some(text)) => (Some(repo(text)?), Some(branch(new.branch.unwrap_or("tara"))?)),
            ("github", None) => return Err(bad("A project kept on GitHub needs repo (owner/name)")),
            (_, Some(_)) => return Err(bad("Only a project kept on GitHub takes a repo")),
            _ => (None, None),
        };
        if new.home == "github" {
            // Fails now, with the reason, rather than on the first open.
            self.connectors.github_token(account).await?;
        }
        let mut tx = self.db.begin().await?;
        sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended('code:' || $1::text, 0))")
            .bind(account)
            .execute(&mut *tx)
            .await?;
        let before: Option<Uuid> = sqlx::query_scalar("SELECT id FROM core.code_project WHERE account_id = $1 AND once = $2")
            .bind(account)
            .bind(once)
            .fetch_optional(&mut *tx)
            .await?;
        if let Some(id) = before {
            tx.commit().await?;
            return self.get(account, id).await;
        }
        let today: i64 = sqlx::query_scalar("SELECT count(*) FROM core.code_project WHERE account_id = $1 AND created_at > now() - interval '1 day'")
            .bind(account)
            .fetch_one(&mut *tx)
            .await?;
        if today >= PROJECTS_PER_DAY {
            return Err(Error(StatusCode::TOO_MANY_REQUESTS, "At most 50 new projects a day".into()));
        }
        let id = Uuid::new_v4();
        sqlx::query("INSERT INTO core.code_project (id, account_id, name, size, home, repo, branch, once) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)")
            .bind(id)
            .bind(account)
            .bind(&name)
            .bind(new.size)
            .bind(new.home)
            .bind(&repo)
            .bind(&branch)
            .bind(once)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        tracing::info!(project = %id, %account, home = new.home, size = new.size, "code project made");
        self.get(account, id).await
    }

    /// Gives the project a running machine with its files in `FOLDER`: the one it has, the paused one woken, or a
    /// new one of its size with the files brought back. Spends the person's credit for `minutes`.
    pub async fn open(&self, account: Uuid, id: Uuid, minutes: Option<i64>, once: &str) -> Result<Project> {
        let found = self.get(account, id).await?;
        if found.archived {
            return Err(Error(StatusCode::CONFLICT, "This project is archived".into()));
        }
        if found.state == "running" {
            return Ok(found);
        }
        let seconds = minutes.map(|m| m * 60);
        let source = Source::Chat { once };
        let sandbox = match (found.state.as_str(), found.sandbox_id) {
            ("paused", Some(paused)) => {
                let sandbox = self.sandboxes.resume(account, source, paused, seconds).await?;
                // The machine is awake either way; a copy that failed is worth a line, not its sleep.
                if let Err(error) = self.push_changed(account, &found, sandbox.id).await {
                    tracing::warn!(project = %id, %account, "copying changed files to a woken machine failed: {}", error.1);
                }
                sandbox
            }
            _ => {
                let sandbox = self.sandboxes.start(account, source, seconds, Some(&found.size)).await?;
                let brought = match self.restore(account, &found, sandbox.id).await {
                    Ok(()) => self.push_changed(account, &found, sandbox.id).await,
                    Err(error) => Err(error),
                };
                if let Err(error) = brought {
                    // A machine without the project is no use to anyone: stop it at once, so little is spent.
                    self.sandboxes.stop(account, sandbox.id).await.ok();
                    return Err(error);
                }
                sandbox
            }
        };
        sqlx::query("UPDATE core.code_project SET sandbox_id = $3, updated_at = now() WHERE id = $1 AND account_id = $2")
            .bind(id)
            .bind(account)
            .bind(sandbox.id)
            .execute(&self.db)
            .await?;
        // A project's variables are never kept in its files: they go to the machine from the vault each time it opens.
        if let Err(error) = self.write_env(account, id, sandbox.id).await {
            tracing::warn!(project = %id, %account, "writing the project's .env failed: {}", error.1);
        }
        tracing::info!(project = %id, %account, sandbox = %sandbox.id, "code project opened");
        self.get(account, id).await
    }

    /// The vault name of one of a project's variables: `ENV_` + the project id's first 8 hex digits + `_` + the variable.
    fn env_prefix(id: Uuid) -> String {
        format!("ENV_{}_", id.simple().to_string()[..8].to_uppercase())
    }

    /// A variable's name as `.env` has it: capital letters, digits and `_`, starting with a letter, at most 48 characters.
    fn env_name(name: &str) -> Result<()> {
        let ok = (1..=48).contains(&name.len())
            && name.starts_with(|c: char| c.is_ascii_uppercase())
            && name.chars().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == '_');
        if ok {
            Ok(())
        } else {
            Err(bad(
                "A variable's name is 1 to 48 capital letters, digits and _, starting with a letter, like DATABASE_URL",
            ))
        }
    }

    /// The names of a project's variables and when each last changed. Never the values.
    pub async fn env_list(&self, account: Uuid, id: Uuid) -> Result<Vec<serde_json::Value>> {
        self.get(account, id).await?;
        let prefix = Self::env_prefix(id);
        Ok(self
            .secrets
            .list(account, false)
            .await?
            .into_iter()
            .filter_map(|s| s.name.strip_prefix(&prefix).map(|n| serde_json::json!({"name": n, "updatedAt": s.updated_at})))
            .collect())
    }

    /// Sets one variable (sealed in the member's vault, hidden from Tara). A running machine gets the new `.env` at once.
    pub async fn env_set(&self, account: Uuid, id: Uuid, name: &str, value: &str) -> Result<()> {
        let project = self.get(account, id).await?;
        Self::env_name(name)?;
        if value.is_empty() || value.contains('\n') || value.contains('\0') {
            return Err(bad("A value is one line of text"));
        }
        let held = format!("{}{name}", Self::env_prefix(id));
        let note = format!(
            "Environment variable of the code project \"{}\"",
            project.name.chars().take(60).collect::<String>()
        );
        self.secrets.set(account, &held, "other", value, &note, false).await?;
        if let (Some(sandbox), "running") = (project.sandbox_id, project.state.as_str()) {
            self.write_env(account, id, sandbox).await?;
        }
        Ok(())
    }

    pub async fn env_remove(&self, account: Uuid, id: Uuid, name: &str) -> Result<()> {
        let project = self.get(account, id).await?;
        let held = format!("{}{name}", Self::env_prefix(id));
        let found = self.secrets.list(account, false).await?.into_iter().find(|s| s.name == held);
        let Some(found) = found else {
            return Err(Error(StatusCode::NOT_FOUND, "There is no such variable".into()));
        };
        self.secrets.change(account, found.id, None, None, Some(true), tara_secrets::By::Person).await?;
        if let (Some(sandbox), "running") = (project.sandbox_id, project.state.as_str()) {
            self.write_env(account, id, sandbox).await?;
        }
        Ok(())
    }

    /// A project's variables with their values, for its machine and its host. Never for a tool's answer or a log.
    pub(crate) async fn env_values(&self, account: Uuid, id: Uuid) -> Result<Vec<(String, String)>> {
        let prefix = Self::env_prefix(id);
        let mut out = Vec::new();
        for s in self.secrets.list(account, false).await? {
            if let Some(name) = s.name.strip_prefix(&prefix)
                && let Some(value) = self.secrets.named(account, &s.name).await?
            {
                out.push((name.to_owned(), value));
            }
        }
        Ok(out)
    }

    /// Writes `{FOLDER}/.env` on the machine from the vault, mode 600, and keeps it out of git. Nothing is logged.
    async fn write_env(&self, account: Uuid, id: Uuid, sandbox: Uuid) -> Result<()> {
        let mut body = String::new();
        for (name, value) in self.env_values(account, id).await? {
            body.push_str(&format!("{name}={}\n", dotenv_quote(&value)));
        }
        if body.is_empty() {
            // Nothing set: take away a file an earlier variable left, so a removed secret does not linger.
            self.sandboxes.run(account, sandbox, &format!("rm -f {FOLDER}/.env"), None, Some(20)).await.ok();
            return Ok(());
        }
        self.sandboxes
            .write_file(account, sandbox, &format!("{FOLDER}/.env"), Bytes::from(body))
            .await?;
        let command = format!(
            "chmod 600 {FOLDER}/.env; if [ -d {FOLDER}/.git ]; then mkdir -p {FOLDER}/.git/info && (grep -qx '.env' {FOLDER}/.git/info/exclude 2>/dev/null || echo '.env' >> {FOLDER}/.git/info/exclude); fi"
        );
        self.sandboxes.run(account, sandbox, &command, None, Some(20)).await?;
        Ok(())
    }

    /// Only for a machine just started: a website machine comes with a starter in `FOLDER`, which is cleared first so it
    /// neither stops a clone nor mixes with what was saved.
    async fn restore(&self, account: Uuid, found: &Project, sandbox: Uuid) -> Result<()> {
        let run = |command: String, seconds: u64| async move { self.sandboxes.run(account, sandbox, &command, None, Some(seconds)).await };
        match found.home.as_str() {
            "github" => {
                let token = self.connectors.github_token(account).await?;
                let repo = found.repo.as_deref().ok_or_else(missing)?;
                let branch = found.branch.as_deref().unwrap_or("tara");
                let auth = auth_header(&token);
                let url = quote(&format!("https://github.com/{repo}.git"));
                let b = quote(branch);
                let command = format!(
                    "rm -rf {FOLDER} && git {auth} clone --quiet {url} {FOLDER} && cd {FOLDER} && (git checkout --quiet {b} 2>/dev/null || git checkout --quiet -b {b})"
                );
                let output = run(command, 160).await?;
                if output.exit_code != Some(0) {
                    return Err(failed("Cloning the repository", &output));
                }
            }
            "snapshot" if found.snapshot_bytes.is_some() => {
                let packed = self.storage.get(&key(account, found.id)).await?;
                self.sandboxes.write_archive(account, sandbox, ARCHIVE, packed).await?;
                let output = run(format!("mkdir -p {FOLDER} && find {FOLDER} -mindepth 1 -maxdepth 1 ! -name node_modules -exec rm -rf {{}} + && tar xzf {ARCHIVE} -C /home/user && rm -f {ARCHIVE}"), 120).await?;
                if output.exit_code != Some(0) {
                    return Err(failed("Unpacking the project", &output));
                }
            }
            // A new snapshot project, and every new machine of a paused one whose machine was lost.
            _ => {
                let output = run(format!("mkdir -p {FOLDER}"), 20).await?;
                if output.exit_code != Some(0) {
                    return Err(failed("Making the project folder", &output));
                }
            }
        }
        Ok(())
    }

    /// Keeps what is on the machine where the project lives: a new snapshot, a commit pushed to its branch, or (for
    /// `pause`) nothing, since the machine keeps it until it is closed.
    pub async fn save(&self, account: Uuid, id: Uuid, message: Option<&str>) -> Result<Project> {
        let found = self.get(account, id).await?;
        let sandbox = match (found.state.as_str(), found.sandbox_id) {
            ("running", Some(sandbox)) => sandbox,
            _ => return Err(Error(StatusCode::CONFLICT, "Open the project first: it has no running machine".into())),
        };
        let run = |command: String, seconds: u64| async move { self.sandboxes.run(account, sandbox, &command, None, Some(seconds)).await };
        match found.home.as_str() {
            "snapshot" => {
                let skip: String = SKIP.iter().map(|s| format!(" --exclude={s}")).collect();
                let output = run(format!("tar czf {ARCHIVE}{skip} -C /home/user project"), 160).await?;
                if output.exit_code != Some(0) {
                    return Err(failed("Packing the project", &output));
                }
                let packed: Bytes = self.sandboxes.read_archive(account, sandbox, ARCHIVE).await?;
                let bytes = packed.len() as i64;
                self.storage.put(&key(account, id), packed).await?;
                run(format!("rm -f {ARCHIVE}"), 20).await.ok();
                sqlx::query("UPDATE core.code_project SET snapshot_bytes = $3, saved_at = now(), updated_at = now() WHERE id = $1 AND account_id = $2")
                    .bind(id)
                    .bind(account)
                    .bind(bytes)
                    .execute(&self.db)
                    .await?;
            }
            "github" => {
                let token = self.connectors.github_token(account).await?;
                let branch = quote(found.branch.as_deref().unwrap_or("tara"));
                let message = quote(message.map(str::trim).filter(|m| !m.is_empty()).unwrap_or("Work saved by Tara"));
                let auth = auth_header(&token);
                let command = format!(
                    "cd {FOLDER} && git add -A && (git diff --cached --quiet || git -c user.name=Tara -c user.email=tara@users.noreply.github.com commit --quiet -m {message}) && git {auth} push --quiet origin HEAD:{branch}"
                );
                let output = run(command, 160).await?;
                if output.exit_code != Some(0) {
                    return Err(failed("Pushing to GitHub", &output));
                }
                sqlx::query("UPDATE core.code_project SET saved_at = now(), updated_at = now() WHERE id = $1 AND account_id = $2")
                    .bind(id)
                    .bind(account)
                    .execute(&self.db)
                    .await?;
            }
            _ => {}
        }
        // The work is kept by now: a copy that failed only means the files shown with no machine are the earlier ones.
        if let Err(error) = self.pull(account, id, sandbox).await {
            tracing::warn!(project = %id, %account, "taking in the machine's files failed: {}", error.1);
        }
        tracing::info!(project = %id, %account, home = %found.home, "code project saved");
        self.get(account, id).await
    }

    /// Saves, then lets the machine go: stopped, or paused for a project kept that way. Spending stops either way.
    pub async fn close(&self, account: Uuid, id: Uuid) -> Result<Project> {
        let found = self.get(account, id).await?;
        let sandbox = match (found.state.as_str(), found.sandbox_id) {
            ("running", Some(sandbox)) => sandbox,
            _ => return Ok(found),
        };
        if found.home == "pause" {
            if let Err(error) = self.pull(account, id, sandbox).await {
                tracing::warn!(project = %id, %account, "taking in the machine's files failed: {}", error.1);
            }
            self.sandboxes.pause(account, sandbox).await?;
        } else {
            let saved = self.save(account, id, None).await;
            // Not saved: the machine keeps running, so nothing is lost; the person decides what to do.
            saved?;
            self.sandboxes.stop(account, sandbox).await?;
        }
        tracing::info!(project = %id, %account, "code project closed");
        self.get(account, id).await
    }

    /// Archives or brings back. A running project is closed first; a paused machine is let go.
    pub async fn archive(&self, account: Uuid, id: Uuid, archived: bool) -> Result<Project> {
        if archived {
            let found = self.close(account, id).await?;
            if let (true, Some(sandbox)) = (found.state == "paused", found.sandbox_id) {
                self.sandboxes.discard(account, sandbox).await?;
            }
        } else {
            self.get(account, id).await?;
        }
        sqlx::query("UPDATE core.code_project SET archived_at = CASE WHEN $3 THEN coalesce(archived_at, now()) END, updated_at = now() WHERE id = $1 AND account_id = $2")
            .bind(id)
            .bind(account)
            .bind(archived)
            .execute(&self.db)
            .await?;
        self.get(account, id).await
    }

    /// The sizes on offer, with their prices.
    pub fn sizes(&self) -> Vec<serde_json::Value> {
        self.sandboxes.sizes()
    }

    pub fn available(&self) -> bool {
        self.sandboxes.available()
    }
}

/// Made of ids only.
fn key(account: Uuid, project: Uuid) -> String {
    format!("code/{account}/{project}.tar.gz")
}

/// A value as one `.env` line holds it: plain when it is safe, else in double quotes with `\`, `"`, `$` and `` ` `` escaped.
fn dotenv_quote(value: &str) -> String {
    if value.chars().all(|c| c.is_ascii_alphanumeric() || "_-./:@%+=,".contains(c)) {
        return value.to_string();
    }
    let mut out = String::from("\"");
    for c in value.chars() {
        if "\\\"$`".contains(c) {
            out.push('\\');
        }
        out.push(c);
    }
    out.push('"');
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn repos_and_branches_are_checked() {
        assert_eq!(repo("me/app").unwrap(), "me/app");
        assert_eq!(repo("https://github.com/me/app.git").unwrap(), "me/app");
        assert!(repo("me").is_err());
        assert!(repo("me/../x").is_err());
        assert!(repo("me/a b").is_err());
        assert!(repo("me/$(id)").is_err());
        assert_eq!(branch("feature/x").unwrap(), "feature/x");
        assert!(branch("-x").is_err());
        assert!(branch("a..b").is_err());
        assert!(branch("a b").is_err());
    }

    #[test]
    fn the_token_header_is_one_quoted_word() {
        let header = auth_header("abc'; rm -rf /");
        assert!(header.starts_with("-c http.extraheader='Authorization: Basic "));
        assert!(!header.contains("rm -rf"));
    }
}
