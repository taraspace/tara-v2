//! A person's own files: text they and Tara read and edit with no machine running (a machine only runs and previews
//! them; GitHub, when used, is where history lives). This crate owns `core.file` and the amount each account may
//! keep. A file hangs off a root, only an id here (a code project is one): whoever calls this (the Code app) has
//! already shown that the root is the account's.
//!
//! Text only, no build output and no `.git`. Nothing here is logged but ids and sizes.
#![forbid(unsafe_code)]

use serde::Serialize;
use sqlx::{PgPool, Row as _};
use tara_db::{Error, Result, StatusCode, bad};
use uuid::Uuid;

/// One file, in bytes.
pub const MAX_FILE: usize = 1024 * 1024;
/// Files under one root.
pub const MAX_FILES: i64 = 500;
/// Everything one account keeps, under all its roots.
pub const ACCOUNT_BYTES: i64 = 100 * 1024 * 1024;
/// What can be made again from the files, so it is not kept.
pub const SKIP: [&str; 10] = [
    ".git",
    "node_modules",
    ".next",
    "dist",
    "build",
    "target",
    ".venv",
    "__pycache__",
    ".turbo",
    ".cache",
];

#[derive(Clone)]
pub struct Files {
    db: PgPool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub path: String,
    pub bytes: i32,
    pub updated_at: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct File {
    pub path: String,
    pub content: String,
    pub bytes: i32,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Usage {
    pub bytes: i64,
    pub limit: i64,
    pub files: i64,
}

fn missing() -> Error {
    Error(StatusCode::NOT_FOUND, "There is no such file".into())
}

fn too_much(what: &str) -> Error {
    Error(StatusCode::PAYLOAD_TOO_LARGE, what.into())
}

/// A path inside the root: relative, `/` between names, no `..`, nothing that can be made again.
pub fn check_path(path: &str) -> Result<String> {
    let path = path.trim().trim_start_matches("./");
    let bad_path = || bad("A path is relative, up to 200 characters, with no .. and no node_modules, build output or .git");
    if path.is_empty() || path.len() > 200 || path.starts_with('/') || path.ends_with('/') || path.contains('\\') || path.chars().any(char::is_control) {
        return Err(bad_path());
    }
    for part in path.split('/') {
        if part.is_empty() || part == "." || part == ".." || SKIP.contains(&part) {
            return Err(bad_path());
        }
        // Real environment files hold secrets: they live in the vault, never in a project's files (so never in a commit).
        let env = part == ".env" || (part.starts_with(".env.") && ![".env.example", ".env.sample", ".env.template"].contains(&part));
        if env {
            return Err(bad("Keep secrets in the project's Environment, not in a file: .env files are not stored"));
        }
    }
    Ok(path.into())
}

/// Text a person can read: nothing that is not valid text and no NUL.
pub fn check_text(content: &str) -> Result<()> {
    if content.len() > MAX_FILE {
        return Err(too_much("A file is at most 1 MB"));
    }
    if content.contains('\0') {
        return Err(bad("Only text files are kept here"));
    }
    Ok(())
}

impl Files {
    pub fn new(db: PgPool) -> Self {
        Self { db }
    }

    pub async fn list(&self, account: Uuid, root: Uuid) -> Result<Vec<Entry>> {
        let rows = sqlx::query(
            "SELECT path, bytes, to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS updated_at
             FROM core.file WHERE account_id = $1 AND root_id = $2 ORDER BY path",
        )
        .bind(account)
        .bind(root)
        .fetch_all(&self.db)
        .await?;
        Ok(rows
            .iter()
            .map(|row| Entry {
                path: row.get("path"),
                bytes: row.get("bytes"),
                updated_at: row.get("updated_at"),
            })
            .collect())
    }

    pub async fn read(&self, account: Uuid, root: Uuid, path: &str) -> Result<File> {
        let path = check_path(path)?;
        let row = sqlx::query("SELECT content, bytes FROM core.file WHERE account_id = $1 AND root_id = $2 AND path = $3")
            .bind(account)
            .bind(root)
            .bind(&path)
            .fetch_optional(&self.db)
            .await?
            .ok_or_else(missing)?;
        Ok(File {
            path,
            content: row.get("content"),
            bytes: row.get("bytes"),
        })
    }

    /// Every file, for loading a machine.
    pub async fn all(&self, account: Uuid, root: Uuid) -> Result<Vec<File>> {
        let rows = sqlx::query("SELECT path, content, bytes FROM core.file WHERE account_id = $1 AND root_id = $2 ORDER BY path")
            .bind(account)
            .bind(root)
            .fetch_all(&self.db)
            .await?;
        Ok(rows
            .iter()
            .map(|row| File {
                path: row.get("path"),
                content: row.get("content"),
                bytes: row.get("bytes"),
            })
            .collect())
    }

    /// The files written after `since` (a time as Postgres writes it), or all of them without one.
    pub async fn changed_since(&self, account: Uuid, root: Uuid, since: Option<&str>) -> Result<Vec<File>> {
        let rows = sqlx::query(
            "SELECT path, content, bytes FROM core.file
             WHERE account_id = $1 AND root_id = $2 AND ($3::text IS NULL OR updated_at > $3::timestamptz) ORDER BY path",
        )
        .bind(account)
        .bind(root)
        .bind(since)
        .fetch_all(&self.db)
        .await?;
        Ok(rows
            .iter()
            .map(|row| File {
                path: row.get("path"),
                content: row.get("content"),
                bytes: row.get("bytes"),
            })
            .collect())
    }

    /// Makes or replaces a file.
    pub async fn write(&self, account: Uuid, root: Uuid, path: &str, content: &str) -> Result<Entry> {
        let path = check_path(path)?;
        check_text(content)?;
        let mut tx = self.db.begin().await?;
        lock(&mut tx, account).await?;
        put(&mut tx, account, root, &path, content).await?;
        tx.commit().await?;
        self.entry(account, root, &path).await
    }

    /// Replaces a file only if it still holds `was` (`None`: only if it does not exist), keeping `was` under `keep` in
    /// the same step. `None` back means somebody else wrote first: read again and redo the change on what is there.
    pub async fn swap(&self, account: Uuid, root: Uuid, path: &str, was: Option<&str>, now: &str, keep: Option<&str>) -> Result<Option<Entry>> {
        let path = check_path(path)?;
        check_text(now)?;
        let mut tx = self.db.begin().await?;
        lock(&mut tx, account).await?;
        let there: Option<String> = sqlx::query_scalar("SELECT content FROM core.file WHERE account_id = $1 AND root_id = $2 AND path = $3")
            .bind(account)
            .bind(root)
            .bind(&path)
            .fetch_optional(&mut *tx)
            .await?;
        if there.as_deref() != was {
            return Ok(None);
        }
        if let (Some(keep), Some(was)) = (keep, was) {
            put(&mut tx, account, root, &check_path(keep)?, was).await?;
        }
        put(&mut tx, account, root, &path, now).await?;
        tx.commit().await?;
        self.entry(account, root, &path).await.map(Some)
    }

    /// Changes one place in a file: `old` must be there exactly once.
    pub async fn edit(&self, account: Uuid, root: Uuid, path: &str, old: &str, new: &str) -> Result<Entry> {
        let path = check_path(path)?;
        if old.is_empty() {
            return Err(bad("old is the text to replace; it cannot be empty"));
        }
        let mut tx = self.db.begin().await?;
        lock(&mut tx, account).await?;
        let content: String = sqlx::query_scalar("SELECT content FROM core.file WHERE account_id = $1 AND root_id = $2 AND path = $3 FOR UPDATE")
            .bind(account)
            .bind(root)
            .bind(&path)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or_else(missing)?;
        match content.matches(old).count() {
            0 => return Err(bad("old is not in the file")),
            1 => {}
            _ => return Err(bad("old is in the file more than once; make it longer so it is unique")),
        }
        let changed = content.replacen(old, new, 1);
        check_text(&changed)?;
        put(&mut tx, account, root, &path, &changed).await?;
        tx.commit().await?;
        self.entry(account, root, &path).await
    }

    pub async fn remove(&self, account: Uuid, root: Uuid, path: &str) -> Result<()> {
        let path = check_path(path)?;
        let gone = sqlx::query("DELETE FROM core.file WHERE account_id = $1 AND root_id = $2 AND path = $3")
            .bind(account)
            .bind(root)
            .bind(&path)
            .execute(&self.db)
            .await?
            .rows_affected();
        if gone == 0 {
            return Err(missing());
        }
        Ok(())
    }

    /// Takes in what a machine holds: each of `changed` is written, and a file that is no longer among `seen` (every
    /// file the machine has, changed or not) is removed. All or none, so a machine that is too full changes nothing.
    pub async fn sync(&self, account: Uuid, root: Uuid, changed: &[(String, String)], seen: &[String]) -> Result<()> {
        let mut tx = self.db.begin().await?;
        lock(&mut tx, account).await?;
        sqlx::query("DELETE FROM core.file WHERE account_id = $1 AND root_id = $2 AND NOT (path = ANY($3))")
            .bind(account)
            .bind(root)
            .bind(seen)
            .execute(&mut *tx)
            .await?;
        for (path, content) in changed {
            check_text(content)?;
            put(&mut tx, account, root, &check_path(path)?, content).await?;
        }
        tx.commit().await?;
        Ok(())
    }

    pub async fn usage(&self, account: Uuid) -> Result<Usage> {
        let row = sqlx::query("SELECT coalesce(sum(bytes), 0)::bigint AS bytes, count(*) AS files FROM core.file WHERE account_id = $1")
            .bind(account)
            .fetch_one(&self.db)
            .await?;
        Ok(Usage {
            bytes: row.get("bytes"),
            limit: ACCOUNT_BYTES,
            files: row.get("files"),
        })
    }

    async fn entry(&self, account: Uuid, root: Uuid, path: &str) -> Result<Entry> {
        self.list(account, root).await?.into_iter().find(|entry| entry.path == path).ok_or_else(missing)
    }
}

/// One writer per account at a time, so two writes cannot both pass the limit.
async fn lock(tx: &mut sqlx::Transaction<'_, sqlx::Postgres>, account: Uuid) -> Result<()> {
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended('files:' || $1::text, 0))")
        .bind(account)
        .execute(&mut **tx)
        .await?;
    Ok(())
}

async fn put(tx: &mut sqlx::Transaction<'_, sqlx::Postgres>, account: Uuid, root: Uuid, path: &str, content: &str) -> Result<()> {
    // A file cannot also be a folder: `a` and `a/b` do not live together.
    let parents: Vec<String> = path.match_indices('/').map(|(at, _)| path[..at].to_string()).collect();
    let clash: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM core.file WHERE root_id = $1 AND (path = ANY($2) OR starts_with(path, $3)))")
        .bind(root)
        .bind(&parents)
        .bind(format!("{path}/"))
        .fetch_one(&mut **tx)
        .await?;
    if clash {
        return Err(Error(StatusCode::CONFLICT, "A file and a folder cannot share a name".into()));
    }
    let before: Option<i32> = sqlx::query_scalar("SELECT bytes FROM core.file WHERE root_id = $1 AND path = $2")
        .bind(root)
        .bind(path)
        .fetch_optional(&mut **tx)
        .await?;
    let size = content.len() as i64;
    if before.is_none() {
        let count: i64 = sqlx::query_scalar("SELECT count(*) FROM core.file WHERE root_id = $1")
            .bind(root)
            .fetch_one(&mut **tx)
            .await?;
        if count >= MAX_FILES {
            return Err(too_much("A project or folder keeps at most 500 files"));
        }
    }
    let total: i64 = sqlx::query_scalar("SELECT coalesce(sum(bytes), 0)::bigint FROM core.file WHERE account_id = $1")
        .bind(account)
        .fetch_one(&mut **tx)
        .await?;
    if total - i64::from(before.unwrap_or(0)) + size > ACCOUNT_BYTES {
        return Err(too_much(
            "That is more than the 100 MB of files an account keeps. Remove files you no longer need.",
        ));
    }
    sqlx::query(
        "INSERT INTO core.file (account_id, root_id, path, content, bytes) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (root_id, path) DO UPDATE SET content = EXCLUDED.content, bytes = EXCLUDED.bytes, updated_at = now()",
    )
    .bind(account)
    .bind(root)
    .bind(path)
    .bind(content)
    .bind(size as i32)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paths_stay_inside_the_root() {
        for good in ["src/main.rs", "App.jsx", "./a/b.txt", "a/.env.example", " README.md "] {
            assert!(check_path(good).is_ok(), "{good}");
        }
        assert_eq!(check_path("./a/b.txt").unwrap(), "a/b.txt");
        let long = "a/".repeat(101);
        for bad in [
            "",
            "/etc/passwd",
            "../x",
            "a/../b",
            "a//b",
            "a/",
            "a\\b",
            ".git/config",
            ".env",
            "web/.env.local",
            "web/node_modules/x/index.js",
            "a/./b",
            "x\u{0}y",
            "a\nb",
            long.as_str(),
        ] {
            assert!(check_path(bad).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn only_text_up_to_one_megabyte() {
        assert!(check_text("fn main() {}\r\n").is_ok());
        assert!(check_text("a\0b").is_err());
        assert!(check_text(&"x".repeat(MAX_FILE)).is_ok());
        assert!(check_text(&"x".repeat(MAX_FILE + 1)).is_err());
    }
}
