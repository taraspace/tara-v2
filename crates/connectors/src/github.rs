//! What Code projects kept on GitHub do with a repository: branches, what a branch holds, committing the project's own
//! files to it and opening a pull request. All with the member's own token through GitHub's API, so no machine runs.
use reqwest::Method;
use serde_json::{Value, json};
use sha1::{Digest as _, Sha1};
use tara_db::{Error, Result, StatusCode};
use uuid::Uuid;

use super::{Connectors, upstream, urlencode};

/// The id git gives a file's content, so a file can be compared with the repository's without reading it.
pub fn blob_sha(content: &str) -> String {
    let mut hash = Sha1::new();
    hash.update(format!("blob {}\0", content.len()).as_bytes());
    hash.update(content.as_bytes());
    hash.finalize().iter().map(|byte| format!("{byte:02x}")).collect()
}

/// What a branch holds: its newest commit and every file's path, git id and size.
pub struct Tree {
    pub commit: String,
    pub files: Vec<(String, String, u64)>,
}

impl Connectors {
    /// One call to GitHub's API as the member. A refusal carries GitHub's own words, so the person can act on them.
    async fn github_api(&self, account: Uuid, token: &str, method: Method, path: &str, body: Option<Value>) -> Result<(StatusCode, Value)> {
        let mut request = self
            .client
            .request(method, format!("https://api.github.com/{path}"))
            .bearer_auth(token)
            .header("accept", "application/vnd.github+json")
            .header("user-agent", "tara-connectors");
        if let Some(body) = body {
            request = request.json(&body);
        }
        let response = request.send().await.map_err(upstream)?;
        let status = response.status();
        self.github_checked(account, token, status).await?;
        let body: Value = response.json().await.unwrap_or(Value::Null);
        Ok((status, body))
    }

    fn github_refused(status: StatusCode, body: &Value, what: &str) -> Error {
        let why = body["message"].as_str().unwrap_or("it refused");
        let _ = status;
        Error(StatusCode::BAD_GATEWAY, format!("GitHub would not {what}: {why}"))
    }

    /// A new, empty repository on the member's own account. One of that name that is theirs and still empty is used as it
    /// is, so a push that failed can be tried again; one with anything in it is refused.
    pub async fn github_new_repo(&self, account: Uuid, name: &str, public: bool) -> Result<Value> {
        let token = self.github_token(account).await?;
        let body = json!({"name": name, "private": !public, "auto_init": false, "has_wiki": false});
        let (status, made) = self.github_api(account, &token, Method::POST, "user/repos", Some(body)).await?;
        let found = |repo: &Value| json!({"repo": repo["full_name"], "url": repo["html_url"]});
        if status.is_success() {
            return Ok(found(&made));
        }
        if status != StatusCode::UNPROCESSABLE_ENTITY {
            return Err(Self::github_refused(status, &made, "make that repository"));
        }
        let (_, me) = self.github_api(account, &token, Method::GET, "user", None).await?;
        let login = me["login"].as_str().unwrap_or_default();
        let (status, repo) = self.github_api(account, &token, Method::GET, &format!("repos/{login}/{name}"), None).await?;
        if !status.is_success() {
            return Err(Self::github_refused(StatusCode::UNPROCESSABLE_ENTITY, &made, "make that repository"));
        }
        let (status, branches) = self
            .github_api(account, &token, Method::GET, &format!("repos/{login}/{name}/branches"), None)
            .await?;
        // As private or public as was asked now, or a private project could land in a public repository.
        let same = repo["private"].as_bool() == Some(!public);
        if !status.is_success() || branches.as_array().is_none_or(|all| !all.is_empty()) || !same {
            return Err(Error(
                StatusCode::CONFLICT,
                format!("They already have a repository called {name} on GitHub. Pick another name"),
            ));
        }
        Ok(found(&repo))
    }

    /// The repository's branches (up to 100) and its default one.
    pub async fn github_branches(&self, account: Uuid, repo: &str) -> Result<Value> {
        let token = self.github_token(account).await?;
        let (status, info) = self.github_api(account, &token, Method::GET, &format!("repos/{repo}"), None).await?;
        if !status.is_success() {
            return Err(Self::github_refused(status, &info, "open that repository"));
        }
        let (status, list) = self
            .github_api(account, &token, Method::GET, &format!("repos/{repo}/branches?per_page=100"), None)
            .await?;
        if !status.is_success() {
            return Err(Self::github_refused(status, &list, "list its branches"));
        }
        let names: Vec<&str> = list
            .as_array()
            .map(|all| all.iter().filter_map(|b| b["name"].as_str()).collect())
            .unwrap_or_default();
        Ok(json!({"default": info["default_branch"], "branches": names}))
    }

    /// A branch's newest commit and files; `None` when the branch is not there.
    pub async fn github_tree(&self, account: Uuid, repo: &str, branch: &str) -> Result<Option<Tree>> {
        let token = self.github_token(account).await?;
        let (status, head) = self
            .github_api(
                account,
                &token,
                Method::GET,
                &format!("repos/{repo}/git/ref/heads/{}", branch.split('/').map(urlencode).collect::<Vec<_>>().join("/")),
                None,
            )
            .await?;
        if status == StatusCode::NOT_FOUND || status == StatusCode::CONFLICT {
            return Ok(None);
        }
        if !status.is_success() {
            return Err(Self::github_refused(status, &head, "read that branch"));
        }
        let commit = head["object"]["sha"].as_str().ok_or_else(|| upstream("GitHub sent no commit"))?.to_string();
        let (status, tree) = self
            .github_api(account, &token, Method::GET, &format!("repos/{repo}/git/trees/{commit}?recursive=1"), None)
            .await?;
        if !status.is_success() {
            return Err(Self::github_refused(status, &tree, "list that branch's files"));
        }
        let files = tree["tree"]
            .as_array()
            .map(|all| all.as_slice())
            .unwrap_or_default()
            .iter()
            .filter(|n| n["type"] == "blob")
            .filter_map(|n| Some((n["path"].as_str()?.to_string(), n["sha"].as_str()?.to_string(), n["size"].as_u64().unwrap_or(0))))
            .collect();
        Ok(Some(Tree { commit, files }))
    }

    /// Makes `name` on GitHub from the newest commit of `from`.
    pub async fn github_create_branch(&self, account: Uuid, repo: &str, name: &str, from: &str) -> Result<()> {
        let tree = self
            .github_tree(account, repo, from)
            .await?
            .ok_or_else(|| Error(StatusCode::BAD_REQUEST, format!("There is no branch {from} on GitHub to start from")))?;
        let token = self.github_token(account).await?;
        let (status, body) = self
            .github_api(
                account,
                &token,
                Method::POST,
                &format!("repos/{repo}/git/refs"),
                Some(json!({"ref": format!("refs/heads/{name}"), "sha": tree.commit})),
            )
            .await?;
        if status == StatusCode::UNPROCESSABLE_ENTITY {
            return Err(Error(StatusCode::CONFLICT, format!("A branch called {name} already exists")));
        }
        if !status.is_success() {
            return Err(Self::github_refused(status, &body, "make that branch"));
        }
        Ok(())
    }

    /// One commit on `branch` (made from `from` when it does not exist yet) that writes `upserts` and removes `deletes`.
    /// Returns the new commit's id and address. Nothing is cloned; the content goes straight into GitHub's objects.
    pub async fn github_commit(
        &self,
        account: Uuid,
        repo: &str,
        branch: &str,
        message: &str,
        upserts: &[(String, String)],
        deletes: &[String],
    ) -> Result<Value> {
        let tree = self
            .github_tree(account, repo, branch)
            .await?
            .ok_or_else(|| Error(StatusCode::BAD_REQUEST, format!("There is no branch {branch} on GitHub yet")))?;
        let token = self.github_token(account).await?;
        let mut entries: Vec<Value> = Vec::new();
        for (path, content) in upserts {
            let (status, blob) = self
                .github_api(
                    account,
                    &token,
                    Method::POST,
                    &format!("repos/{repo}/git/blobs"),
                    Some(json!({"content": content, "encoding": "utf-8"})),
                )
                .await?;
            if !status.is_success() {
                return Err(Self::github_refused(status, &blob, "take a file"));
            }
            entries.push(json!({"path": path, "mode": "100644", "type": "blob", "sha": blob["sha"]}));
        }
        for path in deletes {
            entries.push(json!({"path": path, "mode": "100644", "type": "blob", "sha": Value::Null}));
        }
        let (status, base) = self
            .github_api(account, &token, Method::GET, &format!("repos/{repo}/git/commits/{}", tree.commit), None)
            .await?;
        if !status.is_success() {
            return Err(Self::github_refused(status, &base, "read that branch"));
        }
        let (status, made) = self
            .github_api(
                account,
                &token,
                Method::POST,
                &format!("repos/{repo}/git/trees"),
                Some(json!({"base_tree": base["tree"]["sha"], "tree": entries})),
            )
            .await?;
        if !status.is_success() {
            return Err(Self::github_refused(status, &made, "build the commit"));
        }
        let (status, commit) = self
            .github_api(
                account,
                &token,
                Method::POST,
                &format!("repos/{repo}/git/commits"),
                Some(json!({"message": message, "tree": made["sha"], "parents": [tree.commit], "author": {"name": "Tara", "email": "tara@users.noreply.github.com"}})),
            )
            .await?;
        if !status.is_success() {
            return Err(Self::github_refused(status, &commit, "make the commit"));
        }
        let ref_path = branch.split('/').map(urlencode).collect::<Vec<_>>().join("/");
        let (status, moved) = self
            .github_api(
                account,
                &token,
                Method::PATCH,
                &format!("repos/{repo}/git/refs/heads/{ref_path}"),
                Some(json!({"sha": commit["sha"], "force": false})),
            )
            .await?;
        if !status.is_success() {
            let why = if status == StatusCode::UNPROCESSABLE_ENTITY {
                "the branch moved while committing. Pull, then commit again".to_string()
            } else {
                moved["message"].as_str().unwrap_or("it refused").to_string()
            };
            return Err(Error(StatusCode::CONFLICT, format!("GitHub would not take the commit: {why}")));
        }
        Ok(json!({"sha": commit["sha"], "url": commit["html_url"]}))
    }

    /// Opens a pull request from `head` into `base`, or gives back the one already open for that branch.
    pub async fn github_pull_request(&self, account: Uuid, repo: &str, head: &str, base: &str, title: &str, body: &str) -> Result<Value> {
        let token = self.github_token(account).await?;
        let (status, made) = self
            .github_api(
                account,
                &token,
                Method::POST,
                &format!("repos/{repo}/pulls"),
                Some(json!({"title": title, "head": head, "base": base, "body": body})),
            )
            .await?;
        if status.is_success() {
            return Ok(json!({"url": made["html_url"], "number": made["number"], "existing": false}));
        }
        if status == StatusCode::UNPROCESSABLE_ENTITY {
            let owner = repo.split('/').next().unwrap_or_default();
            let (found, open) = self
                .github_api(
                    account,
                    &token,
                    Method::GET,
                    &format!("repos/{repo}/pulls?state=open&head={}%3A{}", urlencode(owner), urlencode(head)),
                    None,
                )
                .await?;
            if let Some(pr) = found.is_success().then(|| open.as_array().and_then(|all| all.first())).flatten() {
                return Ok(json!({"url": pr["html_url"], "number": pr["number"], "existing": true}));
            }
            let why = made["errors"][0]["message"].as_str().or(made["message"].as_str()).unwrap_or("it refused");
            return Err(Error(StatusCode::BAD_REQUEST, format!("GitHub would not open the pull request: {why}")));
        }
        Err(Self::github_refused(status, &made, "open the pull request"))
    }
}

#[cfg(test)]
mod tests {
    use super::blob_sha;

    #[test]
    fn matches_git() {
        // `printf 'hello\n' | git hash-object --stdin`
        assert_eq!(blob_sha("hello\n"), "ce013625030ba8dba906f756967f9e9ca394464a");
        assert_eq!(blob_sha(""), "e69de29bb2d1d6434b8b29ae775ad8c2e48c5391");
    }
}
