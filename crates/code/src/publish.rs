//! Takes a project out into the world: a new repository on the member's own GitHub, made from what is on its machine.
use std::time::Duration;

use serde_json::{Value, json};
use sqlx::Row;
use tara_db::{Error, Result, StatusCode, bad};
use tara_files::SKIP;
use tara_sandboxes::quote;
use uuid::Uuid;

use crate::{Code, FOLDER, Project, auth_header, failed, missing};

/// Where the files travel, each as Vercel takes it.
const BUNDLE: &str = "/tmp/tara-site.json";
/// All files of a site, as they are sent in one request.
const MAX_SITE: usize = 4 << 20;
/// Longest wait for Vercel's build, in polls three seconds apart.
const POLLS: usize = 45;

/// Every file of the project but secrets, packages and what a build made, pictures included.
fn bundle() -> String {
    let skip = json!(SKIP);
    let program = format!(
        r#"import base64, json, os
root, skip, out, size = {root}, set({skip}), [], 0
for here, folders, names in os.walk(root):
    folders[:] = [f for f in folders if f not in skip]
    for name in sorted(names):
        path = os.path.join(here, name)
        if os.path.islink(path) or name in skip or (name.startswith(".env") and name not in (".env.example", ".env.sample", ".env.template")):
            continue
        with open(path, "rb") as f:
            data = f.read()
        try:
            one = {{"data": data.decode("utf-8"), "encoding": "utf-8"}}
        except UnicodeDecodeError:
            one = {{"data": base64.b64encode(data).decode(), "encoding": "base64"}}
        size += len(one["data"])
        out.append({{"file": os.path.relpath(path, root), **one}})
with open({BUNDLE:?}, "w") as f:
    json.dump(out if size <= {MAX_SITE} else [], f)
print(size)"#,
        root = json!(FOLDER),
    );
    format!("python3 -c {}", quote(&program))
}

/// What never goes into a repository, whatever the project's own `.gitignore` says.
fn kept_out() -> String {
    let mut lines: Vec<&str> = SKIP.iter().copied().filter(|name| *name != ".git").collect();
    lines.extend([".env", ".env.*", "!.env.example", "!.env.sample", "!.env.template"]);
    lines.join("\n")
}

/// The address to give out: the person's own domain when they have one, else the one Vercel gave the project.
fn public_domain(found: &Value) -> Option<String> {
    let all = found["domains"].as_array()?;
    let names = || all.iter().filter(|one| one["verified"] != false).filter_map(|one| one["name"].as_str());
    names()
        .find(|name| !name.ends_with(".vercel.app"))
        .or_else(|| names().min_by_key(|name| name.len()))
        .map(str::to_owned)
}

/// A repository's name from a project's: letters, digits, dots, dashes and underscores.
fn repo_name(name: &str) -> Result<String> {
    let mut out = String::new();
    for c in name.trim().to_lowercase().chars() {
        if c.is_ascii_alphanumeric() || c == '.' || c == '_' {
            out.push(c);
        } else if !out.ends_with('-') && !out.is_empty() {
            out.push('-');
        }
    }
    let out: String = out.trim_matches(['-', '.']).chars().take(80).collect();
    if out.is_empty() {
        return Err(bad("Give the repository a name in English letters"));
    }
    Ok(out)
}

impl Code {
    /// The project with a running machine, opened for a few minutes when it has none.
    pub(crate) async fn awake(&self, account: Uuid, id: Uuid, once: &str) -> Result<(Project, Uuid)> {
        let mut project = self.get(account, id).await?;
        if project.state != "running" {
            project = self.open(account, id, Some(10), once).await?;
        }
        let sandbox = project.sandbox_id.ok_or_else(|| bad("The project's machine did not start"))?;
        Ok((project, sandbox))
    }

    /// Makes a repository on the member's GitHub from the project, and keeps the project there from then on: saving it
    /// pushes. Private unless asked otherwise. Trying again after a push that failed uses the same empty repository.
    pub async fn to_github(&self, account: Uuid, id: Uuid, name: Option<&str>, public: bool, once: &str) -> Result<Value> {
        let project = self.get(account, id).await?;
        if project.home == "github" {
            return Err(bad(
                "This project is on GitHub already: save_code_project or commit_code_project sends the changes",
            ));
        }
        let name = repo_name(name.unwrap_or(&project.name))?;
        // Fails now, with the reason, rather than after a machine was started.
        let token = self.connectors.github_token(account).await?;
        let (project, sandbox) = self.awake(account, id, once).await?;
        let made = self.connectors.github_new_repo(account, &name, public).await?;
        let (repo, address) = (made["repo"].as_str().unwrap_or_default().to_owned(), made["url"].clone());
        let auth = auth_header(&token);
        let command = format!(
            "cd {FOLDER} && rm -rf .git && git init --quiet -b main && printf '%s\\n' {} > .git/info/exclude && git add -A && \
             git -c user.name=Tara -c user.email=tara@users.noreply.github.com commit --quiet -m {} && \
             git remote add origin {} && git {auth} push --quiet origin main && git ls-files | wc -l",
            quote(&kept_out()),
            quote("First version, made with Tara"),
            quote(&format!("https://github.com/{repo}.git")),
        );
        let output = self.sandboxes.run(account, sandbox, &command, None, Some(120)).await?;
        if output.exit_code != Some(0) {
            return Err(failed("Pushing to GitHub", &output));
        }
        sqlx::query(
            "UPDATE core.code_project SET home = 'github', repo = $3, branch = 'main', saved_at = now(), updated_at = now()
             WHERE id = $1 AND account_id = $2",
        )
        .bind(id)
        .bind(account)
        .bind(&repo)
        .execute(&self.db)
        .await?;
        if let Err(error) = self.pull(account, id, sandbox).await {
            tracing::warn!(project = %id, %account, "taking in the machine's files failed: {}", error.1);
        }
        tracing::info!(project = %id, %account, was = %project.home, "code project moved to github");
        let files = output.stdout.trim().parse::<u64>().ok();
        Ok(json!({"repo": repo, "url": address, "private": !public, "branch": "main", "files": files}))
    }

    /// Runs the project on a server of the member's own: the one named, the one it is on, or the only one they have.
    pub async fn to_server(&self, account: Uuid, id: Uuid, server: Option<Uuid>, port: Option<u16>, domain: Option<&str>, once: &str) -> Result<Value> {
        let deployments = self.deployments.as_ref().ok_or_else(|| bad("Servers are not available right now"))?;
        let row = sqlx::query("SELECT server_id, server_domain FROM core.code_project WHERE id = $1 AND account_id = $2")
            .bind(id)
            .bind(account)
            .fetch_optional(&self.db)
            .await?
            .ok_or_else(missing)?;
        let (kept, kept_domain): (Option<Uuid>, Option<String>) = (row.get("server_id"), row.get("server_domain"));
        let theirs: Vec<Uuid> = sqlx::query_scalar("SELECT id FROM core.server WHERE account_id = $1 AND status = 'active'")
            .bind(account)
            .fetch_all(&self.db)
            .await?;
        let server = match (server.or(kept.filter(|kept| theirs.contains(kept))), theirs.as_slice()) {
            (Some(server), _) => server,
            (None, [only]) => *only,
            (None, []) => return Err(bad("They have no running server. Rent one first with create_server")),
            (None, _) => return Err(bad("They have more than one server: say which with serverId, from list_servers")),
        };
        // Another account's server does not exist, and is refused before any machine starts.
        if !theirs.contains(&server) {
            return Err(Error(StatusCode::NOT_FOUND, "Server not found".into()));
        }
        let domain = domain.map(str::to_owned).or(kept_domain);
        let (project, sandbox) = self.awake(account, id, once).await?;
        let skip: String = SKIP
            .iter()
            .copied()
            .chain([".env", ".env.local"])
            .map(|name| format!(" --exclude={name}"))
            .collect();
        let packed = "/tmp/tara-server.tgz";
        let output = self
            .sandboxes
            .run(account, sandbox, &format!("tar czf {packed}{skip} -C {FOLDER}/.. project"), None, Some(60))
            .await?;
        if output.exit_code != Some(0) {
            return Err(failed("Packing the project", &output));
        }
        let files = self.sandboxes.read_archive(account, sandbox, packed).await?;
        let name: String = repo_name(&project.name)
            .unwrap_or_else(|_| "site".into())
            .replace(['_', '.'], "-")
            .chars()
            .take(30)
            .collect();
        let site = tara_deployments::Site {
            slug: &format!("{}-{}", name.trim_matches('-'), &id.simple().to_string()[..6]),
            files,
            env: &self.env_values(account, id).await?,
            port: port.unwrap_or(3000),
            domain: domain.as_deref(),
        };
        let done = deployments.put_site(account, server, site).await?;
        sqlx::query("UPDATE core.code_project SET server_id = $3, server_domain = $4, server_url = $5, updated_at = now() WHERE id = $1 AND account_id = $2")
            .bind(id)
            .bind(account)
            .bind(server)
            .bind(done["domain"].as_str())
            .bind(done["url"].as_str())
            .execute(&self.db)
            .await?;
        tracing::info!(project = %id, %account, %server, "code project put on a server");
        Ok(done)
    }

    /// The project's name on Vercel: the one it has, or a new one that is not another project's of theirs.
    async fn vercel_project(&self, account: Uuid, id: Uuid, wanted: &str) -> Result<String> {
        let kept: Option<String> = sqlx::query_scalar("SELECT vercel_project FROM core.code_project WHERE id = $1 AND account_id = $2")
            .bind(id)
            .bind(account)
            .fetch_one(&self.db)
            .await?;
        if let Some(kept) = kept {
            return Ok(kept);
        }
        let name: String = repo_name(wanted)?.replace('_', "-").chars().take(60).collect();
        let taken = self.connectors.vercel(account, "get_project", json!({"idOrName": name})).await;
        let name = match taken {
            Ok(found) if found["id"].is_string() => format!("{name}-{}", &id.simple().to_string()[..6]),
            _ => name,
        };
        let body = json!({"name": name});
        self.connectors.vercel(account, "create_project", json!({"requestBody": body})).await?;
        sqlx::query("UPDATE core.code_project SET vercel_project = $3 WHERE id = $1 AND account_id = $2")
            .bind(id)
            .bind(account)
            .bind(&name)
            .execute(&self.db)
            .await?;
        Ok(name)
    }

    /// Puts the project live on the member's own Vercel, with its Environment values, and waits for the build.
    pub async fn to_vercel(&self, account: Uuid, id: Uuid, name: Option<&str>, once: &str) -> Result<Value> {
        let (project, sandbox) = self.awake(account, id, once).await?;
        let output = self.sandboxes.run(account, sandbox, &bundle(), None, Some(60)).await?;
        if output.exit_code != Some(0) {
            return Err(failed("Reading the site's files", &output));
        }
        let files: Value =
            serde_json::from_slice(&self.sandboxes.read_archive(account, sandbox, BUNDLE).await?).map_err(|_| bad("The site's files could not be read"))?;
        if files.as_array().is_none_or(Vec::is_empty) {
            return Err(Error(
                StatusCode::PAYLOAD_TOO_LARGE,
                format!(
                    "The site is {} KB, and at most {} KB can be sent at once. Make its pictures smaller (WebP, at most 1600 px wide) and try again",
                    output.stdout.trim().parse::<usize>().unwrap_or(0) / 1024,
                    MAX_SITE / 1024
                ),
            ));
        }
        let site = self.vercel_project(account, id, name.unwrap_or(&project.name)).await?;
        let values: Vec<Value> = self
            .env_values(account, id)
            .await?
            .into_iter()
            .map(|(key, value)| json!({"key": key, "value": value, "type": "encrypted", "target": ["production", "preview"]}))
            .collect();
        let names: Vec<Value> = values.iter().map(|value| value["key"].clone()).collect();
        if !values.is_empty() {
            self.connectors
                .vercel(
                    account,
                    "create_project_env",
                    json!({"idOrName": site, "upsert": "true", "requestBody": values}),
                )
                .await?;
        }
        let body = json!({"name": site, "project": site, "target": "production", "files": files});
        let made = self
            .connectors
            .vercel(account, "create_deployment", json!({"skipAutoDetectionConfirmation": "1", "requestBody": body}))
            .await?;
        let deployment = made["id"]
            .as_str()
            .or(made["uid"].as_str())
            .ok_or_else(|| bad("Vercel did not say which deployment it made"))?
            .to_owned();
        let mut now = made;
        for _ in 0..POLLS {
            match now["readyState"].as_str().or(now["status"].as_str()) {
                Some("READY" | "ERROR" | "CANCELED" | "BLOCKED") => break,
                _ => tokio::time::sleep(Duration::from_secs(3)).await,
            }
            // A poll that fails says nothing about the build.
            if let Ok(found) = self.connectors.vercel(account, "get_deployment", json!({"idOrUrl": deployment})).await {
                now = found;
            }
        }
        let state = now["readyState"].as_str().or(now["status"].as_str()).unwrap_or("BUILDING").to_owned();
        // A deployment's own address asks strangers to sign in to Vercel; the project's domain is the public one.
        let domains = self
            .connectors
            .vercel(
                account,
                "list_project_domains",
                json!({"idOrName": site, "production": "true", "redirects": "false"}),
            )
            .await;
        let url = domains.ok().and_then(|found| public_domain(&found)).map(|host| format!("https://{host}"));
        if state == "READY" {
            sqlx::query("UPDATE core.code_project SET site_url = $3, site_at = now(), updated_at = now() WHERE id = $1 AND account_id = $2")
                .bind(id)
                .bind(account)
                .bind(&url)
                .execute(&self.db)
                .await?;
        }
        tracing::info!(project = %id, %account, state, "code project sent to vercel");
        Ok(
            json!({"project": site, "deploymentId": deployment, "state": state, "url": url, "environment": names,
            "error": now["errorMessage"], "note": match state.as_str() {
                "READY" if url.is_none() => "Live, but its public address is not known: read it with connector_read, vercel, list_project_domains.",
                "READY" => "Live. Anyone can open the url: give the person this one.",
                "ERROR" => "The build failed. Read why with connector_read, vercel, list_deployment_events, fix it and deploy again.",
                _ => "Vercel is still building. Look again with connector_read, vercel, get_deployment.",
            }}),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_repository_is_named_after_its_project() {
        assert_eq!(repo_name("Lanna Roast — Chiang Mai Coffee").unwrap(), "lanna-roast-chiang-mai-coffee");
        assert_eq!(repo_name("  ..My.Site!! ").unwrap(), "my.site");
        assert!(repo_name("လန်နာ").is_err());
    }

    #[test]
    fn the_address_given_out_is_the_public_one() {
        let of = |names: Value| public_domain(&json!({"domains": names}));
        assert_eq!(
            of(json!([{"name": "shop-git-main-me.vercel.app"}, {"name": "shop.vercel.app"}])).unwrap(),
            "shop.vercel.app"
        );
        assert_eq!(
            of(json!([{"name": "shop.vercel.app"}, {"name": "shop.example.com", "verified": true}])).unwrap(),
            "shop.example.com"
        );
        assert_eq!(
            of(json!([{"name": "shop.vercel.app"}, {"name": "shop.example.com", "verified": false}])).unwrap(),
            "shop.vercel.app"
        );
        assert_eq!(of(json!([])), None);
    }

    #[test]
    fn secrets_and_packages_are_kept_out_of_a_repository() {
        let out = kept_out();
        // A site's files leave its secrets behind too.
        assert!(bundle().contains(".env"));
        for name in ["node_modules", ".env", ".env.*"] {
            assert!(out.lines().any(|line| line == name), "{name}");
        }
    }
}
