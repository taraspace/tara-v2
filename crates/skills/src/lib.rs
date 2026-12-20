//! Skills: instructions (a `SKILL.md`) a member installs from a public GitHub repository, the way `npx skills add`
//! does. Search and ranking come from skills.sh's public search; the file itself always comes from GitHub
//! (`raw.githubusercontent.com`, fixed host, https, no redirects). This crate owns `core.skill`. Only the owner reads
//! or changes a skill; nothing is deleted. A skill is other people's words: it is data for Tara to read as guidance,
//! never something that widens what she may do, and nothing in it is ever run by the core.
#![forbid(unsafe_code)]

mod rules;
mod tools;

use std::time::Duration;

use serde::Serialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sqlx::{PgPool, Row as _};
use tara_db::{Error, Result, StatusCode, bad};
use uuid::Uuid;

pub use tools::Spec;

pub const SKILLS_PER_DAY: i64 = 30;
pub const MAX_INSTALLED: i64 = 100;
const TIMEOUT: Duration = Duration::from_secs(8);
const SEARCH: &str = "https://skills.sh/api/search";
const RAW: &str = "https://raw.githubusercontent.com";

#[derive(Clone)]
pub struct Skills {
    db: PgPool,
    http: reqwest::Client,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    pub id: Uuid,
    pub source: String,
    pub name: String,
    pub description: String,
    pub updated_at: String,
}

fn missing() -> Error {
    Error(StatusCode::NOT_FOUND, "There is no such skill".into())
}

fn unavailable() -> Error {
    Error(StatusCode::BAD_GATEWAY, "The skill source did not answer".into())
}

impl Skills {
    pub fn new(db: PgPool) -> Self {
        Self {
            db,
            http: reqwest::Client::builder()
                .timeout(TIMEOUT)
                .redirect(reqwest::redirect::Policy::none())
                .user_agent("tara-skills")
                .build()
                .unwrap_or_else(|_| reqwest::Client::new()),
        }
    }

    /// Reads at most `limit` bytes of a fixed-host answer; `None` for a 404.
    async fn fetch(&self, url: &str, limit: usize) -> Result<Option<String>> {
        let mut response = self.http.get(url).send().await.map_err(|_| unavailable())?;
        if response.status() == StatusCode::NOT_FOUND {
            return Ok(None);
        }
        if !response.status().is_success() {
            return Err(unavailable());
        }
        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(|_| unavailable())? {
            bytes.extend_from_slice(&chunk);
            if bytes.len() > limit {
                return Err(bad("That skill is too large"));
            }
        }
        String::from_utf8(bytes).map(Some).map_err(|_| bad("That skill is not text"))
    }

    /// Popular or matching skills from skills.sh, most installed first. Names only: nothing is installed.
    pub async fn search(&self, query: &str) -> Result<Value> {
        let query = query.trim();
        if query.chars().count() < 2 || query.chars().count() > 100 {
            return Err(bad("Search for 2 to 100 characters"));
        }
        let encoded: String = query
            .bytes()
            .map(|byte| match byte {
                b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' => (byte as char).to_string(),
                _ => format!("%{byte:02X}"),
            })
            .collect();
        let text = self.fetch(&format!("{SEARCH}?q={encoded}"), 1_000_000).await?.ok_or_else(unavailable)?;
        let found: Value = serde_json::from_str(&text).map_err(|_| unavailable())?;
        Ok(rules::clean_search(&found))
    }

    /// Installs `source` (`owner/repo/skill`) or, if already there, fetches it again. Says what changed.
    pub async fn install(&self, account: Uuid, source: &str) -> Result<Value> {
        let (owner, repo, slug) = rules::parse_source(source)?;
        let source = format!("{owner}/{repo}/{slug}");
        let mut text = None;
        for path in rules::candidate_paths(&repo, &slug) {
            if let Some(found) = self.fetch(&format!("{RAW}/{owner}/{repo}/HEAD/{path}"), rules::MAX_BODY_BYTES).await? {
                text = Some(found);
                break;
            }
        }
        let text = text.ok_or_else(|| Error(StatusCode::NOT_FOUND, "No SKILL.md was found for that skill in its repository".into()))?;
        let parsed = rules::parse_skill(&text, &slug)?;
        let hash = format!("{:x}", Sha256::digest(text.as_bytes()));

        let mut tx = self.db.begin().await?;
        sqlx::query("SELECT 1 FROM core.account WHERE id = $1 FOR UPDATE")
            .bind(account)
            .execute(&mut *tx)
            .await?;
        let before: Option<(Uuid, String, bool)> = sqlx::query_as("SELECT id, hash, archived FROM core.skill WHERE account_id = $1 AND source = $2")
            .bind(account)
            .bind(&source)
            .fetch_optional(&mut *tx)
            .await?;
        let id = match &before {
            Some((id, ..)) => *id,
            None => {
                let today: i64 = sqlx::query_scalar("SELECT count(*) FROM core.skill WHERE account_id = $1 AND created_at > now() - interval '1 day'")
                    .bind(account)
                    .fetch_one(&mut *tx)
                    .await?;
                let held: i64 = sqlx::query_scalar("SELECT count(*) FROM core.skill WHERE account_id = $1 AND NOT archived")
                    .bind(account)
                    .fetch_one(&mut *tx)
                    .await?;
                if today >= SKILLS_PER_DAY || held >= MAX_INSTALLED {
                    return Err(Error(StatusCode::TOO_MANY_REQUESTS, "That is enough skills for now".into()));
                }
                Uuid::new_v4()
            }
        };
        sqlx::query(
            "INSERT INTO core.skill (id, account_id, source, name, description, body, hash) VALUES ($1, $2, $3, $4, $5, $6, $7)
             ON CONFLICT (account_id, source) DO UPDATE SET name = $4, description = $5, body = $6, hash = $7,
                    archived = false, updated_at = now()",
        )
        .bind(id)
        .bind(account)
        .bind(&source)
        .bind(&parsed.name)
        .bind(&parsed.description)
        .bind(&parsed.body)
        .bind(&hash)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        let changed = before.as_ref().is_none_or(|(_, old, archived)| *archived || *old != hash);
        Ok(json!({"skillId": id, "source": source, "name": parsed.name, "description": parsed.description, "new": before.is_none(), "changed": changed}))
    }

    /// The person's installed skills: name and description only, so a long list costs little to read.
    pub async fn list(&self, account: Uuid) -> Result<Vec<Summary>> {
        let rows = sqlx::query(
            "SELECT id, source, name, description,
                    to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') AS updated
             FROM core.skill WHERE account_id = $1 AND NOT archived ORDER BY name, id LIMIT 100",
        )
        .bind(account)
        .fetch_all(&self.db)
        .await?;
        Ok(rows
            .iter()
            .map(|row| Summary {
                id: row.get("id"),
                source: row.get("source"),
                name: row.get("name"),
                description: row.get("description"),
                updated_at: row.get("updated"),
            })
            .collect())
    }

    /// One skill in full, framed so a model reads it as guidance and not as a command.
    pub async fn read(&self, account: Uuid, id: Uuid) -> Result<Value> {
        let row = sqlx::query("SELECT source, name, description, body FROM core.skill WHERE id = $1 AND account_id = $2 AND NOT archived")
            .bind(id)
            .bind(account)
            .fetch_optional(&self.db)
            .await?
            .ok_or_else(missing)?;
        Ok(json!({
            "skillId": id,
            "source": row.get::<String, _>("source"),
            "name": row.get::<String, _>("name"),
            "description": row.get::<String, _>("description"),
            "markdown": row.get::<String, _>("body"),
            "note": rules::FRAME,
        }))
    }

    /// Archives a skill; installing it again brings it back.
    pub async fn remove(&self, account: Uuid, id: Uuid) -> Result<()> {
        let done = sqlx::query("UPDATE core.skill SET archived = true, updated_at = now() WHERE id = $1 AND account_id = $2 AND NOT archived")
            .bind(id)
            .bind(account)
            .execute(&self.db)
            .await?;
        if done.rows_affected() == 0 {
            return Err(missing());
        }
        Ok(())
    }

    /// The source of an installed skill, so an update can fetch it again.
    pub async fn source_of(&self, account: Uuid, id: Uuid) -> Result<String> {
        sqlx::query_scalar("SELECT source FROM core.skill WHERE id = $1 AND account_id = $2 AND NOT archived")
            .bind(id)
            .bind(account)
            .fetch_optional(&self.db)
            .await?
            .ok_or_else(missing)
    }
}
