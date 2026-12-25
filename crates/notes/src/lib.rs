//! Notes: a person's own writing, and what Tara writes for them, such as the report at the end of a research job.
//! This crate owns `core.note`. Only the owner reads or changes a note; nothing is deleted.
#![forbid(unsafe_code)]

mod shared;
mod tools;

pub use shared::{Changed, SHARED_PER_DAY, SharedNote, SharedSummary, Version};

use serde::{Deserialize, Serialize};
use sqlx::{PgPool, Row as _, postgres::PgRow};
use tara_db::{Error, Result, StatusCode, bad};
use uuid::Uuid;

pub use tools::Spec;

pub const MAX_TITLE: usize = 120;
pub const MAX_BODY: usize = 40_000;
pub const NOTES_PER_DAY: i64 = 100;
const PAGE: i64 = 100;
const PREVIEW: i32 = 160;

const UPDATED: &str = "to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') AS updated";

#[derive(Clone)]
pub struct Notes {
    db: PgPool,
}

/// A note in a list: how it starts, not all of it.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    pub id: Uuid,
    pub title: String,
    pub preview: String,
    pub archived: bool,
    pub updated_at: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Note {
    pub id: Uuid,
    pub title: String,
    pub markdown: String,
    pub archived: bool,
    pub updated_at: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Change {
    pub note_id: Uuid,
    pub title: Option<String>,
    pub markdown: Option<String>,
    pub archived: Option<bool>,
}

fn title(text: &str) -> Result<String> {
    let text = text.trim();
    if text.is_empty() || text.chars().count() > MAX_TITLE || text.chars().any(char::is_control) {
        return Err(bad("A title is one line of 1 to 120 characters"));
    }
    Ok(text.into())
}

fn body(text: &str) -> Result<()> {
    if text.chars().count() > MAX_BODY || text.contains('\0') {
        return Err(bad("A note holds at most 40,000 characters"));
    }
    Ok(())
}

/// The same answer for a note that is not there and one that is someone else's.
fn missing() -> Error {
    Error(StatusCode::NOT_FOUND, "There is no such note".into())
}

impl Notes {
    pub fn new(db: PgPool) -> Self {
        Self { db }
    }

    /// The person's notes, newest change first. Every word of `query` must be in the title or the text.
    pub async fn list(&self, account: Uuid, query: &str, archived: bool) -> Result<Vec<Summary>> {
        let words: Vec<String> = query.split_whitespace().take(8).map(str::to_lowercase).collect();
        let sql = format!(
            "SELECT id, title, left(body, {PREVIEW}) AS preview, archived, {UPDATED} FROM core.note n
             WHERE account_id = $1 AND archived = $2
               AND NOT EXISTS (SELECT 1 FROM unnest($3::text[]) AS word
                               WHERE strpos(lower(n.title || ' ' || n.body), word) = 0)
             ORDER BY n.updated_at DESC, id LIMIT {PAGE}"
        );
        let rows = sqlx::query(&sql).bind(account).bind(archived).bind(words).fetch_all(&self.db).await?;
        Ok(rows
            .iter()
            .map(|row| Summary {
                id: row.get("id"),
                title: row.get("title"),
                preview: row.get("preview"),
                archived: row.get("archived"),
                updated_at: row.get("updated"),
            })
            .collect())
    }

    pub async fn read(&self, account: Uuid, id: Uuid) -> Result<Note> {
        let sql = format!("SELECT id, title, body, archived, {UPDATED} FROM core.note WHERE id = $1 AND account_id = $2");
        let row: Option<PgRow> = sqlx::query(&sql).bind(id).bind(account).fetch_optional(&self.db).await?;
        let row = row.ok_or_else(missing)?;
        Ok(Note {
            id: row.get("id"),
            title: row.get("title"),
            markdown: row.get("body"),
            archived: row.get("archived"),
            updated_at: row.get("updated"),
        })
    }

    /// A new note. The same `once` again gives the note made the first time.
    pub async fn write(&self, account: Uuid, heading: &str, markdown: &str, once: &str) -> Result<Uuid> {
        let heading = title(heading)?;
        body(markdown)?;
        let mut tx = self.db.begin().await?;
        // One at a time per person, so the daily count holds.
        sqlx::query("SELECT 1 FROM core.account WHERE id = $1 FOR UPDATE")
            .bind(account)
            .execute(&mut *tx)
            .await?;
        let made: Option<Uuid> = sqlx::query_scalar("SELECT id FROM core.note WHERE account_id = $1 AND once = $2")
            .bind(account)
            .bind(once)
            .fetch_optional(&mut *tx)
            .await?;
        if let Some(id) = made {
            return Ok(id);
        }
        let today: i64 = sqlx::query_scalar("SELECT count(*) FROM core.note WHERE account_id = $1 AND created_at > now() - interval '1 day'")
            .bind(account)
            .fetch_one(&mut *tx)
            .await?;
        if today >= NOTES_PER_DAY {
            return Err(Error(StatusCode::TOO_MANY_REQUESTS, "That is enough new notes for one day".into()));
        }
        let id = Uuid::new_v4();
        sqlx::query("INSERT INTO core.note (id, account_id, title, body, once) VALUES ($1, $2, $3, $4, $5)")
            .bind(id)
            .bind(account)
            .bind(heading)
            .bind(markdown)
            .bind(once)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(id)
    }

    /// Only what is given changes. Says whether the note is archived now.
    pub async fn change(&self, account: Uuid, change: Change) -> Result<bool> {
        let heading = change.title.as_deref().map(title).transpose()?;
        if let Some(markdown) = &change.markdown {
            body(markdown)?;
        }
        let archived: Option<bool> = sqlx::query_scalar(
            "UPDATE core.note SET title = coalesce($3, title), body = coalesce($4, body),
                    archived = coalesce($5, archived), updated_at = now()
             WHERE id = $1 AND account_id = $2 RETURNING archived",
        )
        .bind(change.note_id)
        .bind(account)
        .bind(heading)
        .bind(change.markdown)
        .bind(change.archived)
        .fetch_optional(&self.db)
        .await?;
        archived.ok_or_else(missing)
    }
}
