//! Takes a project out into the world: a new repository on the member's own GitHub, made from what is on its machine.
use serde_json::{Value, json};
use tara_db::{Result, bad};
use tara_files::SKIP;
use tara_sandboxes::quote;
use uuid::Uuid;

use crate::{Code, FOLDER, Project, auth_header, failed};

/// What never goes into a repository, whatever the project's own `.gitignore` says.
fn kept_out() -> String {
    let mut lines: Vec<&str> = SKIP.iter().copied().filter(|name| *name != ".git").collect();
    lines.extend([".env", ".env.*", "!.env.example", "!.env.sample", "!.env.template"]);
    lines.join("\n")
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
    fn secrets_and_packages_are_kept_out_of_a_repository() {
        let out = kept_out();
        for name in ["node_modules", ".env", ".env.*"] {
            assert!(out.lines().any(|line| line == name), "{name}");
        }
    }
}
