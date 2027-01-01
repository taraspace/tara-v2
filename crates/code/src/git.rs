//! Git work on a project's own files (`core.file`), straight against GitHub with the member's token: no machine, no
//! clone. A file is "changed" when its git id differs from the repository's, so nothing is read to compare.
use std::collections::HashMap;

use serde_json::{Value, json};
use tara_connectors::blob_sha;
use tara_db::{Result, bad};
use uuid::Uuid;

use crate::{Code, Project, branch};

/// Files whose name says they are not text; the repository may hold them though the project's own files never do, so
/// a commit must not take them for deleted.
const BINARY: [&str; 24] = [
    "png", "jpg", "jpeg", "gif", "webp", "ico", "bmp", "pdf", "zip", "gz", "tar", "woff", "woff2", "ttf", "otf", "eot", "mp3", "mp4", "mov", "wasm", "exe",
    "so", "dll", "jar",
];

#[derive(Default)]
pub struct Diff {
    pub added: Vec<String>,
    pub modified: Vec<String>,
    pub deleted: Vec<String>,
    /// Nothing to compare: the project has no files of its own yet.
    pub empty: bool,
    /// The branch exists on GitHub.
    pub on_github: bool,
    pub upserts: Vec<(String, String)>,
}

impl Diff {
    fn count(&self) -> usize {
        self.added.len() + self.modified.len() + self.deleted.len()
    }
    fn json(&self, branch: &str) -> Value {
        json!({"branch": branch, "onGitHub": self.on_github, "empty": self.empty, "added": self.added, "modified": self.modified, "deleted": self.deleted})
    }
}

fn github(project: &Project) -> Result<(&str, &str)> {
    match (project.repo.as_deref(), project.home.as_str()) {
        (Some(repo), "github") => Ok((repo, project.branch.as_deref().unwrap_or("tara"))),
        _ => Err(bad("Only a project kept on GitHub has branches and commits")),
    }
}

fn skipped(path: &str) -> bool {
    path.split('/').any(|part| tara_files::SKIP.contains(&part)) || path.rsplit_once('.').is_some_and(|(_, ext)| BINARY.contains(&ext.to_lowercase().as_str()))
}

impl Code {
    /// How the project's files differ from its branch on GitHub.
    async fn diff(&self, account: Uuid, project: &Project) -> Result<Diff> {
        let (repo, branch) = github(project)?;
        let local = self.files.all(account, project.id).await?;
        let tree = self.connectors.github_tree(account, repo, branch).await?;
        let mut diff = Diff {
            on_github: tree.is_some(),
            ..Diff::default()
        };
        if local.is_empty() {
            diff.empty = true;
            return Ok(diff);
        }
        let remote: HashMap<&str, (&str, u64)> = tree
            .as_ref()
            .map(|t| t.files.iter().map(|(path, sha, size)| (path.as_str(), (sha.as_str(), *size))).collect())
            .unwrap_or_default();
        for file in &local {
            match remote.get(file.path.as_str()) {
                None => diff.added.push(file.path.clone()),
                Some((sha, _)) if *sha != blob_sha(&file.content) => diff.modified.push(file.path.clone()),
                _ => continue,
            }
            diff.upserts.push((file.path.clone(), file.content.clone()));
        }
        // A file only the repository has is deleted only if the project could have held it, and never when the
        // repository is bigger than the project can take (then most of it was never loaded).
        let candidates: Vec<&str> = remote
            .iter()
            .filter(|(path, (_, size))| !skipped(path) && *size as usize <= tara_files::MAX_FILE)
            .map(|(path, _)| *path)
            .collect();
        if candidates.len() as i64 <= tara_files::MAX_FILES {
            let have: std::collections::HashSet<&str> = local.iter().map(|f| f.path.as_str()).collect();
            diff.deleted = candidates.into_iter().filter(|path| !have.contains(path)).map(String::from).collect();
            diff.deleted.sort();
        }
        Ok(diff)
    }

    /// The branch the project is on, the repository's others and the default.
    pub async fn branches(&self, account: Uuid, id: Uuid) -> Result<Value> {
        let project = self.get(account, id).await?;
        let (repo, current) = github(&project)?;
        let mut found = self.connectors.github_branches(account, repo).await?;
        let listed = found["branches"].as_array().is_some_and(|all| all.iter().any(|b| b == current));
        found["current"] = json!(current);
        found["currentOnGitHub"] = json!(listed);
        Ok(found)
    }

    /// What would be committed: files added, changed and removed since the branch on GitHub.
    pub async fn changes(&self, account: Uuid, id: Uuid) -> Result<Value> {
        let project = self.get(account, id).await?;
        let (_, current) = github(&project)?;
        Ok(self.diff(account, &project).await?.json(current))
    }

    /// Commits the project's changes to its branch on GitHub (made from the default branch when it is not there yet).
    pub async fn commit(&self, account: Uuid, id: Uuid, message: Option<&str>) -> Result<Value> {
        let project = self.get(account, id).await?;
        let (repo, current) = github(&project)?;
        let message = message.map(str::trim).filter(|m| !m.is_empty()).unwrap_or("Update from Tara");
        if message.chars().count() > 200 || message.contains('\0') {
            return Err(bad("A commit message is one to 200 characters"));
        }
        let mut diff = self.diff(account, &project).await?;
        if diff.empty {
            return Err(bad("The project has no files yet. Import them first"));
        }
        if !diff.on_github {
            let default = self.connectors.github_branches(account, repo).await?;
            let default = default["default"].as_str().ok_or_else(|| bad("GitHub names no default branch"))?.to_string();
            self.connectors.github_create_branch(account, repo, current, &default).await?;
            diff = self.diff(account, &project).await?;
        }
        if diff.count() == 0 {
            return Err(bad("Nothing to commit: the project matches its branch on GitHub"));
        }
        let made = self
            .connectors
            .github_commit(account, repo, current, message, &diff.upserts, &diff.deleted)
            .await?;
        sqlx::query("UPDATE core.code_project SET saved_at = now(), updated_at = now() WHERE id = $1 AND account_id = $2")
            .bind(id)
            .bind(account)
            .execute(&self.db)
            .await?;
        self.same_now(account, id).await?;
        tracing::info!(project = %id, %account, files = diff.count(), "code project committed");
        Ok(json!({"commit": made, "files": diff.count()}))
    }

    /// Moves the project to another branch. An existing one replaces the project's files with its own (refused while
    /// there are uncommitted changes, unless `discard`); `create` makes a new branch from the current one and keeps the files.
    pub async fn switch_branch(&self, account: Uuid, id: Uuid, name: &str, create: bool, discard: bool) -> Result<Value> {
        let project = self.get(account, id).await?;
        let (repo, current) = github(&project)?;
        let name = branch(name)?;
        if name == current {
            return Err(bad("The project is on that branch already"));
        }
        if create {
            let from = match self.connectors.github_tree(account, repo, current).await? {
                Some(_) => current.to_string(),
                None => self.connectors.github_branches(account, repo).await?["default"]
                    .as_str()
                    .unwrap_or("main")
                    .to_string(),
            };
            self.connectors.github_create_branch(account, repo, &name, &from).await?;
        } else {
            if self.connectors.github_tree(account, repo, &name).await?.is_none() {
                return Err(bad("GitHub has no branch with that name"));
            }
            let diff = self.diff(account, &project).await?;
            if diff.count() > 0 && !discard {
                return Err(bad(&format!(
                    "{} files have changes you have not committed. Commit them, or switch and discard them",
                    diff.count()
                )));
            }
        }
        sqlx::query("UPDATE core.code_project SET branch = $3, updated_at = now() WHERE id = $1 AND account_id = $2")
            .bind(id)
            .bind(account)
            .bind(&name)
            .execute(&self.db)
            .await?;
        if !create {
            self.import(account, id).await?;
        }
        Ok(json!({"branch": name, "created": create}))
    }

    /// Opens a pull request from the project's branch into the repository's default branch.
    pub async fn open_pr(&self, account: Uuid, id: Uuid, title: Option<&str>, body: Option<&str>) -> Result<Value> {
        let project = self.get(account, id).await?;
        let (repo, current) = github(&project)?;
        let found = self.connectors.github_branches(account, repo).await?;
        let default = found["default"].as_str().ok_or_else(|| bad("GitHub names no default branch"))?;
        if default == current {
            return Err(bad(&format!("The project is on {default}. Make or switch to another branch first")));
        }
        let diff = self.diff(account, &project).await?;
        if !diff.on_github {
            return Err(bad("This branch is not on GitHub yet. Commit first"));
        }
        if diff.count() > 0 {
            return Err(bad(&format!("{} files have changes you have not committed. Commit them first", diff.count())));
        }
        let title = title
            .map(str::trim)
            .filter(|t| !t.is_empty())
            .map(String::from)
            .unwrap_or_else(|| current.replace(['-', '_', '/'], " "));
        if title.chars().count() > 200 {
            return Err(bad("A title is one to 200 characters"));
        }
        let body = body.unwrap_or_default();
        if body.chars().count() > 10_000 {
            return Err(bad("A description is at most 10,000 characters"));
        }
        self.connectors.github_pull_request(account, repo, current, default, &title, body).await
    }
}
