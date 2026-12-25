//! Members, invitations by email, roles, leaving, handing over and notices.
//!
//! Every change locks the `core.team` row first and reads the state again inside the transaction, so requests at
//! once cannot pass ten members, and a team always has exactly one owner.

use axum::{
    Json, Router,
    extract::{Path, State},
    http::HeaderMap,
    routing::{delete, get, patch, post},
};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::{PgPool, Postgres, Row, Transaction, postgres::PgRow};
use tara_db::{Error, Result, StatusCode, bad};
use uuid::Uuid;

use crate::{Act, Role, Teams, event, missing, ping, rules};

const MAX_OWNED: i64 = 5;
const MAX_MEMBERS: i64 = 10;
const INVITES_A_DAY: i64 = 20;
const COLOURS: [&str; 6] = ["orange", "green", "blue", "violet", "pink", "red"];

/// A time as the apps read it.
pub(crate) fn iso(column: &str) -> String {
    format!("to_char({column} AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"')")
}

pub(crate) const NAME: &str = "coalesce(nullif(btrim(u.name), ''), 'Member')";

pub fn router(teams: Teams) -> Router {
    Router::new()
        .route("/v1/teams", get(list).post(create))
        .route("/v1/teams/{id}", get(show).patch(change))
        .route("/v1/teams/{id}/close", post(close))
        .route("/v1/teams/{id}/open", post(reopen))
        .route("/v1/teams/{id}/invites", post(invite))
        .route("/v1/teams/{id}/invites/{invite}", delete(cancel_invite))
        .route("/v1/teams/invites/{invite}/accept", post(accept))
        .route("/v1/teams/invites/{invite}/decline", post(decline))
        .route("/v1/teams/{id}/leave", post(leave))
        .route("/v1/teams/{id}/members/{account}", patch(set_role).delete(remove))
        .route("/v1/teams/{id}/handover", post(give).delete(cancel_handover))
        .route("/v1/teams/{id}/takeover", post(take))
        .route("/v1/teams/{id}/handover/answer", post(answer))
        .route("/v1/teams/notices/seen", post(seen))
        .with_state(teams)
}

fn conflict(why: &str) -> Error {
    Error(StatusCode::CONFLICT, why.into())
}

fn forbidden(why: &str) -> Error {
    Error(StatusCode::FORBIDDEN, why.into())
}

fn no_invite() -> Error {
    Error(StatusCode::NOT_FOUND, "There is no such invitation".into())
}

fn no_member() -> Error {
    Error(StatusCode::NOT_FOUND, "There is no such member".into())
}

fn no_handover() -> Error {
    Error(StatusCode::NOT_FOUND, "There is no handover open".into())
}

fn need(role: Role, act: Act) -> Result<()> {
    if rules::may(role, act) {
        return Ok(());
    }
    Err(forbidden(if act == Act::Own {
        "Only the team's owner can do this"
    } else {
        "Only the team's owner or an admin can do this"
    }))
}

/// Locks the team until the transaction ends and says where `who` stands in it now, or a 404.
pub(crate) async fn locked(tx: &mut Transaction<'_, Postgres>, team: Uuid, who: Uuid) -> Result<Role> {
    let closed: Option<bool> = sqlx::query_scalar("SELECT closed_at IS NOT NULL FROM core.team WHERE id = $1 FOR UPDATE")
        .bind(team)
        .fetch_optional(&mut **tx)
        .await?;
    if closed != Some(false) {
        return Err(missing());
    }
    role_of(tx, team, who).await?.ok_or_else(missing)
}

pub(crate) async fn role_of(tx: &mut Transaction<'_, Postgres>, team: Uuid, who: Uuid) -> Result<Option<Role>> {
    let role: Option<String> = sqlx::query_scalar("SELECT role FROM core.team_member WHERE team_id = $1 AND account_id = $2 AND removed_at IS NULL")
        .bind(team)
        .bind(who)
        .fetch_optional(&mut **tx)
        .await?;
    Ok(role.as_deref().and_then(Role::read))
}

pub(crate) async fn name_of(tx: &mut Transaction<'_, Postgres>, who: Uuid) -> Result<String> {
    let name: Option<String> = sqlx::query_scalar(&format!("SELECT {NAME} FROM public.\"user\" u WHERE u.id = $1"))
        .bind(who)
        .fetch_optional(&mut **tx)
        .await?;
    Ok(name.unwrap_or_else(|| "Member".into()))
}

async fn notice(tx: &mut Transaction<'_, Postgres>, who: Uuid, team: Uuid, kind: &str, detail: Value) -> Result<()> {
    sqlx::query("INSERT INTO core.team_notice (account_id, team_id, kind, detail) VALUES ($1, $2, $3, $4)")
        .bind(who)
        .bind(team)
        .bind(kind)
        .bind(detail)
        .execute(&mut **tx)
        .await?;
    Ok(())
}

/// Tells someone who is not (or no longer) among the members.
fn tell(teams: &Teams, who: Uuid, team: Uuid) {
    teams.realtime.ping([who], json!({"kind": "team", "team": team, "what": "people"}));
}

/// Stops the unfinished replies of a team's sessions: one member's, or everyone's. A running one ends at its
/// worker's next heartbeat; one nothing is working on ends here.
async fn stop_turns(tx: &mut Transaction<'_, Postgres>, team: Uuid, member: Option<Uuid>) -> Result<()> {
    sqlx::query(
        "UPDATE core.turn t SET stop_requested = true,
             status = CASE WHEN t.status = 'running' THEN t.status ELSE 'stopped' END,
             finished_at = CASE WHEN t.status = 'running' THEN t.finished_at ELSE now() END
         FROM core.chat c
         WHERE c.id = t.chat_id AND c.account_id = $1 AND ($2::uuid IS NULL OR c.member_id = $2)
           AND t.status IN ('queued', 'running', 'waiting')",
    )
    .bind(team)
    .bind(member)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

/// Ends the open handover that names `who`, or any open one.
async fn drop_handover(tx: &mut Transaction<'_, Postgres>, team: Uuid, who: Option<Uuid>, actor: Uuid) -> Result<()> {
    let ended = sqlx::query(
        "UPDATE core.team_handover SET status = 'cancelled'
         WHERE team_id = $1 AND status = 'open' AND ($2::uuid IS NULL OR from_id = $2 OR to_id = $2)",
    )
    .bind(team)
    .bind(who)
    .execute(&mut **tx)
    .await?
    .rows_affected();
    if ended > 0 {
        event(tx, team, Some(actor), "handover_cancelled", json!({})).await?;
    }
    Ok(())
}

/// The old owner becomes an admin first: the index allows one owner at any moment.
async fn swap_owner(tx: &mut Transaction<'_, Postgres>, team: Uuid, new: Uuid) -> Result<()> {
    sqlx::query("UPDATE core.team_member SET role = 'admin' WHERE team_id = $1 AND role = 'owner' AND removed_at IS NULL")
        .bind(team)
        .execute(&mut **tx)
        .await?;
    let promoted =
        sqlx::query("UPDATE core.team_member SET role = 'owner', monthly_limit = NULL WHERE team_id = $1 AND account_id = $2 AND removed_at IS NULL")
            .bind(team)
            .bind(new)
            .execute(&mut **tx)
            .await?
            .rows_affected();
    // Never leave a team with no owner: the caller's transaction is dropped.
    if promoted != 1 {
        return Err(no_member());
    }
    Ok(())
}

/// The owner is back: a takeover waits for their answer.
async fn owner_seen(db: &PgPool, owner: Uuid, team: Option<Uuid>) -> Result<()> {
    sqlx::query(
        "UPDATE core.team_handover SET owner_seen_at = now()
         WHERE status = 'open' AND kind = 'take' AND owner_seen_at IS NULL AND from_id = $1 AND ($2::uuid IS NULL OR team_id = $2)",
    )
    .bind(owner)
    .bind(team)
    .execute(db)
    .await?;
    Ok(())
}

/// What time has decided: a 'give' nobody answered ends, and a 'take' the owner never saw completes.
async fn settle(teams: &Teams, team: Uuid) -> Result<()> {
    let mut tx = teams.db.begin().await?;
    let closed: Option<bool> = sqlx::query_scalar("SELECT closed_at IS NOT NULL FROM core.team WHERE id = $1 FOR UPDATE")
        .bind(team)
        .fetch_optional(&mut *tx)
        .await?;
    let due = sqlx::query(
        "SELECT id, kind, from_id, to_id, owner_seen_at IS NOT NULL AS seen FROM core.team_handover
         WHERE team_id = $1 AND status = 'open' AND ends_at <= now() FOR UPDATE",
    )
    .bind(team)
    .fetch_optional(&mut *tx)
    .await?;
    let Some(due) = due.filter(|_| closed == Some(false)) else { return Ok(()) };
    let (id, from, to): (Uuid, Uuid, Uuid) = (due.get("id"), due.get("from_id"), due.get("to_id"));
    let status = if due.get::<&str, _>("kind") == "give" {
        "cancelled"
    } else if due.get("seen") {
        return Ok(());
    } else if role_of(&mut tx, team, from).await? == Some(Role::Owner) && role_of(&mut tx, team, to).await? == Some(Role::Admin) {
        "done"
    } else {
        "cancelled"
    };
    sqlx::query("UPDATE core.team_handover SET status = $2 WHERE id = $1")
        .bind(id)
        .bind(status)
        .execute(&mut *tx)
        .await?;
    if status == "done" {
        swap_owner(&mut tx, team, to).await?;
        let name = name_of(&mut tx, to).await?;
        event(&mut tx, team, None, "handover_done", json!({"name": name})).await?;
        for who in [from, to] {
            notice(&mut tx, who, team, "handover_done", json!({"name": name})).await?;
        }
    } else {
        event(&mut tx, team, None, "handover_cancelled", json!({})).await?;
    }
    tx.commit().await?;
    ping(&teams.db, &teams.realtime, team, "people").await;
    Ok(())
}

fn team_json(row: &PgRow) -> Value {
    json!({
        "id": row.get::<Uuid, _>("id"),
        "name": row.get::<String, _>("name"),
        "colour": row.get::<String, _>("colour"),
        "role": row.get::<String, _>("role"),
        "members": row.get::<i64, _>("members"),
    })
}

/// The person's open teams; `$2` picks one.
const MINE: &str = "SELECT t.id, t.name, t.colour, m.role,
        (SELECT count(*) FROM core.team_member o WHERE o.team_id = t.id AND o.removed_at IS NULL) AS members
     FROM core.team_member m JOIN core.team t ON t.id = m.team_id
     WHERE m.account_id = $1 AND m.removed_at IS NULL AND t.closed_at IS NULL AND ($2::uuid IS NULL OR t.id = $2)
     ORDER BY m.joined_at, t.id";

fn small(row: &PgRow) -> Value {
    json!({"id": row.get::<Uuid, _>("team_id"), "name": row.get::<String, _>("name"), "colour": row.get::<String, _>("colour")})
}

async fn waiting(db: &PgPool, who: Uuid) -> Result<Vec<Value>> {
    let mut all = Vec::new();
    // Only to the verified address. Someone they blocked does not reach them, and is not told so.
    let sql = format!(
        "SELECT i.id, t.id AS team_id, t.name, t.colour, {NAME} AS by_name, {} AS ends
         FROM core.team_invite i JOIN core.team t ON t.id = i.team_id
         JOIN public.\"user\" me ON me.id = $1 AND me.email_verified AND lower(me.email) = i.email
         LEFT JOIN public.\"user\" u ON u.id = i.invited_by
         WHERE i.status = 'open' AND i.expires_at > now() AND t.closed_at IS NULL
           AND NOT EXISTS (SELECT 1 FROM core.team_member m WHERE m.team_id = t.id AND m.account_id = $1 AND m.removed_at IS NULL)
           AND NOT EXISTS (SELECT 1 FROM core.block b WHERE b.blocker_id = $1 AND b.blocked_id = i.invited_by)
         ORDER BY i.created_at DESC LIMIT 50",
        iso("i.expires_at")
    );
    for row in sqlx::query(&sql).bind(who).fetch_all(db).await? {
        all.push(json!({"type": "invite", "id": row.get::<Uuid, _>("id"), "team": small(&row),
            "from": row.get::<String, _>("by_name"), "expiresAt": row.get::<String, _>("ends")}));
    }
    // A 'give' waits for the person asked, a 'take' for the owner; `from` is who started it.
    let sql = format!(
        "SELECT t.id AS team_id, t.name, t.colour, h.kind, {NAME} AS by_name, {} AS ends
         FROM core.team_handover h JOIN core.team t ON t.id = h.team_id
         JOIN core.team_member m ON m.team_id = t.id AND m.account_id = $1 AND m.removed_at IS NULL
         LEFT JOIN public.\"user\" u ON u.id = CASE WHEN h.kind = 'give' THEN h.from_id ELSE h.to_id END
         WHERE h.status = 'open' AND t.closed_at IS NULL
           AND ((h.kind = 'give' AND h.to_id = $1 AND h.ends_at > now()) OR (h.kind = 'take' AND h.from_id = $1))
         ORDER BY h.created_at DESC",
        iso("h.ends_at")
    );
    for row in sqlx::query(&sql).bind(who).fetch_all(db).await? {
        all.push(json!({"type": "handover", "team": small(&row), "kind": row.get::<String, _>("kind"),
            "from": row.get::<String, _>("by_name"), "endsAt": row.get::<String, _>("ends")}));
    }
    let sql = format!(
        "SELECT n.id, t.id AS team_id, t.name, t.colour, n.kind, n.detail, {} AS at
         FROM core.team_notice n JOIN core.team t ON t.id = n.team_id
         WHERE n.account_id = $1 AND n.seen_at IS NULL ORDER BY n.id DESC LIMIT 50",
        iso("n.created_at")
    );
    for row in sqlx::query(&sql).bind(who).fetch_all(db).await? {
        all.push(json!({"type": "notice", "id": row.get::<i64, _>("id"), "team": small(&row),
            "kind": row.get::<String, _>("kind"), "detail": row.get::<Value, _>("detail"), "at": row.get::<String, _>("at")}));
    }
    Ok(all)
}

async fn list(State(teams): State<Teams>, headers: HeaderMap) -> Result<Json<Value>> {
    let user = teams.auth.session(&headers).await?;
    if !teams.open.allows(&teams.db, user.id).await? {
        return Ok(Json(json!({"open": false, "teams": [], "waiting": [], "closed": []})));
    }
    owner_seen(&teams.db, user.id, None).await?;
    let due: Vec<Uuid> = sqlx::query_scalar(
        "SELECT h.team_id FROM core.team_handover h JOIN core.team_member m ON m.team_id = h.team_id
         WHERE m.account_id = $1 AND m.removed_at IS NULL AND h.status = 'open' AND h.ends_at <= now()",
    )
    .bind(user.id)
    .fetch_all(&teams.db)
    .await?;
    for team in due {
        settle(&teams, team).await?;
    }
    let mine = sqlx::query(MINE).bind(user.id).bind(None::<Uuid>).fetch_all(&teams.db).await?;
    let closed = sqlx::query(
        "SELECT t.id AS team_id, t.name, t.colour FROM core.team_member m JOIN core.team t ON t.id = m.team_id
         WHERE m.account_id = $1 AND m.removed_at IS NULL AND m.role = 'owner' AND t.closed_at IS NOT NULL
         ORDER BY t.closed_at DESC",
    )
    .bind(user.id)
    .fetch_all(&teams.db)
    .await?;
    Ok(Json(json!({
        "open": true,
        "teams": mine.iter().map(team_json).collect::<Vec<_>>(),
        "waiting": waiting(&teams.db, user.id).await?,
        "closed": closed.iter().map(small).collect::<Vec<_>>(),
    })))
}

fn clean_name(name: &str) -> Result<String> {
    let name = name.trim();
    if !(1..=40).contains(&name.chars().count()) || name.chars().any(char::is_control) {
        return Err(bad("A team's name is 1 to 40 characters"));
    }
    Ok(name.into())
}

fn clean_colour(colour: &str) -> Result<&str> {
    COLOURS
        .contains(&colour)
        .then_some(colour)
        .ok_or_else(|| bad("That colour is not one of the choices"))
}

/// Locks the person's account until the transaction ends, so their own requests queue up.
async fn lock_person(tx: &mut Transaction<'_, Postgres>, who: Uuid) -> Result<()> {
    sqlx::query("SELECT 1 FROM core.account WHERE id = $1 FOR NO KEY UPDATE")
        .bind(who)
        .execute(&mut **tx)
        .await?;
    Ok(())
}

async fn room_to_own(tx: &mut Transaction<'_, Postgres>, who: Uuid) -> Result<()> {
    let owned: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM core.team_member m JOIN core.team t ON t.id = m.team_id
         WHERE m.account_id = $1 AND m.role = 'owner' AND m.removed_at IS NULL AND t.closed_at IS NULL",
    )
    .bind(who)
    .fetch_one(&mut **tx)
    .await?;
    if owned >= MAX_OWNED {
        return Err(conflict("You can own 5 teams at most"));
    }
    Ok(())
}

#[derive(Deserialize)]
struct NewTeam {
    name: String,
    colour: String,
}

async fn create(State(teams): State<Teams>, headers: HeaderMap, Json(new): Json<NewTeam>) -> Result<(StatusCode, Json<Value>)> {
    let user = teams.person(&headers).await?;
    let (name, colour) = (clean_name(&new.name)?, clean_colour(&new.colour)?);
    let id = Uuid::new_v4();
    let mut tx = teams.db.begin().await?;
    lock_person(&mut tx, user.id).await?;
    room_to_own(&mut tx, user.id).await?;
    sqlx::query("INSERT INTO core.account (id, account_kind) VALUES ($1, 'team')")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    sqlx::query("INSERT INTO core.team (id, name, colour, created_by) VALUES ($1, $2, $3, $4)")
        .bind(id)
        .bind(&name)
        .bind(colour)
        .bind(user.id)
        .execute(&mut *tx)
        .await?;
    sqlx::query("INSERT INTO core.team_member (team_id, account_id, role) VALUES ($1, $2, 'owner')")
        .bind(id)
        .bind(user.id)
        .execute(&mut *tx)
        .await?;
    event(&mut tx, id, Some(user.id), "created", json!({})).await?;
    tx.commit().await?;
    ping(&teams.db, &teams.realtime, id, "team").await;
    Ok((
        StatusCode::CREATED,
        Json(json!({"id": id, "name": name, "colour": colour, "role": "owner", "members": 1})),
    ))
}

async fn show(State(teams): State<Teams>, headers: HeaderMap, Path(id): Path<Uuid>) -> Result<Json<Value>> {
    let place = teams.stand(&headers, id).await?;
    owner_seen(&teams.db, place.who, Some(id)).await?;
    settle(&teams, id).await?;
    // Settling may have changed who owns it.
    let place = crate::place(&teams.db, id, place.who).await?;
    let colour: String = sqlx::query_scalar("SELECT colour FROM core.team WHERE id = $1")
        .bind(id)
        .fetch_one(&teams.db)
        .await?;
    let sql = format!(
        "SELECT m.account_id, {NAME} AS name, u.image, m.role, {} AS joined
         FROM core.team_member m LEFT JOIN public.\"user\" u ON u.id = m.account_id
         WHERE m.team_id = $1 AND m.removed_at IS NULL ORDER BY m.joined_at, m.account_id",
        iso("m.joined_at")
    );
    let members: Vec<Value> = sqlx::query(&sql)
        .bind(id)
        .fetch_all(&teams.db)
        .await?
        .iter()
        .map(|row| {
            json!({"id": row.get::<Uuid, _>("account_id"), "name": row.get::<String, _>("name"),
                "image": row.get::<Option<String>, _>("image"), "role": row.get::<String, _>("role"),
                "joinedAt": row.get::<String, _>("joined")})
        })
        .collect();
    let mut invites = Vec::new();
    if rules::may(place.role, Act::People) {
        let sql = format!(
            "SELECT i.id, i.email, {NAME} AS by_name, {} AS ends
             FROM core.team_invite i LEFT JOIN public.\"user\" u ON u.id = i.invited_by
             WHERE i.team_id = $1 AND i.status = 'open' AND i.expires_at > now() ORDER BY i.created_at",
            iso("i.expires_at")
        );
        for row in sqlx::query(&sql).bind(id).fetch_all(&teams.db).await? {
            invites.push(json!({"id": row.get::<Uuid, _>("id"), "email": row.get::<String, _>("email"),
                "by": row.get::<String, _>("by_name"), "expiresAt": row.get::<String, _>("ends")}));
        }
    }
    let sql = format!(
        "SELECT h.kind, h.from_id, h.to_id, {} AS ends, h.owner_seen_at IS NOT NULL AS paused,
             coalesce((SELECT {NAME} FROM public.\"user\" u WHERE u.id = h.from_id), 'Member') AS from_name,
             coalesce((SELECT {NAME} FROM public.\"user\" u WHERE u.id = h.to_id), 'Member') AS to_name
         FROM core.team_handover h WHERE h.team_id = $1 AND h.status = 'open'",
        iso("h.ends_at")
    );
    let handover = sqlx::query(&sql).bind(id).fetch_optional(&teams.db).await?.map(|row| {
        json!({"kind": row.get::<String, _>("kind"),
            "from": {"id": row.get::<Uuid, _>("from_id"), "name": row.get::<String, _>("from_name")},
            "to": {"id": row.get::<Uuid, _>("to_id"), "name": row.get::<String, _>("to_name")},
            "endsAt": row.get::<String, _>("ends"), "paused": row.get::<bool, _>("paused")})
    });
    Ok(Json(json!({
        "id": id, "name": place.name, "colour": colour, "role": place.role, "me": place.who,
        "members": members, "invites": invites, "handover": handover,
    })))
}

#[derive(Deserialize)]
struct Change {
    name: Option<String>,
    colour: Option<String>,
}

async fn change(State(teams): State<Teams>, headers: HeaderMap, Path(id): Path<Uuid>, Json(change): Json<Change>) -> Result<StatusCode> {
    let place = teams.stand(&headers, id).await?;
    place.need(Act::Own)?;
    let name = change.name.as_deref().map(clean_name).transpose()?;
    let colour = change.colour.as_deref().map(clean_colour).transpose()?;
    if name.is_none() && colour.is_none() {
        return Ok(StatusCode::NO_CONTENT);
    }
    let mut tx = teams.db.begin().await?;
    need(locked(&mut tx, id, place.who).await?, Act::Own)?;
    let now: String = sqlx::query_scalar("UPDATE core.team SET name = coalesce($2, name), colour = coalesce($3, colour) WHERE id = $1 RETURNING name")
        .bind(id)
        .bind(name)
        .bind(colour)
        .fetch_one(&mut *tx)
        .await?;
    event(&mut tx, id, Some(place.who), "renamed", json!({"name": now})).await?;
    tx.commit().await?;
    ping(&teams.db, &teams.realtime, id, "team").await;
    Ok(StatusCode::NO_CONTENT)
}

async fn close(State(teams): State<Teams>, headers: HeaderMap, Path(id): Path<Uuid>) -> Result<StatusCode> {
    let place = teams.stand(&headers, id).await?;
    place.need(Act::Own)?;
    let mut tx = teams.db.begin().await?;
    need(locked(&mut tx, id, place.who).await?, Act::Own)?;
    sqlx::query("UPDATE core.team SET closed_at = now() WHERE id = $1")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    // Old invitations do not come back to life if it opens again.
    sqlx::query("UPDATE core.team_invite SET status = 'cancelled' WHERE team_id = $1 AND status = 'open'")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    drop_handover(&mut tx, id, None, place.who).await?;
    stop_turns(&mut tx, id, None).await?;
    event(&mut tx, id, Some(place.who), "closed", json!({})).await?;
    tx.commit().await?;
    ping(&teams.db, &teams.realtime, id, "team").await;
    Ok(StatusCode::NO_CONTENT)
}

async fn reopen(State(teams): State<Teams>, headers: HeaderMap, Path(id): Path<Uuid>) -> Result<StatusCode> {
    let user = teams.person(&headers).await?;
    let mut tx = teams.db.begin().await?;
    lock_person(&mut tx, user.id).await?;
    let closed: Option<bool> = sqlx::query_scalar("SELECT closed_at IS NOT NULL FROM core.team WHERE id = $1 FOR UPDATE")
        .bind(id)
        .fetch_optional(&mut *tx)
        .await?;
    let role = role_of(&mut tx, id, user.id).await?;
    match (closed, role) {
        (Some(true), Some(Role::Owner)) => {}
        (Some(false), Some(Role::Owner)) => return Ok(StatusCode::NO_CONTENT),
        (Some(false), Some(_)) => return Err(forbidden("Only the team's owner can do this")),
        _ => return Err(missing()),
    }
    room_to_own(&mut tx, user.id).await?;
    sqlx::query("UPDATE core.team SET closed_at = NULL WHERE id = $1")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    event(&mut tx, id, Some(user.id), "opened", json!({})).await?;
    tx.commit().await?;
    ping(&teams.db, &teams.realtime, id, "team").await;
    Ok(StatusCode::NO_CONTENT)
}

fn clean_email(email: &str) -> Result<String> {
    let email = email.trim().to_lowercase();
    let odd = |c: char| c.is_whitespace() || c.is_control() || "<>(),;:\"\\[]".contains(c);
    let good = email.chars().count() <= 254
        && !email.contains(odd)
        && email.split_once('@').is_some_and(|(local, domain)| {
            !local.is_empty() && !domain.contains('@') && domain.contains('.') && !domain.starts_with('.') && !domain.ends_with('.')
        });
    good.then_some(email).ok_or_else(|| bad("Enter a valid email address"))
}

#[derive(Deserialize)]
struct Invite {
    email: String,
}

/// Answers the same whether or not the address has an account, and says nothing of blocks.
async fn invite(State(teams): State<Teams>, headers: HeaderMap, Path(id): Path<Uuid>, Json(body): Json<Invite>) -> Result<(StatusCode, Json<Value>)> {
    let place = teams.stand(&headers, id).await?;
    place.need(Act::People)?;
    let email = clean_email(&body.email)?;
    let mut tx = teams.db.begin().await?;
    // The person first, then the team: the daily count holds across their teams.
    lock_person(&mut tx, place.who).await?;
    need(locked(&mut tx, id, place.who).await?, Act::People)?;
    sqlx::query("UPDATE core.team_invite SET status = 'cancelled' WHERE team_id = $1 AND status = 'open' AND expires_at <= now()")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    let taken = sqlx::query(
        "SELECT EXISTS (SELECT 1 FROM core.team_member m JOIN public.\"user\" u ON u.id = m.account_id
                        WHERE m.team_id = $1 AND m.removed_at IS NULL AND lower(u.email) = lower($2)) AS member,
                EXISTS (SELECT 1 FROM core.team_invite WHERE team_id = $1 AND status = 'open' AND email = lower($2)) AS invited,
                (SELECT count(*) FROM core.team_member WHERE team_id = $1 AND removed_at IS NULL)
                  + (SELECT count(*) FROM core.team_invite WHERE team_id = $1 AND status = 'open') AS places,
                (SELECT count(*) FROM core.team_invite WHERE invited_by = $3 AND created_at > now() - interval '1 day') AS today",
    )
    .bind(id)
    .bind(&email)
    .bind(place.who)
    .fetch_one(&mut *tx)
    .await?;
    if taken.get("member") {
        return Err(conflict("They are already in the team"));
    }
    if taken.get("invited") {
        return Err(conflict("They are already invited"));
    }
    if taken.get::<i64, _>("places") >= MAX_MEMBERS {
        return Err(conflict("A team holds 10 people, counting open invitations"));
    }
    if taken.get::<i64, _>("today") >= INVITES_A_DAY {
        return Err(Error(StatusCode::TOO_MANY_REQUESTS, "You can send 20 invitations a day".into()));
    }
    let invite = Uuid::new_v4();
    let sql = format!(
        "INSERT INTO core.team_invite (id, team_id, email, invited_by) VALUES ($1, $2, lower($3), $4) RETURNING email, {}",
        iso("expires_at")
    );
    let (email, ends): (String, String) = sqlx::query_as(&sql)
        .bind(invite)
        .bind(id)
        .bind(&email)
        .bind(place.who)
        .fetch_one(&mut *tx)
        .await?;
    event(&mut tx, id, Some(place.who), "invited", json!({"email": email})).await?;
    tx.commit().await?;
    ping(&teams.db, &teams.realtime, id, "people").await;
    let known: Option<Uuid> = sqlx::query_scalar("SELECT id FROM public.\"user\" WHERE lower(email) = $1 AND email_verified LIMIT 1")
        .bind(&email)
        .fetch_optional(&teams.db)
        .await?;
    if let Some(known) = known {
        tell(&teams, known, id);
    }
    Ok((StatusCode::CREATED, Json(json!({"id": invite, "email": email, "expiresAt": ends}))))
}

async fn cancel_invite(State(teams): State<Teams>, headers: HeaderMap, Path((id, invite)): Path<(Uuid, Uuid)>) -> Result<StatusCode> {
    let place = teams.stand(&headers, id).await?;
    place.need(Act::People)?;
    let mut tx = teams.db.begin().await?;
    need(locked(&mut tx, id, place.who).await?, Act::People)?;
    let email: String =
        sqlx::query_scalar("UPDATE core.team_invite SET status = 'cancelled' WHERE id = $1 AND team_id = $2 AND status = 'open' RETURNING email")
            .bind(invite)
            .bind(id)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or_else(no_invite)?;
    event(&mut tx, id, Some(place.who), "invite_cancelled", json!({"email": email})).await?;
    tx.commit().await?;
    ping(&teams.db, &teams.realtime, id, "people").await;
    Ok(StatusCode::NO_CONTENT)
}

/// The team of an invitation that `who` may answer now, with the team row locked.
async fn invited(tx: &mut Transaction<'_, Postgres>, invite: Uuid, who: Uuid) -> Result<Uuid> {
    let team: Uuid = sqlx::query_scalar("SELECT team_id FROM core.team_invite WHERE id = $1")
        .bind(invite)
        .fetch_optional(&mut **tx)
        .await?
        .ok_or_else(no_invite)?;
    let closed: bool = sqlx::query_scalar("SELECT closed_at IS NOT NULL FROM core.team WHERE id = $1 FOR UPDATE")
        .bind(team)
        .fetch_one(&mut **tx)
        .await?;
    let mine: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM core.team_invite i JOIN public.\"user\" u ON u.id = $2 AND u.email_verified AND lower(u.email) = i.email
             WHERE i.id = $1 AND i.status = 'open' AND i.expires_at > now())",
    )
    .bind(invite)
    .bind(who)
    .fetch_one(&mut **tx)
    .await?;
    if closed || !mine {
        return Err(no_invite());
    }
    Ok(team)
}

async fn accept(State(teams): State<Teams>, headers: HeaderMap, Path(invite): Path<Uuid>) -> Result<Json<Value>> {
    let user = teams.person(&headers).await?;
    let mut tx = teams.db.begin().await?;
    let team = invited(&mut tx, invite, user.id).await?;
    if role_of(&mut tx, team, user.id).await?.is_none() {
        let members: i64 = sqlx::query_scalar("SELECT count(*) FROM core.team_member WHERE team_id = $1 AND removed_at IS NULL")
            .bind(team)
            .fetch_one(&mut *tx)
            .await?;
        if members >= MAX_MEMBERS {
            return Err(conflict("The team is full"));
        }
        sqlx::query(
            "INSERT INTO core.team_member (team_id, account_id, role) VALUES ($1, $2, 'member')
             ON CONFLICT (team_id, account_id) DO UPDATE SET role = 'member', monthly_limit = NULL, joined_at = now(), removed_at = NULL",
        )
        .bind(team)
        .bind(user.id)
        .execute(&mut *tx)
        .await?;
        event(&mut tx, team, Some(user.id), "joined", json!({})).await?;
    }
    sqlx::query("UPDATE core.team_invite SET status = 'accepted' WHERE id = $1")
        .bind(invite)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    ping(&teams.db, &teams.realtime, team, "people").await;
    let row = sqlx::query(MINE).bind(user.id).bind(team).fetch_one(&teams.db).await?;
    Ok(Json(team_json(&row)))
}

async fn decline(State(teams): State<Teams>, headers: HeaderMap, Path(invite): Path<Uuid>) -> Result<StatusCode> {
    let user = teams.person(&headers).await?;
    let mut tx = teams.db.begin().await?;
    let team = invited(&mut tx, invite, user.id).await?;
    sqlx::query("UPDATE core.team_invite SET status = 'declined' WHERE id = $1")
        .bind(invite)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    ping(&teams.db, &teams.realtime, team, "people").await;
    tell(&teams, user.id, team);
    Ok(StatusCode::NO_CONTENT)
}

/// Ends a membership and everything that was running in its name.
async fn end_membership(tx: &mut Transaction<'_, Postgres>, team: Uuid, who: Uuid, actor: Uuid) -> Result<()> {
    sqlx::query("UPDATE core.team_member SET removed_at = now() WHERE team_id = $1 AND account_id = $2")
        .bind(team)
        .bind(who)
        .execute(&mut **tx)
        .await?;
    drop_handover(tx, team, Some(who), actor).await?;
    // Their Fellows stop with them. An admin may hand the tasks to the shared one (`tara_fellows`).
    sqlx::query(
        "UPDATE core.fellow SET enabled = false, paused_reason = 'Its maker left the team', updated_at = now()
         WHERE account_id = $1 AND member_id = $2 AND archived_at IS NULL",
    )
    .bind(team)
    .bind(who)
    .execute(&mut **tx)
    .await?;
    stop_turns(tx, team, Some(who)).await
}

async fn leave(State(teams): State<Teams>, headers: HeaderMap, Path(id): Path<Uuid>) -> Result<StatusCode> {
    let place = teams.stand(&headers, id).await?;
    let mut tx = teams.db.begin().await?;
    if locked(&mut tx, id, place.who).await? == Role::Owner {
        return Err(conflict("Hand the team to someone first"));
    }
    end_membership(&mut tx, id, place.who, place.who).await?;
    event(&mut tx, id, Some(place.who), "left", json!({})).await?;
    tx.commit().await?;
    ping(&teams.db, &teams.realtime, id, "people").await;
    tell(&teams, place.who, id);
    Ok(StatusCode::NO_CONTENT)
}

async fn remove(State(teams): State<Teams>, headers: HeaderMap, Path((id, account)): Path<(Uuid, Uuid)>) -> Result<StatusCode> {
    let place = teams.stand(&headers, id).await?;
    place.need(Act::People)?;
    let mut tx = teams.db.begin().await?;
    let mine = locked(&mut tx, id, place.who).await?;
    need(mine, Act::People)?;
    let theirs = role_of(&mut tx, id, account).await?.ok_or_else(no_member)?;
    if account == place.who || !rules::may_remove(mine, theirs) {
        return Err(forbidden("You cannot remove this person"));
    }
    end_membership(&mut tx, id, account, place.who).await?;
    let name = name_of(&mut tx, account).await?;
    event(&mut tx, id, Some(place.who), "removed", json!({"name": name})).await?;
    notice(&mut tx, account, id, "removed", json!({})).await?;
    tx.commit().await?;
    ping(&teams.db, &teams.realtime, id, "people").await;
    tell(&teams, account, id);
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
enum Given {
    Admin,
    Member,
}

#[derive(Deserialize)]
struct NewRole {
    role: Given,
}

async fn set_role(State(teams): State<Teams>, headers: HeaderMap, Path((id, account)): Path<(Uuid, Uuid)>, Json(body): Json<NewRole>) -> Result<StatusCode> {
    let place = teams.stand(&headers, id).await?;
    place.need(Act::Own)?;
    let new = match body.role {
        Given::Admin => Role::Admin,
        Given::Member => Role::Member,
    };
    let mut tx = teams.db.begin().await?;
    need(locked(&mut tx, id, place.who).await?, Act::Own)?;
    let old = role_of(&mut tx, id, account).await?.ok_or_else(no_member)?;
    if old == Role::Owner {
        return Err(forbidden("The owner's role changes only by handing the team over"));
    }
    if old == new {
        return Ok(StatusCode::NO_CONTENT);
    }
    sqlx::query("UPDATE core.team_member SET role = $3 WHERE team_id = $1 AND account_id = $2")
        .bind(id)
        .bind(account)
        .bind(new.as_str())
        .execute(&mut *tx)
        .await?;
    if new == Role::Member {
        drop_handover(&mut tx, id, Some(account), place.who).await?;
    }
    let name = name_of(&mut tx, account).await?;
    event(&mut tx, id, Some(place.who), "role", json!({"name": name, "role": new})).await?;
    notice(&mut tx, account, id, "role", json!({"role": new})).await?;
    tx.commit().await?;
    ping(&teams.db, &teams.realtime, id, "people").await;
    Ok(StatusCode::NO_CONTENT)
}

/// Opens a handover from the owner to `to`. A 'give' that ran out no longer counts.
async fn ask(tx: &mut Transaction<'_, Postgres>, team: Uuid, actor: Uuid, kind: &str, from: Uuid, to: Uuid) -> Result<()> {
    sqlx::query("UPDATE core.team_handover SET status = 'cancelled' WHERE team_id = $1 AND status = 'open' AND kind = 'give' AND ends_at <= now()")
        .bind(team)
        .execute(&mut **tx)
        .await?;
    let added = sqlx::query(
        "INSERT INTO core.team_handover (id, team_id, kind, from_id, to_id, ends_at)
         VALUES ($1, $2, $3, $4, $5, now() + CASE WHEN $3 = 'give' THEN interval '7 days' ELSE interval '30 days' END)
         ON CONFLICT (team_id) WHERE status = 'open' DO NOTHING",
    )
    .bind(Uuid::new_v4())
    .bind(team)
    .bind(kind)
    .bind(from)
    .bind(to)
    .execute(&mut **tx)
    .await?
    .rows_affected();
    if added != 1 {
        return Err(conflict("A handover is already open"));
    }
    let name = name_of(tx, to).await?;
    event(tx, team, Some(actor), "handover_asked", json!({"kind": kind, "name": name})).await
}

#[derive(Deserialize)]
struct To {
    to: Uuid,
}

async fn give(State(teams): State<Teams>, headers: HeaderMap, Path(id): Path<Uuid>, Json(body): Json<To>) -> Result<StatusCode> {
    let place = teams.stand(&headers, id).await?;
    place.need(Act::Own)?;
    if body.to == place.who {
        return Err(bad("You already own this team"));
    }
    let mut tx = teams.db.begin().await?;
    need(locked(&mut tx, id, place.who).await?, Act::Own)?;
    role_of(&mut tx, id, body.to).await?.ok_or_else(no_member)?;
    ask(&mut tx, id, place.who, "give", place.who, body.to).await?;
    tx.commit().await?;
    ping(&teams.db, &teams.realtime, id, "people").await;
    Ok(StatusCode::NO_CONTENT)
}

async fn take(State(teams): State<Teams>, headers: HeaderMap, Path(id): Path<Uuid>) -> Result<StatusCode> {
    let place = teams.stand(&headers, id).await?;
    let only = || forbidden("Only an admin can ask to take over");
    if place.role != Role::Admin {
        return Err(only());
    }
    let mut tx = teams.db.begin().await?;
    if locked(&mut tx, id, place.who).await? != Role::Admin {
        return Err(only());
    }
    let owner: Uuid = sqlx::query_scalar("SELECT account_id FROM core.team_member WHERE team_id = $1 AND role = 'owner' AND removed_at IS NULL")
        .bind(id)
        .fetch_one(&mut *tx)
        .await?;
    room_to_own(&mut tx, place.who).await?;
    ask(&mut tx, id, place.who, "take", owner, place.who).await?;
    tx.commit().await?;
    ping(&teams.db, &teams.realtime, id, "people").await;
    Ok(StatusCode::NO_CONTENT)
}

/// The open handover: `(id, kind, from, to)`.
async fn open_handover(tx: &mut Transaction<'_, Postgres>, team: Uuid) -> Result<(Uuid, String, Uuid, Uuid)> {
    sqlx::query_as(
        "SELECT id, kind, from_id, to_id FROM core.team_handover
         WHERE team_id = $1 AND status = 'open' AND (kind = 'take' OR ends_at > now()) FOR UPDATE",
    )
    .bind(team)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or_else(no_handover)
}

#[derive(Deserialize)]
struct Answer {
    accept: bool,
}

async fn answer(State(teams): State<Teams>, headers: HeaderMap, Path(id): Path<Uuid>, Json(body): Json<Answer>) -> Result<StatusCode> {
    let place = teams.stand(&headers, id).await?;
    // An owner answering is an owner who is here: pause first, so time does not decide under their feet.
    owner_seen(&teams.db, place.who, Some(id)).await?;
    settle(&teams, id).await?;
    let mut tx = teams.db.begin().await?;
    locked(&mut tx, id, place.who).await?;
    let (handover, kind, from, to) = open_handover(&mut tx, id).await?;
    let (answers, started) = if kind == "give" { (to, from) } else { (from, to) };
    if place.who != answers {
        return Err(forbidden("This handover is not yours to answer"));
    }
    if body.accept && kind == "give" {
        room_to_own(&mut tx, to).await?;
    }
    sqlx::query("UPDATE core.team_handover SET status = $2 WHERE id = $1")
        .bind(handover)
        .bind(if body.accept { "done" } else { "refused" })
        .execute(&mut *tx)
        .await?;
    if body.accept {
        swap_owner(&mut tx, id, to).await?;
        let name = name_of(&mut tx, to).await?;
        event(&mut tx, id, Some(place.who), "handover_done", json!({"name": name})).await?;
        notice(&mut tx, started, id, "handover_done", json!({"name": name})).await?;
    } else {
        event(&mut tx, id, Some(place.who), "handover_refused", json!({})).await?;
        notice(&mut tx, started, id, "handover_refused", json!({})).await?;
    }
    tx.commit().await?;
    ping(&teams.db, &teams.realtime, id, "people").await;
    Ok(StatusCode::NO_CONTENT)
}

async fn cancel_handover(State(teams): State<Teams>, headers: HeaderMap, Path(id): Path<Uuid>) -> Result<StatusCode> {
    let place = teams.stand(&headers, id).await?;
    let mut tx = teams.db.begin().await?;
    locked(&mut tx, id, place.who).await?;
    let (_, kind, from, to) = open_handover(&mut tx, id).await?;
    if place.who != if kind == "give" { from } else { to } {
        return Err(forbidden("Only the person who started it can cancel it"));
    }
    drop_handover(&mut tx, id, None, place.who).await?;
    tx.commit().await?;
    ping(&teams.db, &teams.realtime, id, "people").await;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
struct Seen {
    ids: Vec<i64>,
}

async fn seen(State(teams): State<Teams>, headers: HeaderMap, Json(body): Json<Seen>) -> Result<StatusCode> {
    let user = teams.person(&headers).await?;
    if body.ids.len() > 200 {
        return Err(bad("Too many notices at once"));
    }
    sqlx::query("UPDATE core.team_notice SET seen_at = now() WHERE account_id = $1 AND id = ANY($2) AND seen_at IS NULL")
        .bind(user.id)
        .bind(&body.ids)
        .execute(&teams.db)
        .await?;
    Ok(StatusCode::NO_CONTENT)
}
