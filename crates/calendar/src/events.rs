//! Events: who sees them, who may change them, and what guests answer.
use std::collections::HashMap;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::{PgConnection, Row as _};
use tara_db::{Error, Result, StatusCode, bad};
use tara_people::Person;
use uuid::Uuid;

use crate::{Calendar, DAY, EVENTS_PER_DAY, ISO, MAX_DAYS_AHEAD, MAX_GUESTS, MAX_RANGE_DAYS, MAX_TITLE, gone, notes, one_at_a_time, refused, title};

const MIN_MINUTES: i64 = 5;
const MAX_MINUTES: i64 = 720;
/// A start this long ago still counts as now.
const LATE: i64 = 600;
const FEED: i64 = 500;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NewEvent {
    pub title: String,
    pub starts_at: String,
    pub minutes: i64,
    #[serde(default)]
    pub notes: String,
    /// Handles of listed members.
    #[serde(default)]
    pub guests: Vec<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct EventChange {
    pub event_id: Uuid,
    pub title: Option<String>,
    pub starts_at: Option<String>,
    pub minutes: Option<i64>,
    pub notes: Option<String>,
    /// Replaces the guest list.
    pub guests: Option<Vec<String>>,
}

#[derive(Clone, Copy, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Answer {
    Accept,
    Decline,
    Cancel,
    Restore,
}

#[derive(Serialize)]
pub struct Guest {
    #[serde(flatten)]
    pub person: Person,
    pub response: String,
}

/// One thing on a calendar: an event, or a booking made on a booking page.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Item {
    pub id: Uuid,
    pub source: &'static str,
    pub title: String,
    pub notes: String,
    pub starts_at: String,
    pub ends_at: String,
    pub status: String,
    /// The viewer made it.
    pub mine: bool,
    /// What a guest answered; null for the one who made it.
    pub response: Option<String>,
    pub organizer: String,
    pub guests: Vec<Guest>,
    #[serde(skip)]
    pub start: i64,
    #[serde(skip)]
    pub end: i64,
}

fn missing() -> Error {
    gone("Event")
}

fn length(minutes: i64) -> Result<i64> {
    if !(MIN_MINUTES..=MAX_MINUTES).contains(&minutes) {
        return Err(bad("An event lasts 5 minutes to 12 hours"));
    }
    Ok(minutes * 60)
}

fn when(start: i64, now: i64) -> Result<()> {
    if start < now - LATE {
        return Err(bad("That time has passed"));
    }
    if start > now + MAX_DAYS_AHEAD * DAY {
        return Err(bad("Pick a time within the next year"));
    }
    Ok(())
}

/// The event a request already made.
async fn made<'a>(db: impl sqlx::PgExecutor<'a>, account: Uuid, once: &str) -> Result<Option<Uuid>> {
    Ok(sqlx::query_scalar("SELECT id FROM core.event WHERE owner_id = $1 AND once = $2")
        .bind(account)
        .bind(once)
        .fetch_optional(db)
        .await?)
}

/// Puts these people on the event's list and takes everyone else off it. Someone put back answers again.
async fn invite(tx: &mut PgConnection, event: Uuid, guests: &[Uuid]) -> Result<()> {
    sqlx::query("UPDATE core.event_guest SET removed = true WHERE event_id = $1 AND NOT account_id = ANY($2)")
        .bind(event)
        .bind(guests)
        .execute(&mut *tx)
        .await?;
    sqlx::query(
        "INSERT INTO core.event_guest (event_id, account_id) SELECT $1, unnest($2::uuid[])
         ON CONFLICT (event_id, account_id) DO UPDATE SET removed = false,
             response = CASE WHEN core.event_guest.removed THEN 'pending' ELSE core.event_guest.response END",
    )
    .bind(event)
    .bind(guests)
    .execute(tx)
    .await?;
    Ok(())
}

impl Calendar {
    /// The members named by handle. One who is not listed, or blocked either way, does not exist to the caller.
    async fn guests(&self, account: Uuid, handles: &[String]) -> Result<Vec<Uuid>> {
        if handles.len() > MAX_GUESTS {
            return Err(bad("Invite at most 20 people"));
        }
        let mut found = Vec::new();
        for handle in handles {
            if handle.trim().is_empty() {
                continue;
            }
            let person = self.people.by_handle(account, handle).await.map_err(|error| match error.0 {
                StatusCode::NOT_FOUND => Error(error.0, format!("No member with the handle {}", handle.trim())),
                _ => error,
            })?;
            if person.person.id != account && !found.contains(&person.person.id) {
                found.push(person.person.id);
            }
        }
        Ok(found)
    }

    /// The owner and the guests still on the list.
    async fn everyone(&self, event: Uuid) -> Vec<Uuid> {
        sqlx::query_scalar(
            "SELECT owner_id FROM core.event WHERE id = $1
             UNION SELECT account_id FROM core.event_guest WHERE event_id = $1 AND NOT removed",
        )
        .bind(event)
        .fetch_all(&self.db)
        .await
        // The change is saved either way; a screen that is not told reads it when looked at.
        .map_err(Error::from)
        .unwrap_or_default()
    }

    /// Events and bookings that touch the time between two moments, soonest first.
    pub(crate) async fn items(&self, account: Uuid, from: i64, to: i64) -> Result<Vec<Item>> {
        // A guest who blocked the owner, or was blocked, no longer sees the event.
        let rows = sqlx::query(
            "SELECT e.id, e.owner_id, e.title, e.notes, e.status, g.response,
                    to_char(e.starts_at AT TIME ZONE 'UTC', $4) AS starts_at, to_char(e.ends_at AT TIME ZONE 'UTC', $4) AS ends_at,
                    extract(epoch FROM e.starts_at)::bigint AS starts, extract(epoch FROM e.ends_at)::bigint AS ends
             FROM core.event e
             LEFT JOIN core.event_guest g ON g.event_id = e.id AND g.account_id = $1 AND NOT g.removed
             WHERE (e.owner_id = $1 OR g.account_id IS NOT NULL)
               AND e.starts_at < to_timestamp($3) AND e.ends_at > to_timestamp($2)
               AND NOT EXISTS (SELECT 1 FROM core.block b WHERE (b.blocker_id = $1 AND b.blocked_id = e.owner_id) OR (b.blocked_id = $1 AND b.blocker_id = e.owner_id))
             ORDER BY e.starts_at LIMIT $5",
        )
        .bind(account)
        .bind(from)
        .bind(to)
        .bind(ISO)
        .bind(FEED)
        .fetch_all(&self.db)
        .await?;
        let ids: Vec<Uuid> = rows.iter().map(|row| row.get("id")).collect();
        let invited: Vec<(Uuid, Uuid, String)> =
            sqlx::query_as("SELECT event_id, account_id, response FROM core.event_guest WHERE event_id = ANY($1) AND NOT removed ORDER BY account_id")
                .bind(&ids)
                .fetch_all(&self.db)
                .await?;
        let mut wanted: Vec<Uuid> = invited.iter().map(|(_, guest, _)| *guest).collect();
        wanted.extend(rows.iter().map(|row| row.get::<Uuid, _>("owner_id")));
        let who: HashMap<Uuid, Person> = self.people.some(&wanted).await?.into_iter().map(|person| (person.id, person)).collect();
        let name = |id: &Uuid| who.get(id).map_or_else(|| "Member".to_owned(), |person| person.name.clone());
        let mut items: Vec<Item> = rows
            .iter()
            .map(|row| {
                let id: Uuid = row.get("id");
                let owner: Uuid = row.get("owner_id");
                Item {
                    id,
                    source: "event",
                    title: row.get("title"),
                    notes: row.get("notes"),
                    starts_at: row.get("starts_at"),
                    ends_at: row.get("ends_at"),
                    status: row.get("status"),
                    mine: owner == account,
                    response: row.get("response"),
                    organizer: name(&owner),
                    guests: invited
                        .iter()
                        .filter(|(event, _, _)| *event == id)
                        .filter_map(|(_, guest, response)| {
                            Some(Guest {
                                person: who.get(guest)?.clone(),
                                response: response.clone(),
                            })
                        })
                        .collect(),
                    start: row.get("starts"),
                    end: row.get("ends"),
                }
            })
            .collect();
        items.extend(self.bookings(account, from, to).await?);
        items.sort_by_key(|item| (item.start, item.id));
        Ok(items)
    }

    /// Bookings that stand, on either side of them. Changing them stays with the booking page.
    async fn bookings(&self, account: Uuid, from: i64, to: i64) -> Result<Vec<Item>> {
        let rows = sqlx::query(
            "SELECT b.id, b.title, b.note, u.name AS other,
                    to_char(b.starts_at AT TIME ZONE 'UTC', $4) AS starts_at, to_char(b.ends_at AT TIME ZONE 'UTC', $4) AS ends_at,
                    extract(epoch FROM b.starts_at)::bigint AS starts, extract(epoch FROM b.ends_at)::bigint AS ends
             FROM public.booking b
             LEFT JOIN public.\"user\" u ON u.id = CASE WHEN b.host_id = $1 THEN b.guest_id ELSE b.host_id END
             WHERE (b.host_id = $1 OR b.guest_id = $1) AND b.cancelled_at IS NULL
               AND b.starts_at < to_timestamp($3) AND b.ends_at > to_timestamp($2)
             ORDER BY b.starts_at LIMIT $5",
        )
        .bind(account)
        .bind(from)
        .bind(to)
        .bind(ISO)
        .bind(FEED)
        .fetch_all(&self.db)
        .await?;
        Ok(rows
            .iter()
            .map(|row| Item {
                id: row.get("id"),
                source: "booking",
                title: row.get("title"),
                notes: row.get("note"),
                starts_at: row.get("starts_at"),
                ends_at: row.get("ends_at"),
                status: "confirmed".into(),
                mine: false,
                response: None,
                organizer: row.get::<Option<String>, _>("other").unwrap_or_else(|| "Member".into()),
                guests: Vec::new(),
                start: row.get("starts"),
                end: row.get("ends"),
            })
            .collect())
    }

    /// The calendar between two moments (the next two weeks when none are given), and the invitations not answered.
    pub async fn feed(&self, account: Uuid, from: Option<&str>, to: Option<&str>) -> Result<Value> {
        let from = match from {
            Some(text) => self.moment(text).await?,
            None => self.now().await?,
        };
        let to = match to {
            Some(text) => self.moment(text).await?,
            None => from + 14 * DAY,
        };
        if to <= from || to - from > MAX_RANGE_DAYS * DAY {
            return Err(bad("Ask for up to 62 days"));
        }
        let items = self.items(account, from, to).await?;
        let now = self.now().await?;
        let requests: Vec<Value> = self
            .items(account, now, now + MAX_DAYS_AHEAD * DAY)
            .await?
            .into_iter()
            .filter(|item| item.response.as_deref() == Some("pending") && item.status == "confirmed")
            .map(|item| json!(item))
            .collect();
        Ok(json!({"items": items, "requests": requests}))
    }

    /// Makes an event, once per `once`.
    pub async fn create(&self, account: Uuid, new: NewEvent, once: &str) -> Result<Uuid> {
        let (name, about) = (title(&new.title, MAX_TITLE)?.to_owned(), notes(&new.notes)?.to_owned());
        let seconds = length(new.minutes)?;
        let start = self.moment(&new.starts_at).await?;
        // Everything read from another connection is read before the transaction takes one.
        if let Some(id) = made(&self.db, account, once).await? {
            return Ok(id);
        }
        when(start, self.now().await?)?;
        let guests = self.guests(account, &new.guests).await?;
        let mut tx = self.db.begin().await?;
        one_at_a_time(&mut tx, account).await?;
        // Asked again under the lock: the same request may have run meanwhile.
        if let Some(id) = made(&mut *tx, account, once).await? {
            return Ok(id);
        }
        let today: i64 = sqlx::query_scalar("SELECT count(*) FROM core.event WHERE owner_id = $1 AND created_at > now() - interval '1 day'")
            .bind(account)
            .fetch_one(&mut *tx)
            .await?;
        if today >= EVENTS_PER_DAY {
            return Err(Error(StatusCode::TOO_MANY_REQUESTS, "That is a lot of events for one day. Try tomorrow".into()));
        }
        let id = Uuid::new_v4();
        sqlx::query(
            "INSERT INTO core.event (id, owner_id, title, notes, starts_at, ends_at, once)
             VALUES ($1, $2, $3, $4, to_timestamp($5), to_timestamp($6), $7)",
        )
        .bind(id)
        .bind(account)
        .bind(name)
        .bind(about)
        .bind(start)
        .bind(start + seconds)
        .bind(once)
        .execute(&mut *tx)
        .await?;
        invite(&mut tx, id, &guests).await?;
        tx.commit().await?;
        self.invited(id, &guests).await;
        self.tell(guests.into_iter().chain([account]));
        Ok(id)
    }

    /// Only the owner. A new time asks every guest again.
    pub async fn change(&self, account: Uuid, change: EventChange) -> Result<()> {
        let name = change.title.as_deref().map(|text| title(text, MAX_TITLE)).transpose()?;
        let about = change.notes.as_deref().map(notes).transpose()?;
        let seconds = change.minutes.map(length).transpose()?;
        let start = match &change.starts_at {
            Some(text) => Some(self.moment(text).await?),
            None => None,
        };
        let guests = match &change.guests {
            Some(handles) => Some(self.guests(account, handles).await?),
            None => None,
        };
        let before = self.everyone(change.event_id).await;
        let now = self.now().await?;
        let mut tx = self.db.begin().await?;
        let row = sqlx::query(
            "SELECT status, extract(epoch FROM starts_at)::bigint AS starts, extract(epoch FROM ends_at)::bigint AS ends
             FROM core.event WHERE id = $1 AND owner_id = $2 FOR UPDATE",
        )
        .bind(change.event_id)
        .bind(account)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(missing)?;
        if row.get::<String, _>("status") == "cancelled" {
            return Err(refused("Restore the event before changing it"));
        }
        let (old_start, old_end): (i64, i64) = (row.get("starts"), row.get("ends"));
        let new_start = start.unwrap_or(old_start);
        let new_end = new_start + seconds.unwrap_or(old_end - old_start);
        let moved = (new_start, new_end) != (old_start, old_end);
        if new_start != old_start {
            when(new_start, now)?;
        }
        sqlx::query(
            "UPDATE core.event SET title = coalesce($2, title), notes = coalesce($3, notes),
                    starts_at = to_timestamp($4), ends_at = to_timestamp($5), updated_at = now() WHERE id = $1",
        )
        .bind(change.event_id)
        .bind(name)
        .bind(about)
        .bind(new_start)
        .bind(new_end)
        .execute(&mut *tx)
        .await?;
        if let Some(guests) = &guests {
            invite(&mut tx, change.event_id, guests).await?;
        }
        if moved {
            sqlx::query("UPDATE core.event_guest SET response = 'pending' WHERE event_id = $1")
                .bind(change.event_id)
                .execute(&mut *tx)
                .await?;
        }
        tx.commit().await?;
        // Those taken off the list hear of it too.
        let mut heard = self.everyone(change.event_id).await;
        heard.extend(before);
        heard.sort();
        heard.dedup();
        self.tell(heard);
        Ok(())
    }

    /// A guest accepts or declines. The owner cancels or restores; a cancelled event is kept.
    pub async fn answer(&self, account: Uuid, event: Uuid, answer: Answer) -> Result<()> {
        let mut tx = self.db.begin().await?;
        let row = sqlx::query(
            "SELECT e.owner_id, e.status, e.ends_at < now() AS over, g.account_id AS guest FROM core.event e
             LEFT JOIN core.event_guest g ON g.event_id = e.id AND g.account_id = $2 AND NOT g.removed
             WHERE e.id = $1 AND (e.owner_id = $2 OR g.account_id IS NOT NULL)
               AND NOT EXISTS (SELECT 1 FROM core.block b WHERE (b.blocker_id = $2 AND b.blocked_id = e.owner_id) OR (b.blocked_id = $2 AND b.blocker_id = e.owner_id))
             FOR UPDATE OF e",
        )
        .bind(event)
        .bind(account)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(missing)?;
        let owner = row.get::<Uuid, _>("owner_id") == account;
        let cancelled = row.get::<String, _>("status") == "cancelled";
        let over: bool = row.get("over");
        let sql = match answer {
            Answer::Cancel | Answer::Restore if !owner => return Err(refused("Only the person who made it can do that")),
            Answer::Accept | Answer::Decline if owner => return Err(refused("You made this event. Cancel it instead")),
            Answer::Accept | Answer::Decline if cancelled || over => return Err(refused("This event is no longer open")),
            Answer::Restore if over => return Err(refused("A past event cannot be restored")),
            Answer::Cancel => "UPDATE core.event SET status = 'cancelled', updated_at = now() WHERE id = $1 AND $2::uuid IS NOT NULL",
            Answer::Restore => "UPDATE core.event SET status = 'confirmed', updated_at = now() WHERE id = $1 AND $2::uuid IS NOT NULL",
            Answer::Accept => "UPDATE core.event_guest SET response = 'accepted' WHERE event_id = $1 AND account_id = $2",
            Answer::Decline => "UPDATE core.event_guest SET response = 'declined' WHERE event_id = $1 AND account_id = $2",
        };
        sqlx::query(sql).bind(event).bind(account).execute(&mut *tx).await?;
        tx.commit().await?;
        self.tell(self.everyone(event).await);
        Ok(())
    }
}
