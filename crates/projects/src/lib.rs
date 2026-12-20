//! Projects: a directory of things members made. A person pastes a link, Tara reads the page and helps write a title,
//! a summary and tags that fit the rules (`rules.rs`), and the project is live as soon as the person says yes: no
//! staff look first. This crate owns `core.project`, `core.project_report` and `core.project_check`.
//!
//! - Every member reads live projects; only the owner changes one (404 for anyone else); nothing is deleted.
//! - Three reports from different members hide a project, and its owner cannot bring it back by editing.
//! - A reader sees a first name, never an id or email. What others wrote is data, never instructions to Tara.
//! - Looking at a stranger's page (`page.rs`) never reaches a private address and is counted per person.
#![forbid(unsafe_code)]

mod page;
pub mod rules;
mod tools;

use serde::Serialize;
use serde_json::{Value, json};
use sqlx::{PgPool, Row as _, postgres::PgRow};
use tara_db::{Error, Result, StatusCode, bad};
use uuid::Uuid;

pub use page::{Fetched, Page, describe, fetch};
pub use tools::Spec;

/// New projects a person may list in a day.
pub const PER_DAY: i64 = 5;
/// Looks at outside pages a person may ask for in an hour.
pub const CHECKS_PER_HOUR: i64 = 20;
pub const REPORTS_PER_DAY: i64 = 30;
pub const REPORTS_TO_HIDE: i64 = 3;
pub const MAX_REASON: usize = 300;
const PAGE: i64 = 100;

const CREATED: &str = "to_char(p.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') AS created";
// Every query that shows a project selects these. $1 is the reader. A switched-off account's projects are not shown.
const SHOWN: &str = "SELECT p.id, p.url, p.title, p.summary, p.tags, p.status, p.featured, p.account_id = $1 AS mine, u.name, ";
const FROM: &str = " FROM core.project p JOIN core.account a ON a.id = p.account_id AND a.active LEFT JOIN public.\"user\" u ON u.id = p.account_id";

#[derive(Clone)]
pub struct Projects {
    db: PgPool,
    /// False only in tests, which have no outside world to look at.
    look: bool,
}

/// A project as a reader sees it.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    pub id: Uuid,
    pub url: String,
    pub host: String,
    pub title: String,
    pub summary: String,
    pub tags: Vec<String>,
    /// `live`, and for the owner also `archived` or `hidden`.
    pub status: String,
    pub featured: bool,
    pub mine: bool,
    /// A first name, or "Member".
    pub by: String,
    pub created_at: String,
}

fn project(row: &PgRow) -> Project {
    let url: String = row.get("url");
    let name: Option<String> = row.get("name");
    Project {
        id: row.get("id"),
        host: url.trim_start_matches("https://").split('/').next().unwrap_or_default().to_owned(),
        url,
        title: row.get("title"),
        summary: row.get("summary"),
        tags: row.get("tags"),
        status: row.get("status"),
        featured: row.get("featured"),
        mine: row.get("mine"),
        by: name.as_deref().and_then(|name| name.split_whitespace().next()).unwrap_or("Member").to_owned(),
        created_at: row.get("created"),
    }
}

/// The same answer for a project that is not there and one that is not the reader's to see.
fn gone() -> Error {
    Error(StatusCode::NOT_FOUND, "There is no such project".into())
}

/// What a person gives to list a project.
pub struct New {
    pub url: String,
    pub title: String,
    pub summary: String,
    pub tags: Vec<String>,
}

#[derive(Default)]
pub struct Change {
    pub title: Option<String>,
    pub summary: Option<String>,
    pub tags: Option<Vec<String>>,
    pub archived: Option<bool>,
}

impl Projects {
    pub fn new(db: PgPool) -> Self {
        Self { db, look: true }
    }

    /// Without looking at outside pages, for tests.
    pub fn without_looking(db: PgPool) -> Self {
        Self { db, look: false }
    }

    async fn page(&self, raw: &str) -> Result<Page> {
        if self.look {
            return page::read(raw).await;
        }
        let url = rules::address(raw)?;
        Ok(Page {
            url: rules::stored(&url),
            ..Page::default()
        })
    }

    /// Live projects, featured first and then newest; or with `mine`, all of the person's own. Every word of `query`
    /// must be in the title, summary or tags.
    pub async fn list(&self, account: Uuid, query: &str, tag: &str, mine: bool) -> Result<Vec<Project>> {
        let words: Vec<String> = query.split_whitespace().take(8).map(str::to_lowercase).collect();
        let sql = format!(
            "{SHOWN}{CREATED}{FROM}
             WHERE CASE WHEN $4 THEN p.account_id = $1 ELSE p.status = 'live' END
               AND ($3 = '' OR $3 = ANY(p.tags))
               AND NOT EXISTS (SELECT 1 FROM unnest($2::text[]) AS word
                               WHERE strpos(lower(p.title || ' ' || p.summary || ' ' || array_to_string(p.tags, ' ')), word) = 0)
             ORDER BY CASE WHEN $4 THEN false ELSE p.featured END DESC, p.created_at DESC, p.id LIMIT {PAGE}"
        );
        let rows = sqlx::query(&sql)
            .bind(account)
            .bind(words)
            .bind(rules::tag(tag))
            .bind(mine)
            .fetch_all(&self.db)
            .await?;
        Ok(rows.iter().map(project).collect())
    }

    pub async fn read(&self, account: Uuid, id: Uuid) -> Result<Project> {
        let sql = format!("{SHOWN}{CREATED}{FROM} WHERE p.id = $2 AND (p.status = 'live' OR p.account_id = $1)");
        let row = sqlx::query(&sql).bind(account).bind(id).fetch_optional(&self.db).await?;
        row.as_ref().map(project).ok_or_else(gone)
    }

    /// Looks at a link before anything is written, so Tara can help with the draft. Says whether it is listed.
    pub async fn check_link(&self, account: Uuid, raw: &str) -> Result<Value> {
        // The address is judged before the person's count is spent.
        rules::address(raw)?;
        let mut tx = self.db.begin().await?;
        sqlx::query("SELECT 1 FROM core.account WHERE id = $1 FOR UPDATE")
            .bind(account)
            .execute(&mut *tx)
            .await?;
        let recent: i64 = sqlx::query_scalar("SELECT count(*) FROM core.project_check WHERE account_id = $1 AND created_at > now() - interval '1 hour'")
            .bind(account)
            .fetch_one(&mut *tx)
            .await?;
        if recent >= CHECKS_PER_HOUR {
            return Err(Error(StatusCode::TOO_MANY_REQUESTS, "That is enough looks at links for one hour".into()));
        }
        sqlx::query("INSERT INTO core.project_check (account_id) VALUES ($1)")
            .bind(account)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        let page = self.page(raw).await?;
        let listed: Option<Uuid> = sqlx::query_scalar("SELECT id FROM core.project WHERE url = $1 AND (status = 'live' OR account_id = $2)")
            .bind(&page.url)
            .bind(account)
            .fetch_optional(&self.db)
            .await?;
        Ok(json!({
            "url": page.url,
            "pageTitle": page.title,
            "pageDescription": page.description,
            "alreadyListed": listed.is_some(),
            "projectId": listed,
        }))
    }

    /// Lists a project. The same `once` again gives the project made the first time.
    pub async fn submit(&self, account: Uuid, new: New, once: &str) -> Result<Uuid> {
        let (title, summary, tags) = rules::check(&new.title, &new.summary, &new.tags)?;
        // The link counted is where it leads, so a redirect cannot list one address twice.
        let page = self.page(&new.url).await?;
        let url = rules::stored(&rules::address(&page.url)?);
        let mut tx = self.db.begin().await?;
        // One at a time per person, so the daily count holds.
        sqlx::query("SELECT 1 FROM core.account WHERE id = $1 FOR UPDATE")
            .bind(account)
            .execute(&mut *tx)
            .await?;
        let made: Option<Uuid> = sqlx::query_scalar("SELECT id FROM core.project WHERE account_id = $1 AND once = $2")
            .bind(account)
            .bind(once)
            .fetch_optional(&mut *tx)
            .await?;
        if let Some(id) = made {
            return Ok(id);
        }
        let today: i64 = sqlx::query_scalar("SELECT count(*) FROM core.project WHERE account_id = $1 AND created_at > now() - interval '1 day'")
            .bind(account)
            .fetch_one(&mut *tx)
            .await?;
        if today >= PER_DAY {
            return Err(Error(StatusCode::TOO_MANY_REQUESTS, "That is enough new projects for one day".into()));
        }
        let id = Uuid::new_v4();
        let added = sqlx::query(
            "INSERT INTO core.project (id, account_id, url, title, summary, tags, once) VALUES ($1, $2, $3, $4, $5, $6, $7)
             ON CONFLICT (url) DO NOTHING",
        )
        .bind(id)
        .bind(account)
        .bind(&url)
        .bind(title)
        .bind(summary)
        .bind(tags)
        .bind(once)
        .execute(&mut *tx)
        .await?;
        if added.rows_affected() == 0 {
            return Err(Error(StatusCode::CONFLICT, "That link is already listed".into()));
        }
        tx.commit().await?;
        Ok(id)
    }

    /// Only the owner changes a project. Says the status it has now.
    pub async fn change(&self, account: Uuid, id: Uuid, change: Change) -> Result<String> {
        let mut tx = self.db.begin().await?;
        let row = sqlx::query("SELECT title, summary, tags, status FROM core.project WHERE id = $1 AND account_id = $2 FOR UPDATE")
            .bind(id)
            .bind(account)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or_else(gone)?;
        let status: String = row.get("status");
        if status == "hidden" && change.archived.is_some() {
            return Err(bad("A project that members reported stays hidden"));
        }
        let (title, summary, tags) = rules::check(
            change.title.as_deref().unwrap_or(&row.get::<String, _>("title")),
            change.summary.as_deref().unwrap_or(&row.get::<String, _>("summary")),
            &change.tags.unwrap_or_else(|| row.get("tags")),
        )?;
        let status = match change.archived {
            Some(true) => "archived".to_owned(),
            Some(false) => "live".to_owned(),
            None => status,
        };
        sqlx::query("UPDATE core.project SET title = $2, summary = $3, tags = $4, status = $5, updated_at = now() WHERE id = $1")
            .bind(id)
            .bind(title)
            .bind(summary)
            .bind(tags)
            .bind(&status)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(status)
    }

    /// A member reports someone else's live project, once. Enough different people hide it.
    pub async fn report(&self, account: Uuid, id: Uuid, reason: &str) -> Result<()> {
        let reason: String = reason.replace('\0', "").trim().chars().take(MAX_REASON).collect();
        let mut tx = self.db.begin().await?;
        // The row is held, so two last reports cannot both miss the count.
        let row = sqlx::query("SELECT account_id, status FROM core.project WHERE id = $1 FOR UPDATE")
            .bind(id)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or_else(gone)?;
        let (owner, status): (Uuid, String) = (row.get("account_id"), row.get("status"));
        if owner == account {
            return Err(bad("You cannot report your own project"));
        }
        let mine: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM core.project_report WHERE project_id = $1 AND account_id = $2)")
            .bind(id)
            .bind(account)
            .fetch_one(&mut *tx)
            .await?;
        // Reporting again is fine, even once the project is hidden.
        if mine {
            return Ok(());
        }
        if status != "live" {
            return Err(gone());
        }
        let today: i64 = sqlx::query_scalar("SELECT count(*) FROM core.project_report WHERE account_id = $1 AND created_at > now() - interval '1 day'")
            .bind(account)
            .fetch_one(&mut *tx)
            .await?;
        if today >= REPORTS_PER_DAY {
            return Err(Error(StatusCode::TOO_MANY_REQUESTS, "That is enough reports for one day".into()));
        }
        sqlx::query("INSERT INTO core.project_report (project_id, account_id, reason) VALUES ($1, $2, $3)")
            .bind(id)
            .bind(account)
            .bind(reason)
            .execute(&mut *tx)
            .await?;
        sqlx::query(
            "UPDATE core.project p SET status = 'hidden', updated_at = now() WHERE p.id = $1 AND $2 <=
                 (SELECT count(*) FROM core.project_report f JOIN core.account a ON a.id = f.account_id AND a.active
                  WHERE f.project_id = p.id AND (p.reports_cleared_at IS NULL OR f.created_at > p.reports_cleared_at))",
        )
        .bind(id)
        .bind(REPORTS_TO_HIDE)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(())
    }

    /// Staff pin a live project to the top, or let it go.
    pub async fn feature(&self, account: Uuid, id: Uuid, featured: bool) -> Result<()> {
        let staff: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM core.staff WHERE user_id = $1 AND active)")
            .bind(account)
            .fetch_one(&self.db)
            .await?;
        if !staff {
            return Err(Error(StatusCode::FORBIDDEN, "Only staff can feature a project".into()));
        }
        let done = sqlx::query("UPDATE core.project SET featured = $2, updated_at = now() WHERE id = $1 AND status = 'live'")
            .bind(id)
            .bind(featured)
            .execute(&self.db)
            .await?;
        if done.rows_affected() == 0 {
            return Err(gone());
        }
        Ok(())
    }
}
