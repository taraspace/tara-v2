//! Fellows in a team: the one the whole team shares, and members' own. The team pays for both. The same actions as a
//! person's fellows (`tools.rs`), with a team's rules in front; every way in passes `run_in`.
//!
//! - The shared one: everyone reads it and talks to it, and may give it something to do once. The owner and admins
//!   make it, change it and set what repeats.
//! - A member's own: theirs alone, as many as the team allows. The owner and admins see that it exists and may pause
//!   it. When its maker leaves it stops, and an admin may hand its tasks to the shared one.
use axum::{
    Json, Router,
    extract::{Path, State},
    http::HeaderMap,
    routing::{get, post},
};
use chrono::Utc;
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::Row as _;
use tara_db::{Error, Result, StatusCode, bad};
use tara_teams::{Act, Place, Teams};
use uuid::Uuid;

use crate::{
    Fellows, Keeper, MAX_TASKS, NewTask, SessionMode, missing,
    schedule::{Rule, Schedule},
    tools::{Add, Create, Pick, StopTask, Update, parse},
};

/// A team's own actions beside the shared list in `tools.rs`.
const LIST: &str = "list_fellows";
const ADOPT: &str = "adopt_fellow";

pub fn router(teams: Teams, fellows: Fellows) -> Router {
    Router::new()
        .route("/v1/teams/{id}/fellows", get(list))
        .route("/v1/teams/{id}/fellows/{action}", post(act))
        .with_state((teams, fellows))
}

async fn list(State((teams, fellows)): State<(Teams, Fellows)>, headers: HeaderMap, Path(id): Path<Uuid>) -> Result<Json<Value>> {
    let place = teams.stand(&headers, id).await?;
    Ok(Json(fellows.run_in(&place, LIST, json!({})).await?))
}

/// Pressing the button is the person's yes, so nothing here asks again.
async fn act(
    State((teams, fellows)): State<(Teams, Fellows)>,
    headers: HeaderMap,
    Path((id, action)): Path<(Uuid, String)>,
    Json(arguments): Json<Value>,
) -> Result<Json<Value>> {
    let place = teams.stand(&headers, id).await?;
    let name = match action.as_str() {
        "adopt" => ADOPT,
        action => fellows
            .specs()
            .into_iter()
            .find(|spec| spec.action == action)
            .map(|spec| spec.name)
            .ok_or_else(|| Error(StatusCode::NOT_FOUND, "There is no such action".into()))?,
    };
    Ok(Json(fellows.run_in(&place, name, arguments).await?))
}

#[derive(Deserialize)]
struct NewInTeam {
    /// Make the team's shared Fellow, not one of the member's own.
    #[serde(default)]
    shared: bool,
    #[serde(flatten)]
    rest: Value,
}

/// One of the team's fellows, as the person stands to it.
struct Found {
    keeper: Keeper,
    name: String,
    /// Its maker is not in the team any more.
    left: bool,
    held: bool,
}

fn keeper(place: &Place, member: Option<Uuid>) -> Keeper {
    Keeper {
        account: place.team,
        member,
        team: true,
    }
}

fn forbidden(why: &str) -> Error {
    Error(StatusCode::FORBIDDEN, why.into())
}

/// How often a task may run here.
fn pace(place: &Place, schedule: &Schedule) -> Result<()> {
    let minutes = place.controls.fellows_every;
    if schedule.min_gap(Utc::now()) >= minutes * 60 {
        return Ok(());
    }
    let often = match minutes {
        1440 => "day".to_owned(),
        60 => "hour".to_owned(),
        _ => format!("{minutes} minutes"),
    };
    Err(bad(&format!("In this team a task runs every {often} at the most often")))
}

impl Fellows {
    /// Runs one action for the member standing in `place`.
    pub async fn run_in(&self, place: &Place, name: &str, arguments: Value) -> Result<Value> {
        let lead = place.need(Act::Control).is_ok();
        let on = || {
            if place.controls.fellows {
                Ok(())
            } else {
                Err(forbidden("Fellows are turned off in this team. The owner or an admin can turn them on."))
            }
        };
        let now = Utc::now();
        match name {
            LIST => {
                if arguments.as_object().is_none_or(|given| !given.is_empty()) {
                    return Err(bad("Invalid arguments"));
                }
                self.list_in(place, lead).await
            }
            "create_fellow" => {
                on()?;
                let NewInTeam { shared, rest } = parse(arguments)?;
                let input: Create = parse(rest)?;
                let new = input.new_fellow();
                for task in &new.tasks {
                    pace(place, &task.schedule)?;
                }
                let (member, most, full) = if shared {
                    place.need(Act::Control)?;
                    (None, 1, "This team already has its shared Fellow".to_owned())
                } else {
                    let each = place.controls.fellows_each;
                    let full = match each {
                        0 => "In this team only the shared Fellow is allowed".to_owned(),
                        1 => "In this team you may have one Fellow of your own".to_owned(),
                        _ => format!("In this team you may have {each} Fellows of your own"),
                    };
                    (Some(place.who), each, full)
                };
                let made = self.create_for(keeper(place, member), new, now, most, &full).await?;
                self.line(place, "fellow_made", &made.name, shared).await;
                Ok(json!(made))
            }
            "update_fellow" => {
                let input: Update = parse(arguments)?;
                let found = self.find(place, input.fellow_id).await?;
                self.may_change(place, &found)?;
                let made = self.update(found.keeper, input.fellow_id, input.changes()).await?;
                self.shared_line(place, "fellow_changed", &found).await;
                Ok(json!(made))
            }
            "add_fellow_task" => {
                on()?;
                let input: Add = parse(arguments)?;
                let found = self.find(place, input.fellow_id).await?;
                // Anyone may ask the shared one for something once; what repeats is set by the owner and admins.
                let once = matches!(input.task.schedule.rule, Rule::At { .. });
                if !(once && found.keeper.member.is_none()) {
                    self.may_change(place, &found)?;
                }
                pace(place, &input.task.schedule)?;
                let made = self.add_task(found.keeper, input.fellow_id, input.task.new_task(), now).await?;
                self.shared_line(place, "fellow_task_added", &found).await;
                Ok(json!(made))
            }
            "stop_fellow_task" => {
                let task = parse::<StopTask>(arguments)?.task_id;
                let fellow: Option<Uuid> = sqlx::query_scalar("SELECT fellow_id FROM core.fellow_task WHERE id = $1 AND account_id = $2")
                    .bind(task)
                    .bind(place.team)
                    .fetch_optional(&self.db)
                    .await?;
                let found = self.find(place, fellow.ok_or_else(missing)?).await?;
                self.may_change(place, &found)?;
                let stopped = self.stop_task(found.keeper, task).await?;
                self.shared_line(place, "fellow_task_stopped", &found).await;
                Ok(json!(stopped))
            }
            "pause_fellow" => {
                let id = parse::<Pick>(arguments)?.fellow_id;
                let found = self.find(place, id).await?;
                if found.keeper.member == Some(place.who) {
                    // Pausing it again does not take over an admin's pause.
                    if !found.held {
                        self.pause_for(found.keeper, id, "Paused by you", None).await?;
                    }
                } else {
                    place.need(Act::Control)?;
                    let held = found.keeper.member.map(|_| place.who);
                    let why = if held.is_some() { "Paused by an admin" } else { "Paused" };
                    self.pause_for(found.keeper, id, why, held).await?;
                    self.line(place, "fellow_paused", &found.name, found.keeper.member.is_none()).await;
                }
                Ok(json!({"paused": id}))
            }
            "resume_fellow" => {
                on()?;
                let id = parse::<Pick>(arguments)?.fellow_id;
                let found = self.find(place, id).await?;
                if found.left {
                    return Err(bad("Its maker left the team. Hand its tasks to the shared Fellow instead."));
                }
                if found.keeper.member != Some(place.who) || found.held {
                    place.need(Act::Control)?;
                    self.line(place, "fellow_resumed", &found.name, found.keeper.member.is_none()).await;
                }
                self.resume(found.keeper, id, now).await?;
                Ok(json!({"resumed": id}))
            }
            "delete_fellow" => {
                let id = parse::<Pick>(arguments)?.fellow_id;
                let found = self.find(place, id).await?;
                // One whose maker is gone is the admins' to put away.
                if !(found.left && lead) {
                    self.may_change(place, &found)?;
                }
                self.delete(found.keeper, id).await?;
                self.line(place, "fellow_retired", &found.name, found.keeper.member.is_none()).await;
                Ok(json!({"deleted": id}))
            }
            ADOPT => {
                on()?;
                place.need(Act::Control)?;
                self.adopt(place, parse::<Pick>(arguments)?.fellow_id).await
            }
            _ => Err(Error(StatusCode::NOT_FOUND, "There is no such action".into())),
        }
    }

    /// Any fellow of this team, or a 404 that tells a member nothing about another's.
    async fn find(&self, place: &Place, id: Uuid) -> Result<Found> {
        let row = sqlx::query(
            "SELECT f.member_id, f.name, f.held_by IS NOT NULL AS held, f.member_id IS NOT NULL AND NOT EXISTS (
                 SELECT 1 FROM core.team_member m WHERE m.team_id = f.account_id AND m.account_id = f.member_id AND m.removed_at IS NULL) AS gone
             FROM core.fellow f WHERE f.id = $1 AND f.account_id = $2 AND f.archived_at IS NULL",
        )
        .bind(id)
        .bind(place.team)
        .fetch_optional(&self.db)
        .await?
        .ok_or_else(missing)?;
        let member: Option<Uuid> = row.get("member_id");
        if member.is_some_and(|maker| maker != place.who) && place.need(Act::Control).is_err() {
            return Err(missing());
        }
        Ok(Found {
            keeper: keeper(place, member),
            name: row.get("name"),
            left: row.get("gone"),
            held: row.get("held"),
        })
    }

    /// Its maker changes a member's; the owner and admins change the shared one, and only pause a member's.
    fn may_change(&self, place: &Place, found: &Found) -> Result<()> {
        match found.keeper.member {
            Some(maker) if maker == place.who => Ok(()),
            Some(_) => Err(forbidden("Only its maker can change this Fellow. You can pause it.")),
            None => place
                .need(Act::Control)
                .map_err(|_| forbidden("Only the owner or an admin changes the team's Fellow. You can ask it for something once.")),
        }
    }

    async fn list_in(&self, place: &Place, lead: bool) -> Result<Value> {
        let shared = self.list(keeper(place, None)).await?.into_iter().next();
        let mine = self.list(keeper(place, Some(place.who))).await?;
        let mut others = Vec::new();
        if lead {
            let rows = sqlx::query(
                "SELECT f.id, f.name, f.icon, f.enabled, f.paused_reason, coalesce(nullif(btrim(u.name), ''), 'Member') AS maker,
                        NOT EXISTS (SELECT 1 FROM core.team_member m WHERE m.team_id = f.account_id AND m.account_id = f.member_id
                            AND m.removed_at IS NULL) AS gone
                 FROM core.fellow f LEFT JOIN public.\"user\" u ON u.id = f.member_id
                 WHERE f.account_id = $1 AND f.member_id IS NOT NULL AND f.member_id <> $2 AND f.archived_at IS NULL ORDER BY f.created_at, f.id",
            )
            .bind(place.team)
            .bind(place.who)
            .fetch_all(&self.db)
            .await?;
            others = rows
                .iter()
                .map(|row| {
                    json!({"id": row.get::<Uuid, _>("id"), "name": row.get::<String, _>("name"), "icon": row.get::<String, _>("icon"),
                        "enabled": row.get::<bool, _>("enabled"), "pausedReason": row.get::<Option<String>, _>("paused_reason"),
                        "maker": row.get::<String, _>("maker"), "left": row.get::<bool, _>("gone")})
                })
                .collect();
        }
        let controls = &place.controls;
        let mut answer = json!({
            "on": controls.fellows, "each": controls.fellows_each, "every": controls.fellows_every, "lead": lead,
            "shared": shared, "fellows": mine, "others": others,
        });
        // What each runs on here may not be the usual model.
        let model = controls.fellow_model(&(self.model)()).to_owned();
        let named = |fellow: &mut Value| fellow["model"] = json!(model);
        if answer["shared"].is_object() {
            named(&mut answer["shared"]);
        }
        answer["fellows"].as_array_mut().into_iter().flatten().for_each(named);
        Ok(answer)
    }

    /// Gives the shared Fellow the tasks of one whose maker left, and puts that one away. Its conversations stay its
    /// maker's: only what to do and when moves.
    async fn adopt(&self, place: &Place, id: Uuid) -> Result<Value> {
        let found = self.find(place, id).await?;
        if !found.left {
            return Err(bad("Its maker is still in the team"));
        }
        let shared = self
            .list(keeper(place, None))
            .await?
            .into_iter()
            .next()
            .ok_or_else(|| bad("Make the team's shared Fellow first"))?;
        let tasks: Vec<_> = self.read(found.keeper, id).await?.tasks.into_iter().filter(|task| task.enabled).collect();
        let held = shared.tasks.iter().filter(|task| task.enabled).count();
        if (held + tasks.len()) as i64 > MAX_TASKS {
            return Err(bad("The shared Fellow has 20 tasks at most; stop some first"));
        }
        // Put away first, so doing this twice never adds the tasks twice.
        self.delete(found.keeper, id).await?;
        let mut moved = 0;
        for task in &tasks {
            let Ok(schedule) = serde_json::from_value::<Schedule>(task.schedule.clone()) else {
                continue;
            };
            let new = NewTask {
                brief: &task.brief,
                schedule,
                session_mode: SessionMode::Fresh,
                may_act: false,
            };
            match self.add_task(keeper(place, None), shared.id, new, Utc::now()).await {
                Ok(_) => moved += 1,
                Err(error) => tracing::warn!(error = %error.1, "a task was not handed over"),
            }
        }
        self.line(place, "fellow_adopted", &found.name, false).await;
        Ok(json!({"moved": moved}))
    }

    async fn shared_line(&self, place: &Place, kind: &str, found: &Found) {
        if found.keeper.member.is_none() {
            self.line(place, kind, &found.name, true).await;
        }
    }

    /// A line in the team's activity: which fellow, never what it was told.
    async fn line(&self, place: &Place, kind: &str, name: &str, shared: bool) {
        let written = async {
            let mut tx = self.db.begin().await?;
            tara_teams::event(&mut tx, place.team, Some(place.who), kind, json!({"name": name, "shared": shared})).await?;
            tx.commit().await?;
            Result::Ok(())
        };
        if let Err(error) = written.await {
            tracing::warn!(error = %error.1, "a team event was not saved");
        }
    }
}
