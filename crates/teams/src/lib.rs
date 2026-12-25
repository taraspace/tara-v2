//! Teams: people, roles, one credit balance, private sessions and shared notes (docs/teams.md, docs/areas/teams.md).
//! This crate owns `core.team*`. A team is also a row in `core.account` that nobody signs in as: the wallet and a
//! session's owner (`core.chat.account_id`) name the team, and `core.chat.member_id` the one member who may read it.
#![forbid(unsafe_code)]

pub mod controls;
mod money;
mod people;
pub mod rules;
mod shared;

use axum::{Router, http::HeaderMap};
use serde_json::{Value, json};
use sqlx::{PgPool, Postgres, Row, Transaction};
use tara_auth::Auth;
use tara_db::{Error, Result, StatusCode};
use tara_realtime::Realtime;
use uuid::Uuid;

pub use controls::Controls;
pub use money::after_spend;
pub use rules::{Act, Role};

/// Who may use teams at all, from `TEAMS`: `on` is everyone, `off` nobody, anything else staff only.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Open {
    Everyone,
    Staff,
    Nobody,
}

impl Open {
    pub fn from_env() -> Self {
        match std::env::var("TEAMS").as_deref() {
            Ok("on") => Self::Everyone,
            Ok("off") => Self::Nobody,
            _ => Self::Staff,
        }
    }

    /// Whether `who` may use teams now. Staff are the active people in `core.staff`; no account role says it.
    pub async fn allows(self, db: &PgPool, who: Uuid) -> Result<bool> {
        match self {
            Self::Everyone => Ok(true),
            Self::Nobody => Ok(false),
            Self::Staff => Ok(sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM core.staff WHERE user_id = $1 AND active)")
                .bind(who)
                .fetch_one(db)
                .await?),
        }
    }
}

#[derive(Clone)]
pub struct Teams {
    pub db: PgPool,
    pub auth: Auth,
    pub realtime: Realtime,
    pub notes: tara_notes::Notes,
    pub people: tara_people::People,
    pub open: Open,
}

impl Teams {
    /// The signed-in person, when teams are open to them. API keys are refused everywhere here; while teams are not open
    /// to someone, every route answers as if it were not there.
    pub async fn person(&self, headers: &HeaderMap) -> Result<tara_auth::User> {
        let user = self.auth.session(headers).await?;
        if self.open.allows(&self.db, user.id).await? {
            Ok(user)
        } else {
            Err(missing())
        }
    }

    /// The signed-in person in one team, checked now.
    pub async fn stand(&self, headers: &HeaderMap, team: Uuid) -> Result<Place> {
        let user = self.person(headers).await?;
        place(&self.db, team, user.id).await
    }
}

pub fn router(teams: Teams) -> Router {
    people::router(teams.clone()).merge(money::router(teams.clone())).merge(shared::router(teams))
}

/// A member standing in a team, checked against the database at that moment. Having one is the proof of access:
/// anything that reads or changes a team's things takes a `Place`, never a bare team id from a request.
#[derive(Clone, Debug)]
pub struct Place {
    pub team: Uuid,
    pub name: String,
    pub who: Uuid,
    pub role: Role,
    pub controls: Controls,
}

/// The same answer for a team that is not there, one that closed, and one the person is not in.
pub fn missing() -> Error {
    Error(StatusCode::NOT_FOUND, "There is no such team".into())
}

/// Where `who` stands in `team` now, or a 404.
pub async fn place(db: &PgPool, team: Uuid, who: Uuid) -> Result<Place> {
    let row = sqlx::query(
        "SELECT t.name, m.role FROM core.team t JOIN core.team_member m ON m.team_id = t.id
         WHERE t.id = $1 AND m.account_id = $2 AND m.removed_at IS NULL AND t.closed_at IS NULL",
    )
    .bind(team)
    .bind(who)
    .fetch_optional(db)
    .await?
    .ok_or_else(missing)?;
    Ok(Place {
        team,
        name: row.get("name"),
        who,
        role: Role::read(row.get("role")).ok_or_else(missing)?,
        controls: controls::load(db, team).await?,
    })
}

/// Where a reply is made: the member who asked, or the team itself, whose shared Fellow the clock started. The team
/// standing in its own place has a member's rights and no more. Never for a caller: nobody signs in as a team.
pub async fn working_place(db: &PgPool, team: Uuid, account: Uuid) -> Result<Place> {
    if account != team {
        return place(db, team, account).await;
    }
    let name: String = sqlx::query_scalar("SELECT name FROM core.team WHERE id = $1 AND closed_at IS NULL")
        .bind(team)
        .fetch_optional(db)
        .await?
        .ok_or_else(missing)?;
    Ok(Place {
        team,
        name,
        who: team,
        role: Role::Member,
        controls: controls::load(db, team).await?,
    })
}

impl Place {
    /// The person may do this here, or a 403 that says who can.
    pub fn need(&self, act: Act) -> Result<()> {
        if rules::may(self.role, act) {
            return Ok(());
        }
        let who = if act == Act::Own {
            "Only the team's owner can do this"
        } else {
            "Only the team's owner or an admin can do this"
        };
        Err(Error(StatusCode::FORBIDDEN, who.into()))
    }
}

/// A session's title as `$2` may see it, for a query with `c` (`core.chat`) and `b` (`core.chat_brain`). A new session's
/// own title is the first words its member wrote, so anyone else gets the one written for the Brain, or none.
pub const TITLE_FOR: &str = "CASE WHEN c.member_id = $2 THEN c.title ELSE coalesce(nullif(b.title, ''), 'Private session') END";

/// Everyone in the team now.
pub async fn members(db: &PgPool, team: Uuid) -> Result<Vec<Uuid>> {
    Ok(
        sqlx::query_scalar("SELECT account_id FROM core.team_member WHERE team_id = $1 AND removed_at IS NULL")
            .bind(team)
            .fetch_all(db)
            .await?,
    )
}

/// Tells every member's open screens that `what` changed (`people`, `notes`, `sessions`, `fellows`, `credit`, `controls`, `team`).
/// Only that it changed: the screen reads it through the core, which checks again.
pub async fn ping(db: &PgPool, realtime: &Realtime, team: Uuid, what: &str) {
    match members(db, team).await {
        Ok(accounts) => realtime.ping(accounts, json!({"kind": "team", "team": team, "what": what})),
        Err(error) => tracing::warn!(error = %error.1, "a team ping was not sent"),
    }
}

/// One line in the team's activity list, in the same transaction as what it tells of.
pub async fn event(tx: &mut Transaction<'_, Postgres>, team: Uuid, actor: Option<Uuid>, kind: &str, detail: Value) -> Result<()> {
    sqlx::query("INSERT INTO core.team_event (team_id, actor_id, kind, detail) VALUES ($1, $2, $3, $4)")
        .bind(team)
        .bind(actor)
        .bind(kind)
        .bind(detail)
        .execute(&mut **tx)
        .await?;
    Ok(())
}

/// Remembers that a session read or changed a shared thing, for the Brain's lines.
pub async fn touch(db: &PgPool, team: Uuid, chat: Uuid, kind: &str, thing: Uuid, changed: bool) -> Result<()> {
    sqlx::query(
        "INSERT INTO core.team_touch (chat_id, team_id, kind, thing_id, changed) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (chat_id, kind, thing_id) DO UPDATE SET changed = core.team_touch.changed OR EXCLUDED.changed, at = now()",
    )
    .bind(chat)
    .bind(team)
    .bind(kind)
    .bind(thing)
    .bind(changed)
    .execute(db)
    .await?;
    Ok(())
}
