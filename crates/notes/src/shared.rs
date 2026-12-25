//! Shared notes: a note a team owns, so `account_id` is the team. Several members and Tara change one, so every change
//! names the version it was made from. A change from an old copy is refused with the current note, and nothing is lost:
//! the text a version held is kept as a version before the next one is written.
use serde::Serialize;
use sqlx::{PgConnection, Postgres, Row as _, Transaction, postgres::PgRow};
use tara_db::{Error, Result, StatusCode, bad};
use uuid::Uuid;

use crate::{Notes, PAGE, PREVIEW, body, missing, title};

/// New shared notes one team may make in a day.
pub const SHARED_PER_DAY: i64 = 300;
/// Versions one list shows.
const VERSIONS: i64 = 50;
const MAX_ONCE: usize = 200;

/// A shared note in full. `by` is the member who made the last change, unless Tara did (`by_tara`).
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SharedNote {
    pub id: Uuid,
    pub title: String,
    pub markdown: String,
    pub archived: bool,
    pub updated_at: String,
    pub version: i32,
    pub by: Option<Uuid>,
    pub by_tara: bool,
}

/// A shared note in a list: how it starts, not all of it.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SharedSummary {
    pub id: Uuid,
    pub title: String,
    pub preview: String,
    pub archived: bool,
    pub updated_at: String,
    pub version: i32,
    pub by: Option<Uuid>,
    pub by_tara: bool,
}

/// What a change came to: saved (the note now, which may be the same one when nothing differed), or refused because
/// the copy it was made from is old (the note as it is now).
#[derive(Debug)]
pub enum Changed {
    Saved(SharedNote),
    Stale(SharedNote),
}

/// One version of a shared note. `markdown` is only there when one version is read in full.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Version {
    pub version: i32,
    pub title: String,
    pub by: Option<Uuid>,
    pub by_tara: bool,
    pub at: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub markdown: Option<String>,
}

fn stamp(column: &str) -> String {
    format!("to_char({column} AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"')")
}

fn note(row: &PgRow) -> SharedNote {
    SharedNote {
        id: row.get("id"),
        title: row.get("title"),
        markdown: row.get("body"),
        archived: row.get("archived"),
        updated_at: row.get("updated"),
        version: row.get("version"),
        by: row.get("changed_by"),
        by_tara: row.get("by_tara"),
    }
}

/// The note as it is now, in `team`, or a 404. `lock` takes the row until the transaction ends.
async fn load(conn: &mut PgConnection, team: Uuid, id: Uuid, lock: bool) -> Result<SharedNote> {
    let sql = format!(
        "SELECT id, title, body, archived, version, changed_by, by_tara, {} AS updated FROM core.note
         WHERE id = $1 AND account_id = $2{}",
        stamp("updated_at"),
        if lock { " FOR UPDATE" } else { "" }
    );
    let row = sqlx::query(&sql).bind(id).bind(team).fetch_optional(conn).await?;
    Ok(note(&row.ok_or_else(missing)?))
}

/// Keeps what the note says now as its own version, then writes the new text as the next one.
async fn advance(conn: &mut PgConnection, team: Uuid, id: Uuid, who: Uuid, by_tara: bool, next: &SharedNote) -> Result<()> {
    sqlx::query(
        "INSERT INTO core.note_version (note_id, version, title, body, changed_by, by_tara, created_at)
         SELECT id, version, title, body, changed_by, by_tara, updated_at FROM core.note WHERE id = $1 AND account_id = $2",
    )
    .bind(id)
    .bind(team)
    .execute(&mut *conn)
    .await?;
    sqlx::query(
        "UPDATE core.note SET title = $3, body = $4, archived = $5, version = version + 1,
                changed_by = $6, by_tara = $7, updated_at = now()
         WHERE id = $1 AND account_id = $2",
    )
    .bind(id)
    .bind(team)
    .bind(&next.title)
    .bind(&next.markdown)
    .bind(next.archived)
    .bind(who)
    .bind(by_tara)
    .execute(conn)
    .await?;
    Ok(())
}

fn once_ok(once: &str) -> Result<()> {
    if once.is_empty() || once.chars().count() > MAX_ONCE {
        return Err(bad("A request key is 1 to 200 characters"));
    }
    Ok(())
}

impl Notes {
    /// The team's shared notes, newest change first. Every word of `query` must be in the title or the text.
    pub async fn list_shared(&self, team: Uuid, query: &str, archived: bool) -> Result<Vec<SharedSummary>> {
        let words: Vec<String> = query.split_whitespace().take(8).map(str::to_lowercase).collect();
        let sql = format!(
            "SELECT id, title, left(body, {PREVIEW}) AS preview, archived, version, changed_by, by_tara, {} AS updated
             FROM core.note n
             WHERE account_id = $1 AND archived = $2
               AND NOT EXISTS (SELECT 1 FROM unnest($3::text[]) AS word
                               WHERE strpos(lower(n.title || ' ' || n.body), word) = 0)
             ORDER BY n.updated_at DESC, id LIMIT {PAGE}",
            stamp("updated_at")
        );
        let rows = sqlx::query(&sql).bind(team).bind(archived).bind(words).fetch_all(&self.db).await?;
        Ok(rows
            .iter()
            .map(|row| SharedSummary {
                id: row.get("id"),
                title: row.get("title"),
                preview: row.get("preview"),
                archived: row.get("archived"),
                updated_at: row.get("updated"),
                version: row.get("version"),
                by: row.get("changed_by"),
                by_tara: row.get("by_tara"),
            })
            .collect())
    }

    pub async fn read_shared(&self, team: Uuid, id: Uuid) -> Result<SharedNote> {
        let mut conn = self.db.acquire().await?;
        load(&mut conn, team, id, false).await
    }

    /// A new shared note, made by `who` (or by Tara). The same `once` in the same team gives the note made the first time.
    pub async fn write_shared(&self, team: Uuid, who: Uuid, by_tara: bool, heading: &str, markdown: &str, once: &str) -> Result<SharedNote> {
        let heading = title(heading)?;
        body(markdown)?;
        once_ok(once)?;
        let mut tx = self.db.begin().await?;
        // One write at a time per team, so the daily count holds and `once` is never taken twice.
        sqlx::query("SELECT 1 FROM core.account WHERE id = $1 FOR UPDATE")
            .bind(team)
            .execute(&mut *tx)
            .await?;
        let made: Option<Uuid> = sqlx::query_scalar("SELECT id FROM core.note WHERE account_id = $1 AND once = $2")
            .bind(team)
            .bind(once)
            .fetch_optional(&mut *tx)
            .await?;
        if let Some(id) = made {
            return load(&mut tx, team, id, false).await;
        }
        let today: i64 = sqlx::query_scalar("SELECT count(*) FROM core.note WHERE account_id = $1 AND created_at > now() - interval '1 day'")
            .bind(team)
            .fetch_one(&mut *tx)
            .await?;
        if today >= SHARED_PER_DAY {
            return Err(Error(StatusCode::TOO_MANY_REQUESTS, "That is enough new notes for one day".into()));
        }
        let id = Uuid::new_v4();
        sqlx::query("INSERT INTO core.note (id, account_id, title, body, once, changed_by, by_tara) VALUES ($1, $2, $3, $4, $5, $6, $7)")
            .bind(id)
            .bind(team)
            .bind(heading)
            .bind(markdown)
            .bind(once)
            .bind(who)
            .bind(by_tara)
            .execute(&mut *tx)
            .await?;
        let made = load(&mut tx, team, id, false).await?;
        tx.commit().await?;
        Ok(made)
    }

    /// A change made from `version`. Only what is given changes; a change that changes nothing keeps the version.
    /// Use `change_shared_in` when something else must be written in the same transaction.
    #[allow(clippy::too_many_arguments)]
    pub async fn change_shared(
        &self,
        team: Uuid,
        who: Uuid,
        by_tara: bool,
        id: Uuid,
        version: i32,
        title: Option<&str>,
        markdown: Option<&str>,
        archived: Option<bool>,
    ) -> Result<Changed> {
        let mut tx = self.db.begin().await?;
        let changed = self
            .change_shared_in(&mut tx, team, who, by_tara, id, version, title, markdown, archived)
            .await?;
        tx.commit().await?;
        Ok(changed)
    }

    /// `change_shared`, inside the caller's transaction. The row stays locked until that commits.
    #[allow(clippy::too_many_arguments)]
    pub async fn change_shared_in(
        &self,
        tx: &mut Transaction<'_, Postgres>,
        team: Uuid,
        who: Uuid,
        by_tara: bool,
        id: Uuid,
        version: i32,
        title: Option<&str>,
        markdown: Option<&str>,
        archived: Option<bool>,
    ) -> Result<Changed> {
        let current = load(&mut *tx, team, id, true).await?;
        if current.version != version {
            return Ok(Changed::Stale(current));
        }
        let next = SharedNote {
            title: title.map(crate::title).transpose()?.unwrap_or_else(|| current.title.clone()),
            markdown: match markdown {
                Some(text) => {
                    body(text)?;
                    text.to_owned()
                }
                None => current.markdown.clone(),
            },
            archived: archived.unwrap_or(current.archived),
            ..current.clone()
        };
        if next.title == current.title && next.markdown == current.markdown && next.archived == current.archived {
            return Ok(Changed::Saved(current));
        }
        advance(&mut *tx, team, id, who, by_tara, &next).await?;
        Ok(Changed::Saved(load(&mut *tx, team, id, false).await?))
    }

    /// The versions of a shared note, newest first: the current one and the ones before it.
    pub async fn versions(&self, team: Uuid, id: Uuid) -> Result<Vec<Version>> {
        let mut conn = self.db.acquire().await?;
        let current = load(&mut conn, team, id, false).await?;
        let sql = format!(
            "SELECT version, title, changed_by, by_tara, {} AS at FROM core.note_version
             WHERE note_id = $1 ORDER BY version DESC LIMIT {VERSIONS}",
            stamp("created_at")
        );
        let rows = sqlx::query(&sql).bind(id).fetch_all(&mut *conn).await?;
        let mut all = vec![version_of(&current, None)];
        all.extend(rows.iter().map(|row| Version {
            version: row.get("version"),
            title: row.get("title"),
            by: row.get("changed_by"),
            by_tara: row.get("by_tara"),
            at: row.get("at"),
            markdown: None,
        }));
        all.truncate(VERSIONS as usize);
        Ok(all)
    }

    /// One version in full. `n` is the current one or an older one.
    pub async fn version(&self, team: Uuid, id: Uuid, n: i32) -> Result<Version> {
        let mut conn = self.db.acquire().await?;
        let current = load(&mut conn, team, id, false).await?;
        if n == current.version {
            return Ok(version_of(&current, Some(current.markdown.clone())));
        }
        let sql = format!(
            "SELECT version, title, body, changed_by, by_tara, {} AS at FROM core.note_version WHERE note_id = $1 AND version = $2",
            stamp("created_at")
        );
        let row = sqlx::query(&sql).bind(id).bind(n).fetch_optional(&mut *conn).await?.ok_or_else(no_version)?;
        Ok(Version {
            version: row.get("version"),
            title: row.get("title"),
            by: row.get("changed_by"),
            by_tara: row.get("by_tara"),
            at: row.get("at"),
            markdown: Some(row.get("body")),
        })
    }

    /// Brings an old version's text back as a new version. History is never rewritten. `version` is the current one the
    /// person saw; a different current one is refused with the note as it is now.
    pub async fn restore(&self, team: Uuid, who: Uuid, id: Uuid, version: i32, from: i32) -> Result<Changed> {
        let mut tx = self.db.begin().await?;
        let changed = self.restore_in(&mut tx, team, who, id, version, from).await?;
        tx.commit().await?;
        Ok(changed)
    }

    /// `restore`, inside the caller's transaction.
    pub async fn restore_in(&self, tx: &mut Transaction<'_, Postgres>, team: Uuid, who: Uuid, id: Uuid, version: i32, from: i32) -> Result<Changed> {
        let current = load(&mut *tx, team, id, true).await?;
        if current.version != version {
            return Ok(Changed::Stale(current));
        }
        if from == current.version {
            return Ok(Changed::Saved(current));
        }
        let old: Option<PgRow> = sqlx::query("SELECT title, body FROM core.note_version WHERE note_id = $1 AND version = $2")
            .bind(id)
            .bind(from)
            .fetch_optional(&mut **tx)
            .await?;
        let old = old.ok_or_else(no_version)?;
        let next = SharedNote {
            title: old.get("title"),
            markdown: old.get("body"),
            by: Some(who),
            by_tara: false,
            ..current.clone()
        };
        advance(&mut *tx, team, id, who, false, &next).await?;
        Ok(Changed::Saved(load(&mut *tx, team, id, false).await?))
    }
}

fn version_of(note: &SharedNote, markdown: Option<String>) -> Version {
    Version {
        version: note.version,
        title: note.title.clone(),
        by: note.by,
        by_tara: note.by_tara,
        at: note.updated_at.clone(),
        markdown,
    }
}

fn no_version() -> Error {
    Error(StatusCode::NOT_FOUND, "There is no such version".into())
}
