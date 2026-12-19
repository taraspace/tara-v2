//! A person's calendar: events members invite each other to, and their own tasks. This crate owns `core.event`,
//! `core.event_guest` and `core.task`. An event is reached only by its owner and the guests invited to it, a task
//! only by its owner; to anyone else neither exists. Times are moments; a person's days are worked out in the time
//! zone the caller names. Bookings are made by the auth service and only read here, so a day shows as it is.
#![forbid(unsafe_code)]

mod events;
mod plan;
mod tasks;
mod tools;

use sqlx::{PgConnection, PgPool};
use tara_db::{Error, Result, StatusCode, bad};
use tara_people::People;
use tara_realtime::Realtime;
use uuid::Uuid;

pub use events::{Answer, EventChange, NewEvent};
pub use tasks::{NewTask, Status, TaskChange};
pub use tools::Spec;

pub const MAX_TITLE: usize = 120;
pub const MAX_TASK_TITLE: usize = 200;
pub const MAX_NOTES: usize = 2000;
pub const MAX_GUESTS: usize = 20;
pub const EVENTS_PER_DAY: i64 = 50;
pub const OPEN_TASKS: i64 = 500;
pub const MAX_RANGE_DAYS: i64 = 62;
const MAX_DAYS_AHEAD: i64 = 366;
const DAY: i64 = 86_400;
const ISO: &str = "YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"";

#[derive(Clone)]
pub struct Calendar {
    db: PgPool,
    people: People,
    live: Realtime,
    /// Told of each invitation, so the guest's TaraTeam agents on `calendar.invite` run.
    team: Option<tara_team::Team>,
}

impl Calendar {
    pub fn new(db: PgPool) -> Self {
        Self {
            people: People::new(db.clone()),
            db,
            live: Realtime::off(),
            team: None,
        }
    }

    /// Each guest invited to a new event gets `calendar.invite`.
    pub fn with_team(self, team: tara_team::Team) -> Self {
        Self { team: Some(team), ..self }
    }

    /// Ids only: the title and notes are the inviter's words, and an agent reads this. A failure is logged, never
    /// the caller's.
    async fn invited(&self, event: Uuid, guests: &[Uuid]) {
        let Some(team) = &self.team else { return };
        let detail = format!("You were invited to an event (event id {event}).");
        for guest in guests {
            if let Err(error) = team.emit(*guest, "calendar.invite", &event.to_string(), &detail).await {
                tracing::warn!(event = %event, error = %error.1, "team event not sent");
            }
        }
    }

    /// Open screens are pinged when someone's calendar changes.
    pub fn with_live(self, live: Realtime) -> Self {
        Self { live, ..self }
    }

    fn tell(&self, accounts: impl IntoIterator<Item = Uuid>) {
        self.live.ping(accounts, serde_json::json!({"kind": "calendar"}));
    }

    async fn now(&self) -> Result<i64> {
        Ok(sqlx::query_scalar("SELECT extract(epoch FROM now())::bigint").fetch_one(&self.db).await?)
    }

    /// A time such as `2026-12-05T09:30:00+06:30`, as seconds since 1970. It must say its offset: without one the
    /// database would guess.
    async fn moment(&self, text: &str) -> Result<i64> {
        let wrong = || bad("Give a time with its offset, such as 2026-12-05T09:30:00+06:30");
        if !has_offset(text) {
            return Err(wrong());
        }
        sqlx::query_scalar("SELECT extract(epoch FROM $1::timestamptz)::bigint")
            .bind(text)
            .fetch_one(&self.db)
            .await
            .map_err(|_| wrong())
    }

    /// Refuses anything that is not a real `YYYY-MM-DD` day.
    async fn day(&self, text: &str) -> Result<()> {
        let wrong = || bad("Give a day such as 2026-12-05");
        if !is_day(text) {
            return Err(wrong());
        }
        sqlx::query("SELECT $1::date").bind(text).execute(&self.db).await.map_err(|_| wrong())?;
        Ok(())
    }
}

fn is_day(text: &str) -> bool {
    let bytes = text.as_bytes();
    bytes.len() == 10
        && bytes.iter().enumerate().all(|(at, byte)| match at {
            4 | 7 => *byte == b'-',
            _ => byte.is_ascii_digit(),
        })
        && text.starts_with("20")
}

fn has_offset(text: &str) -> bool {
    let Some((day, time)) = text.split_at_checked(10).filter(|(_, rest)| rest.starts_with('T')) else {
        return false;
    };
    let offset = |time: &str| {
        time.ends_with('Z')
            || time
                .len()
                .checked_sub(6)
                .and_then(|at| time.get(at..))
                .is_some_and(|end| end.starts_with(['+', '-']) && end.as_bytes()[3] == b':')
    };
    is_day(day) && time.len() <= 25 && time.is_ascii() && offset(time)
}

fn gone(what: &str) -> Error {
    Error(StatusCode::NOT_FOUND, format!("{what} not found"))
}

fn refused(message: &str) -> Error {
    Error(StatusCode::CONFLICT, message.into())
}

fn title(text: &str, most: usize) -> Result<&str> {
    let text = text.trim();
    if text.is_empty() {
        return Err(bad("Give it a name"));
    }
    if text.chars().count() > most {
        return Err(bad(&format!("A title is at most {most} characters")));
    }
    Ok(text)
}

fn notes(text: &str) -> Result<&str> {
    let text = text.trim();
    if text.chars().count() > MAX_NOTES {
        return Err(bad("Notes are at most 2000 characters"));
    }
    Ok(text)
}

/// Held until the transaction ends, so one person's additions are counted one at a time.
async fn one_at_a_time(tx: &mut PgConnection, account: Uuid) -> Result<()> {
    sqlx::query("SELECT id FROM core.account WHERE id = $1 FOR NO KEY UPDATE")
        .bind(account)
        .execute(tx)
        .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_time_says_its_offset() {
        for good in ["2026-12-05T09:30:00Z", "2026-12-05T09:30+06:30", "2026-12-05T09:30:00.000-05:00"] {
            assert!(has_offset(good), "{good}");
        }
        for wrong in [
            "2026-12-05",
            "2026-12-05T09:30:00",
            "2026-12-05 09:30:00Z",
            "tomorrow",
            "2026-12-05T09-30",
            "€€€€€€€€€€€€",
        ] {
            assert!(!has_offset(wrong), "{wrong}");
        }
        assert!(is_day("2026-12-05") && !is_day("12-05-2026") && !is_day("2026-1-05") && !is_day("today"));
    }
}
