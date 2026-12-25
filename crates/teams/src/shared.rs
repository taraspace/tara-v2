//! Shared notes and the team's Brain, over HTTP. The notes are `tara_notes`; this file says who may see them, tells the
//! other members when they change, and keeps the Brain to titles and summaries.

use std::collections::HashMap;

use axum::{
    Json, Router,
    extract::{Path, Query, State},
    http::HeaderMap,
    response::{IntoResponse, Response},
    routing::{get, post},
};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::{PgPool, Row};
use tara_db::{Result, StatusCode, bad};
use tara_notes::{Changed, SharedNote, SharedSummary, Version};
use uuid::Uuid;

use crate::{Act, TITLE_FOR, Teams, event, ping};

const SEARCH: usize = 200;
const BRAIN_SESSIONS: i64 = 60;

pub fn router(teams: Teams) -> Router {
    Router::new()
        .route("/v1/teams/{id}/notes", get(list).post(create))
        .route("/v1/teams/{id}/notes/{note}", get(read).put(change))
        .route("/v1/teams/{id}/notes/{note}/versions", get(versions))
        .route("/v1/teams/{id}/notes/{note}/versions/{n}", get(version))
        .route("/v1/teams/{id}/notes/{note}/restore", post(restore))
        .route("/v1/teams/{id}/brain", get(brain))
        .with_state(teams)
}

fn stamp(column: &str) -> String {
    format!("to_char({column} AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"')")
}

/// Who wrote what the shared Fellow made by itself: it works as the team.
const FELLOW: &str = "The team’s Fellow";

/// Names of the members among `ids`, looked up in one query. Anyone not found shows as null.
async fn names(teams: &Teams, ids: &[Option<Uuid>]) -> Result<HashMap<Uuid, String>> {
    let mut ids: Vec<Uuid> = ids.iter().flatten().copied().collect();
    ids.sort();
    ids.dedup();
    let mut names: HashMap<Uuid, String> = teams.people.some(&ids).await?.into_iter().map(|person| (person.id, person.name)).collect();
    let fellows: Vec<Uuid> = sqlx::query_scalar("SELECT id FROM core.team WHERE id = ANY($1)")
        .bind(&ids)
        .fetch_all(&teams.db)
        .await?;
    names.extend(fellows.into_iter().map(|id| (id, FELLOW.to_owned())));
    Ok(names)
}

/// Whether to say Tara wrote it for them. The shared Fellow is Tara already.
fn with_tara(names: &HashMap<Uuid, String>, id: Option<Uuid>, by_tara: bool) -> bool {
    by_tara && id.and_then(|id| names.get(&id)).is_none_or(|name| name != FELLOW)
}

/// `{id, name}` for a member, or null.
fn by(names: &HashMap<Uuid, String>, id: Option<Uuid>) -> Value {
    match id.and_then(|id| names.get(&id).map(|name| (id, name))) {
        Some((id, name)) => json!({"id": id, "name": name}),
        None => Value::Null,
    }
}

fn note_json(note: &SharedNote, names: &HashMap<Uuid, String>) -> Value {
    json!({
        "id": note.id, "title": note.title, "markdown": note.markdown, "archived": note.archived,
        "updatedAt": note.updated_at, "version": note.version, "by": by(names, note.by), "byTara": with_tara(names, note.by, note.by_tara),
    })
}

fn summary_json(note: &SharedSummary, names: &HashMap<Uuid, String>) -> Value {
    json!({
        "id": note.id, "title": note.title, "preview": note.preview, "archived": note.archived,
        "updatedAt": note.updated_at, "version": note.version, "by": by(names, note.by), "byTara": with_tara(names, note.by, note.by_tara),
    })
}

fn version_json(version: &Version, names: &HashMap<Uuid, String>) -> Value {
    let mut out = json!({
        "version": version.version, "title": version.title, "by": by(names, version.by),
        "byTara": with_tara(names, version.by, version.by_tara), "at": version.at,
    });
    if let Some(markdown) = &version.markdown {
        out["markdown"] = json!(markdown);
    }
    out
}

/// The answer to a save made from an old copy: the note as it is now, so the screen can show it and try again.
async fn stale(teams: &Teams, note: &SharedNote) -> Result<Response> {
    let names = names(teams, &[note.by]).await?;
    let body = json!({
        "error": {"message": "This note changed since you opened it. Read the new version and save again.", "type": "tara_error", "code": 409},
        "note": note_json(note, &names),
    });
    Ok((StatusCode::CONFLICT, Json(body)).into_response())
}

#[derive(Deserialize)]
struct Search {
    q: Option<String>,
    archived: Option<bool>,
}

async fn list(State(teams): State<Teams>, headers: HeaderMap, Path(team): Path<Uuid>, Query(search): Query<Search>) -> Result<Json<Value>> {
    let place = teams.stand(&headers, team).await?;
    let query = search.q.unwrap_or_default();
    if query.chars().count() > SEARCH {
        return Err(bad("A search is at most 200 characters"));
    }
    let found = teams.notes.list_shared(place.team, &query, search.archived.unwrap_or(false)).await?;
    let ids: Vec<Option<Uuid>> = found.iter().map(|note| note.by).collect();
    let names = names(&teams, &ids).await?;
    Ok(Json(json!({"notes": found.iter().map(|note| summary_json(note, &names)).collect::<Vec<_>>()})))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Write {
    title: String,
    markdown: String,
    key: String,
}

async fn create(State(teams): State<Teams>, headers: HeaderMap, Path(team): Path<Uuid>, Json(input): Json<Write>) -> Result<Response> {
    let place = teams.stand(&headers, team).await?;
    let note = teams
        .notes
        .write_shared(place.team, place.who, false, &input.title, &input.markdown, &input.key)
        .await?;
    ping(&teams.db, &teams.realtime, place.team, "notes").await;
    let names = names(&teams, &[note.by]).await?;
    Ok((StatusCode::CREATED, Json(note_json(&note, &names))).into_response())
}

async fn read(State(teams): State<Teams>, headers: HeaderMap, Path((team, id)): Path<(Uuid, Uuid)>) -> Result<Json<Value>> {
    let place = teams.stand(&headers, team).await?;
    let note = teams.notes.read_shared(place.team, id).await?;
    let names = names(&teams, &[note.by]).await?;
    Ok(Json(note_json(&note, &names)))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Edit {
    version: i32,
    title: Option<String>,
    markdown: Option<String>,
    archived: Option<bool>,
}

async fn change(State(teams): State<Teams>, headers: HeaderMap, Path((team, id)): Path<(Uuid, Uuid)>, Json(input): Json<Edit>) -> Result<Response> {
    let place = teams.stand(&headers, team).await?;
    // Read first to know whether archiving changes. The version check below decides whether that read still holds.
    let before = teams.notes.read_shared(place.team, id).await?;
    // Archiving and bringing back are the owner's and admins'; the version check below settles a race.
    if input.archived.is_some_and(|archived| archived != before.archived) {
        place.need(Act::Control)?;
    }
    let mut tx = teams.db.begin().await?;
    let changed = teams
        .notes
        .change_shared_in(
            &mut tx,
            place.team,
            place.who,
            false,
            id,
            input.version,
            input.title.as_deref(),
            input.markdown.as_deref(),
            input.archived,
        )
        .await?;
    let note = match changed {
        Changed::Stale(current) => {
            // Let go of the connection before asking for names: a refused save must not hold one while it waits.
            drop(tx);
            return stale(&teams, &current).await;
        }
        Changed::Saved(note) => note,
    };
    if before.version == input.version && before.archived != note.archived {
        let kind = if note.archived { "note_archived" } else { "note_restored" };
        event(&mut tx, place.team, Some(place.who), kind, json!({"title": note.title})).await?;
    }
    tx.commit().await?;
    ping(&teams.db, &teams.realtime, place.team, "notes").await;
    let names = names(&teams, &[note.by]).await?;
    Ok(Json(note_json(&note, &names)).into_response())
}

async fn versions(State(teams): State<Teams>, headers: HeaderMap, Path((team, id)): Path<(Uuid, Uuid)>) -> Result<Json<Value>> {
    let place = teams.stand(&headers, team).await?;
    let found = teams.notes.versions(place.team, id).await?;
    let ids: Vec<Option<Uuid>> = found.iter().map(|version| version.by).collect();
    let names = names(&teams, &ids).await?;
    Ok(Json(
        json!({"versions": found.iter().map(|version| version_json(version, &names)).collect::<Vec<_>>()}),
    ))
}

async fn version(State(teams): State<Teams>, headers: HeaderMap, Path((team, id, n)): Path<(Uuid, Uuid, i32)>) -> Result<Json<Value>> {
    let place = teams.stand(&headers, team).await?;
    let found = teams.notes.version(place.team, id, n).await?;
    let names = names(&teams, &[found.by]).await?;
    Ok(Json(version_json(&found, &names)))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Restore {
    version: i32,
    from: i32,
}

async fn restore(State(teams): State<Teams>, headers: HeaderMap, Path((team, id)): Path<(Uuid, Uuid)>, Json(input): Json<Restore>) -> Result<Response> {
    let place = teams.stand(&headers, team).await?;
    let mut tx = teams.db.begin().await?;
    let changed = teams.notes.restore_in(&mut tx, place.team, place.who, id, input.version, input.from).await?;
    let note = match changed {
        Changed::Stale(current) => {
            drop(tx);
            return stale(&teams, &current).await;
        }
        Changed::Saved(note) => note,
    };
    if note.version != input.version {
        event(&mut tx, place.team, Some(place.who), "note_restored", json!({"title": note.title})).await?;
    }
    tx.commit().await?;
    ping(&teams.db, &teams.realtime, place.team, "notes").await;
    let names = names(&teams, &[note.by]).await?;
    Ok(Json(note_json(&note, &names)).into_response())
}

/// The team's Brain: its people, the newest sessions with a title and summary each, and the notes those touched.
/// Never a message: the words of a session are read only by the member who holds it.
async fn brain(State(teams): State<Teams>, headers: HeaderMap, Path(team): Path<Uuid>) -> Result<Json<Value>> {
    let place = teams.stand(&headers, team).await?;
    let members = member_rows(&teams.db, place.team).await?;
    let ids: Vec<Uuid> = members.iter().map(|member| member.id).collect();
    let people: HashMap<Uuid, _> = teams.people.some(&ids).await?.into_iter().map(|person| (person.id, person)).collect();

    let sql = format!(
        "SELECT c.id, c.member_id, {TITLE_FOR} AS title, COALESCE(b.summary, '') AS summary, {} AS updated,
                EXISTS (SELECT 1 FROM core.turn t WHERE t.chat_id = c.id AND t.status IN ('queued', 'running', 'waiting')) AS working
         FROM core.chat c LEFT JOIN core.chat_brain b ON b.chat_id = c.id
         WHERE c.account_id = $1 AND c.member_id IS NOT NULL AND c.kind = 'session' AND c.archived_at IS NULL
         ORDER BY c.updated_at DESC, c.id LIMIT {BRAIN_SESSIONS}",
        stamp("c.updated_at")
    );
    let sessions = sqlx::query(&sql).bind(place.team).bind(place.who).fetch_all(&teams.db).await?;
    let chats: Vec<Uuid> = sessions.iter().map(|row| row.get("id")).collect();
    // A Fellow is one dot, whatever number of runs it had: its channel and every task's sessions together.
    let fellows = sqlx::query(
        "SELECT f.id, f.name, f.icon, f.member_id, left(f.brief, 300) AS brief, f.enabled,
                ARRAY(SELECT DISTINCT x.thing_id FROM core.team_touch x JOIN core.chat c ON c.id = x.chat_id
                      LEFT JOIN core.fellow_task k ON k.id = c.fellow_task_id
                      WHERE x.team_id = $1 AND x.kind = 'note' AND (c.id = f.id OR k.fellow_id = f.id)) AS touched,
                EXISTS (SELECT 1 FROM core.turn t JOIN core.chat c ON c.id = t.chat_id LEFT JOIN core.fellow_task k ON k.id = c.fellow_task_id
                        WHERE c.account_id = $1 AND (c.id = f.id OR k.fellow_id = f.id) AND t.status IN ('queued', 'running', 'waiting')) AS working
         FROM core.fellow f WHERE f.account_id = $1 AND f.archived_at IS NULL ORDER BY f.created_at, f.id",
    )
    .bind(place.team)
    .fetch_all(&teams.db)
    .await?;
    // Someone who left is shown only while a session or a Fellow of theirs is.
    let people_json: Vec<Value> = members
        .iter()
        .filter(|member| {
            let theirs = |row: &sqlx::postgres::PgRow| row.get::<Option<Uuid>, _>("member_id") == Some(member.id);
            !member.gone || sessions.iter().any(theirs) || fellows.iter().any(theirs)
        })
        .filter_map(|member| {
            let person = people.get(&member.id)?;
            let role = if member.gone { "left" } else { member.role.as_str() };
            Some(json!({"id": person.id, "name": person.name, "image": person.image, "role": role}))
        })
        .collect();

    let touches = sqlx::query("SELECT chat_id, thing_id FROM core.team_touch WHERE team_id = $1 AND kind = 'note' AND chat_id = ANY($2)")
        .bind(place.team)
        .bind(&chats)
        .fetch_all(&teams.db)
        .await?;
    let things: Vec<Uuid> = touches
        .iter()
        .map(|row| row.get("thing_id"))
        .chain(fellows.iter().flat_map(|row| row.get::<Vec<Uuid>, _>("touched")))
        .collect();
    let notes = sqlx::query("SELECT id, title FROM core.note WHERE account_id = $1 AND id = ANY($2) ORDER BY updated_at DESC, id")
        .bind(place.team)
        .bind(&things)
        .fetch_all(&teams.db)
        .await?;
    let notes_json: Vec<Value> = notes
        .iter()
        .map(|row| json!({"id": row.get::<Uuid, _>("id"), "title": row.get::<String, _>("title")}))
        .collect();
    let known: Vec<Uuid> = notes.iter().map(|row| row.get("id")).collect();

    let sessions_json: Vec<Value> = sessions
        .iter()
        .map(|row| {
            let id: Uuid = row.get("id");
            let member: Option<Uuid> = row.get("member_id");
            let touched: Vec<Uuid> = touches
                .iter()
                .filter(|touch| touch.get::<Uuid, _>("chat_id") == id)
                .map(|touch| touch.get::<Uuid, _>("thing_id"))
                .filter(|thing| known.contains(thing))
                .collect();
            json!({
                "id": id,
                "who": member,
                "title": row.get::<String, _>("title"),
                "summary": row.get::<String, _>("summary"),
                "updatedAt": row.get::<String, _>("updated"),
                "working": row.get::<bool, _>("working"),
                "mine": member == Some(place.who),
                "touched": touched,
            })
        })
        .collect();

    let fellows_json: Vec<Value> = fellows
        .iter()
        .map(|row| {
            let maker: Option<Uuid> = row.get("member_id");
            let touched: Vec<Uuid> = row.get::<Vec<Uuid>, _>("touched").into_iter().filter(|thing| known.contains(thing)).collect();
            json!({
                "id": row.get::<Uuid, _>("id"),
                "who": maker,
                "name": row.get::<String, _>("name"),
                "icon": row.get::<String, _>("icon"),
                "summary": row.get::<String, _>("brief"),
                "on": row.get::<bool, _>("enabled"),
                "working": row.get::<bool, _>("working"),
                "mine": maker.is_none() || maker == Some(place.who),
                "touched": touched,
            })
        })
        .collect();

    Ok(Json(
        json!({"people": people_json, "sessions": sessions_json, "fellows": fellows_json, "notes": notes_json}),
    ))
}

struct Member {
    id: Uuid,
    role: String,
    gone: bool,
}

/// Everyone who was ever in the team, so a session of someone who left still has a name.
async fn member_rows(db: &PgPool, team: Uuid) -> Result<Vec<Member>> {
    let rows = sqlx::query(
        "SELECT account_id, role, removed_at IS NOT NULL AS gone FROM core.team_member
         WHERE team_id = $1 ORDER BY joined_at, account_id",
    )
    .bind(team)
    .fetch_all(db)
    .await?;
    Ok(rows
        .iter()
        .map(|row| Member {
            id: row.get("account_id"),
            role: row.get("role"),
            gone: row.get("gone"),
        })
        .collect())
}
