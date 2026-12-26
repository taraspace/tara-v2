//! Every read and write names the account, so one person's artifacts are never another's.
use serde::Serialize;
use sqlx::{PgConnection, PgPool, Row, postgres::PgRow, types::Json};
use tara_db::{Error, Result, StatusCode, bad};
use uuid::Uuid;

use crate::rules::{self, Files, MAX_ACTIVE, MAX_NOTE_CHARS};

const ISO: &str = "YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"";

#[derive(Debug, Serialize)]
pub struct Summary {
    pub id: Uuid,
    pub title: String,
    pub version: i32,
    pub archived: bool,
    pub updated_at: String,
}

#[derive(Debug, Serialize)]
pub struct Version {
    pub number: i32,
    pub note: String,
    pub by: String,
    pub created_at: String,
}

#[derive(Debug, Serialize)]
pub struct Artifact {
    #[serde(flatten)]
    pub summary: Summary,
    /// The version whose files these are.
    pub shown: i32,
    pub files: Files,
    pub versions: Vec<Version>,
}

fn missing() -> Error {
    Error(StatusCode::NOT_FOUND, "No such artifact".into())
}

fn summary(row: &PgRow) -> Summary {
    Summary {
        id: row.get("id"),
        title: row.get("title"),
        version: row.get("version"),
        archived: row.get("archived"),
        updated_at: row.get("updated_at"),
    }
}

const SUMMARY: &str = "SELECT id, title, version, archived_at IS NOT NULL AS archived, to_char(updated_at AT TIME ZONE 'UTC', $2) AS updated_at
     FROM core.artifact WHERE account_id = $1";

async fn one(db: &mut PgConnection, account: Uuid, id: Uuid) -> Result<Summary> {
    let sql = format!("{SUMMARY} AND id = $3");
    let row = sqlx::query(&sql)
        .bind(account)
        .bind(ISO)
        .bind(id)
        .fetch_optional(db)
        .await?
        .ok_or_else(missing)?;
    Ok(summary(&row))
}

pub async fn list(db: &PgPool, account: Uuid, archived: bool) -> Result<Vec<Summary>> {
    let sql = format!("{SUMMARY} AND (archived_at IS NOT NULL) = $3 ORDER BY artifact.updated_at DESC LIMIT 200");
    let rows = sqlx::query(&sql).bind(account).bind(ISO).bind(archived).fetch_all(db).await?;
    Ok(rows.iter().map(summary).collect())
}

async fn files_of(db: &mut PgConnection, id: Uuid, number: i32) -> Result<Files> {
    let files: Option<Json<Files>> = sqlx::query_scalar("SELECT files FROM core.artifact_version WHERE artifact_id = $1 AND number = $2")
        .bind(id)
        .bind(number)
        .fetch_optional(db)
        .await?;
    files.map(|files| files.0).ok_or_else(|| Error(StatusCode::NOT_FOUND, "No such version".into()))
}

/// One artifact at `number`, or at its current version.
pub async fn read(db: &PgPool, account: Uuid, id: Uuid, number: Option<i32>) -> Result<Artifact> {
    let mut db = db.acquire().await?;
    let summary = one(&mut db, account, id).await?;
    let shown = number.unwrap_or(summary.version);
    let files = files_of(&mut db, id, shown).await?;
    let versions = sqlx::query(
        "SELECT number, note, made_by, to_char(created_at AT TIME ZONE 'UTC', $2) AS created_at
         FROM core.artifact_version WHERE artifact_id = $1 ORDER BY number DESC LIMIT 200",
    )
    .bind(id)
    .bind(ISO)
    .fetch_all(&mut *db)
    .await?
    .iter()
    .map(|row| Version {
        number: row.get("number"),
        note: row.get("note"),
        by: row.get("made_by"),
        created_at: row.get("created_at"),
    })
    .collect();
    Ok(Artifact {
        summary,
        shown,
        files,
        versions,
    })
}

/// Holds this account's artifacts until the transaction ends, so the limit is exact and a repeat is seen.
async fn hold(db: &mut PgConnection, account: Uuid) -> Result<()> {
    sqlx::query("SELECT pg_advisory_xact_lock(7147, hashtext($1))")
        .bind(account.to_string())
        .execute(db)
        .await?;
    Ok(())
}

/// The artifact an earlier try of the same tool call saved.
async fn saved_before(db: &mut PgConnection, account: Uuid, once: Option<&str>) -> Result<Option<Summary>> {
    let Some(once) = once else { return Ok(None) };
    let id: Option<Uuid> = sqlx::query_scalar(
        "SELECT v.artifact_id FROM core.artifact_version v JOIN core.artifact a ON a.id = v.artifact_id
         WHERE v.once = $1 AND a.account_id = $2",
    )
    .bind(once)
    .bind(account)
    .fetch_optional(&mut *db)
    .await?;
    match id {
        Some(id) => Ok(Some(one(db, account, id).await?)),
        None => Ok(None),
    }
}

async fn room(db: &mut PgConnection, account: Uuid) -> Result<()> {
    let active: i64 = sqlx::query_scalar("SELECT count(*) FROM core.artifact WHERE account_id = $1 AND archived_at IS NULL")
        .bind(account)
        .fetch_one(db)
        .await?;
    if active >= MAX_ACTIVE {
        return Err(bad("You have 50 saved artifacts. Archive or delete one first."));
    }
    Ok(())
}

async fn add_version(db: &mut PgConnection, id: Uuid, number: i32, files: &Files, note: &str, by: &str, once: Option<&str>) -> Result<()> {
    let note: String = note.chars().filter(|c| *c != '\0').take(MAX_NOTE_CHARS).collect();
    sqlx::query("INSERT INTO core.artifact_version (artifact_id, number, files, note, made_by, once) VALUES ($1, $2, $3, $4, $5, $6)")
        .bind(id)
        .bind(number)
        .bind(Json(files))
        .bind(note)
        .bind(by)
        .bind(once)
        .execute(db)
        .await?;
    Ok(())
}

/// `once` names the tool call, so running it again makes nothing new.
pub async fn create(db: &PgPool, account: Uuid, title: &str, files: &Files, by: &str, once: Option<&str>) -> Result<Summary> {
    let mut tx = db.begin().await?;
    hold(&mut tx, account).await?;
    if let Some(before) = saved_before(&mut tx, account, once).await? {
        return Ok(before);
    }
    rules::check_files(files).map_err(|why| bad(&why))?;
    let title = rules::clean_title(title).ok_or_else(|| bad("Give the artifact a title."))?;
    room(&mut tx, account).await?;
    let id = Uuid::new_v4();
    sqlx::query("INSERT INTO core.artifact (id, account_id, title) VALUES ($1, $2, $3)")
        .bind(id)
        .bind(account)
        .bind(title)
        .execute(&mut *tx)
        .await?;
    add_version(&mut tx, id, 1, files, "First version", by, once).await?;
    let made = one(&mut tx, account, id).await?;
    tx.commit().await?;
    Ok(made)
}

/// Locks the artifact so two changes at once cannot lose each other's work. `None` when it is archived.
async fn lock(db: &mut PgConnection, account: Uuid, id: Uuid) -> Result<i32> {
    let row = sqlx::query("SELECT version, archived_at IS NOT NULL AS archived FROM core.artifact WHERE id = $1 AND account_id = $2 FOR UPDATE")
        .bind(id)
        .bind(account)
        .fetch_optional(db)
        .await?
        .ok_or_else(missing)?;
    if row.get("archived") {
        return Err(bad("This artifact is archived. Restore it first."));
    }
    Ok(row.get("version"))
}

async fn advance(db: &mut PgConnection, id: Uuid, number: i32) -> Result<()> {
    sqlx::query("UPDATE core.artifact SET version = $2, updated_at = now() WHERE id = $1")
        .bind(id)
        .bind(number)
        .execute(db)
        .await?;
    Ok(())
}

/// Saves what `next` makes of the current files as a new version.
pub async fn change(
    db: &PgPool,
    account: Uuid,
    id: Uuid,
    note: &str,
    by: &str,
    once: Option<&str>,
    next: impl FnOnce(Files) -> std::result::Result<Files, String>,
) -> Result<Summary> {
    let mut tx = db.begin().await?;
    hold(&mut tx, account).await?;
    if let Some(before) = saved_before(&mut tx, account, once).await? {
        return Ok(before);
    }
    let current = lock(&mut tx, account, id).await?;
    let files = next(files_of(&mut tx, id, current).await?).map_err(|why| bad(&why))?;
    rules::check_files(&files).map_err(|why| bad(&why))?;
    add_version(&mut tx, id, current + 1, &files, note, by, once).await?;
    advance(&mut tx, id, current + 1).await?;
    let saved = one(&mut tx, account, id).await?;
    tx.commit().await?;
    Ok(saved)
}

/// Makes an old version current again by copying it forward. The old files are not re-checked: they were saved.
pub async fn revert(db: &PgPool, account: Uuid, id: Uuid, number: i32) -> Result<Summary> {
    let mut tx = db.begin().await?;
    let current = lock(&mut tx, account, id).await?;
    let files = files_of(&mut tx, id, number).await?;
    add_version(&mut tx, id, current + 1, &files, &format!("Restored version {number}"), "user", None).await?;
    advance(&mut tx, id, current + 1).await?;
    let saved = one(&mut tx, account, id).await?;
    tx.commit().await?;
    Ok(saved)
}

pub async fn rename(db: &PgPool, account: Uuid, id: Uuid, title: &str) -> Result<()> {
    let title = rules::clean_title(title).ok_or_else(|| bad("Give the artifact a title."))?;
    let done = sqlx::query("UPDATE core.artifact SET title = $3, updated_at = now() WHERE id = $1 AND account_id = $2")
        .bind(id)
        .bind(account)
        .bind(title)
        .execute(db)
        .await?;
    if done.rows_affected() == 0 {
        return Err(missing());
    }
    Ok(())
}

pub async fn set_archived(db: &PgPool, account: Uuid, id: Uuid, archived: bool) -> Result<()> {
    let mut tx = db.begin().await?;
    hold(&mut tx, account).await?;
    if one(&mut tx, account, id).await?.archived == archived {
        return Ok(());
    }
    if !archived {
        room(&mut tx, account).await?;
    }
    sqlx::query("UPDATE core.artifact SET archived_at = CASE WHEN $3 THEN now() END WHERE id = $1 AND account_id = $2")
        .bind(id)
        .bind(account)
        .bind(archived)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(())
}

/// Deletes the artifact and every version of it, archived or not. It cannot be brought back.
pub async fn delete(db: &PgPool, account: Uuid, id: Uuid) -> Result<()> {
    let mut tx = db.begin().await?;
    // Locked first, so a change being saved at the same moment finishes before or finds nothing.
    sqlx::query("SELECT id FROM core.artifact WHERE id = $1 AND account_id = $2 FOR UPDATE")
        .bind(id)
        .bind(account)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(missing)?;
    sqlx::query("DELETE FROM core.artifact_version WHERE artifact_id = $1")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    sqlx::query("DELETE FROM core.artifact WHERE id = $1").bind(id).execute(&mut *tx).await?;
    tx.commit().await?;
    Ok(())
}
