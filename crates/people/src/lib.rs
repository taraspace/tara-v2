//! People: what a member chooses to show of themselves, who can be found, and who has blocked whom.
//! This crate owns `core.profile` and `core.block`. Name and picture belong to sign-in and are only read.
#![forbid(unsafe_code)]

mod tools;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::{PgPool, Row as _, postgres::PgRow};
use tara_db::{Error, Result, StatusCode, bad};
use uuid::Uuid;

pub use tools::Spec;

/// Tags that would let someone pass for Taraspace or its staff. Compared without `-` and `_`, so `tara_support` is
/// refused with `tarasupport`.
const RESERVED: &[&str] = &[
    "admin",
    "administrator",
    "billing",
    "everyone",
    "help",
    "helpdesk",
    "mod",
    "moderator",
    "official",
    "owner",
    "root",
    "security",
    "staff",
    "support",
    "system",
    "tara",
    "taraadmin",
    "taraai",
    "tarabot",
    "tarahelp",
    "taraofficial",
    "tarasecurity",
    "taraspace",
    "taraspaceadmin",
    "taraspaceofficial",
    "taraspacesupport",
    "tarastaff",
    "tarasupport",
    "tarateam",
    "team",
];

const MAX_ABOUT: usize = 500;
const MAX_FOUND: i64 = 10;

#[derive(Clone)]
pub struct People {
    db: PgPool,
}

/// A member as another member sees them.
#[derive(Clone, Debug, Serialize)]
pub struct Person {
    pub id: Uuid,
    pub name: String,
    pub image: Option<String>,
    /// Only while they are listed.
    pub handle: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct Listed {
    #[serde(flatten)]
    pub person: Person,
    pub about: String,
}

#[derive(Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Change {
    pub handle: Option<String>,
    pub about: Option<String>,
    pub listed: Option<bool>,
}

// Every query that shows a person selects these.
const PERSON: &str = "a.id, u.name, u.image, CASE WHEN p.listed THEN p.handle END AS handle
     FROM core.account a
     LEFT JOIN public.\"user\" u ON u.id = a.id
     LEFT JOIN core.profile p ON p.account_id = a.id";

// Nobody who blocked the viewer, or whom the viewer blocked. $1 is the viewer.
const UNBLOCKED: &str = "NOT EXISTS (SELECT 1 FROM core.block b
     WHERE (b.blocker_id = $1 AND b.blocked_id = a.id) OR (b.blocker_id = a.id AND b.blocked_id = $1))";

fn person(row: &PgRow) -> Person {
    let name: Option<String> = row.get("name");
    let name = name.map(|name| name.trim().to_owned()).filter(|name| !name.is_empty());
    Person {
        id: row.get("id"),
        name: name.unwrap_or_else(|| "Member".into()),
        image: row.get("image"),
        handle: row.get("handle"),
    }
}

/// Lower case, without a leading `@`.
fn handle_of(text: &str) -> String {
    text.trim().trim_start_matches('@').to_lowercase()
}

fn valid_handle(handle: &str) -> bool {
    let plain = |c: char| c.is_ascii_lowercase() || c.is_ascii_digit();
    (3..=30).contains(&handle.len()) && handle.starts_with(plain) && handle.chars().all(|c| plain(c) || c == '_' || c == '-')
}

fn reserved(handle: &str) -> bool {
    let plain: String = handle.chars().filter(|c| !matches!(c, '-' | '_')).collect();
    RESERVED.contains(&plain.as_str())
}

/// What was typed, safe inside a LIKE pattern.
fn literal(text: &str) -> String {
    text.replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_")
}

fn nobody() -> Error {
    Error(StatusCode::NOT_FOUND, "No such person".into())
}

impl People {
    pub fn new(db: PgPool) -> Self {
        Self { db }
    }

    /// The people with these ids, in no particular order.
    pub async fn some(&self, ids: &[Uuid]) -> Result<Vec<Person>> {
        let sql = format!("SELECT {PERSON} WHERE a.id = ANY($1)");
        Ok(sqlx::query(&sql).bind(ids).fetch_all(&self.db).await?.iter().map(person).collect())
    }

    /// The member's own profile and the people they have blocked.
    pub async fn own(&self, account: Uuid) -> Result<Value> {
        let row = sqlx::query(
            "SELECT u.name, u.image, p.handle, coalesce(p.about, '') AS about, coalesce(p.listed, false) AS listed
             FROM core.account a LEFT JOIN public.\"user\" u ON u.id = a.id LEFT JOIN core.profile p ON p.account_id = a.id
             WHERE a.id = $1",
        )
        .bind(account)
        .fetch_optional(&self.db)
        .await?
        .ok_or_else(nobody)?;
        let sql = format!("SELECT {PERSON} JOIN core.block b ON b.blocked_id = a.id WHERE b.blocker_id = $1 ORDER BY b.created_at DESC");
        let blocked: Vec<Person> = sqlx::query(&sql).bind(account).fetch_all(&self.db).await?.iter().map(person).collect();
        Ok(json!({
            "profile": {
                "name": row.get::<Option<String>, _>("name"),
                "image": row.get::<Option<String>, _>("image"),
                "handle": row.get::<Option<String>, _>("handle"),
                "about": row.get::<String, _>("about"),
                "listed": row.get::<bool, _>("listed"),
            },
            "blocked": blocked,
        }))
    }

    /// Changes what is given and keeps the rest.
    pub async fn save(&self, account: Uuid, change: Change) -> Result<()> {
        let handle = change.handle.as_deref().map(handle_of);
        if handle.as_deref().is_some_and(|handle| !valid_handle(handle)) {
            return Err(bad("A tag is 3 to 30 letters, digits, - or _, and starts with a letter or digit"));
        }
        if let Some(wanted) = handle.as_deref().filter(|handle| reserved(handle)) {
            // Someone who had it before the name was kept back keeps it.
            let has: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM core.profile WHERE account_id = $1 AND handle = $2)")
                .bind(account)
                .bind(wanted)
                .fetch_one(&self.db)
                .await?;
            if !has {
                return Err(Error(StatusCode::CONFLICT, "That tag is kept by Taraspace. Pick another one".into()));
            }
        }
        let about = change.about.map(|about| about.trim().to_owned());
        if about.as_deref().is_some_and(|about| about.chars().count() > MAX_ABOUT) {
            return Err(bad("About is at most 500 characters"));
        }
        sqlx::query("INSERT INTO core.profile (account_id) VALUES ($1) ON CONFLICT DO NOTHING")
            .bind(account)
            .execute(&self.db)
            .await?;
        let saved = sqlx::query(
            "UPDATE core.profile SET handle = coalesce($2, handle), about = coalesce($3, about), listed = coalesce($4, listed), updated_at = now()
             WHERE account_id = $1",
        )
        .bind(account)
        .bind(handle)
        .bind(about)
        .bind(change.listed)
        .execute(&self.db)
        .await;
        match saved {
            Ok(_) => Ok(()),
            Err(error) => match error.as_database_error() {
                Some(refused) if refused.is_unique_violation() => Err(Error(StatusCode::CONFLICT, "That tag is taken".into())),
                Some(refused) if refused.constraint() == Some("profile_listed_has_handle") => Err(bad("Claim a tag before being listed")),
                _ => Err(error.into()),
            },
        }
    }

    /// Listed members by name or the start of a handle. Never the viewer.
    pub async fn find(&self, viewer: Uuid, query: &str) -> Result<Vec<Listed>> {
        let term: String = query.trim().chars().take(60).collect();
        let handle = handle_of(&term);
        if handle.chars().count() < 2 {
            return Err(bad("Type at least two characters"));
        }
        let sql = format!(
            "SELECT p.about, {PERSON}
             WHERE p.listed AND a.active AND a.id <> $1 AND (u.name ILIKE $2 OR p.handle LIKE $3) AND {UNBLOCKED}
             ORDER BY p.handle LIMIT $4"
        );
        let rows = sqlx::query(&sql)
            .bind(viewer)
            .bind(format!("%{}%", literal(&term)))
            .bind(format!("{}%", literal(&handle)))
            .bind(MAX_FOUND)
            .fetch_all(&self.db)
            .await?;
        Ok(rows
            .iter()
            .map(|row| Listed {
                person: person(row),
                about: row.get("about"),
            })
            .collect())
    }

    /// The listed member with this handle, unless either side blocked the other.
    pub async fn by_handle(&self, viewer: Uuid, handle: &str) -> Result<Listed> {
        let sql = format!("SELECT p.about, {PERSON} WHERE p.listed AND a.active AND p.handle = $2 AND {UNBLOCKED}");
        let row = sqlx::query(&sql)
            .bind(viewer)
            .bind(handle_of(handle))
            .fetch_optional(&self.db)
            .await?
            .ok_or_else(nobody)?;
        Ok(Listed {
            person: person(&row),
            about: row.get("about"),
        })
    }

    /// Blocks or unblocks by handle, or by the id a conversation shows for someone who is not listed.
    pub async fn block(&self, account: Uuid, who: &str, blocked: bool) -> Result<()> {
        let other: Option<Uuid> = match Uuid::parse_str(who.trim()) {
            Ok(id) => {
                sqlx::query_scalar("SELECT id FROM core.account WHERE id = $1")
                    .bind(id)
                    .fetch_optional(&self.db)
                    .await?
            }
            Err(_) => {
                sqlx::query_scalar("SELECT account_id FROM core.profile WHERE handle = $1 AND listed")
                    .bind(handle_of(who))
                    .fetch_optional(&self.db)
                    .await?
            }
        };
        let other = other.ok_or_else(nobody)?;
        if other == account {
            return Err(bad("Pick someone else"));
        }
        let sql = if blocked {
            "INSERT INTO core.block (blocker_id, blocked_id) VALUES ($1, $2) ON CONFLICT DO NOTHING"
        } else {
            "DELETE FROM core.block WHERE blocker_id = $1 AND blocked_id = $2"
        };
        sqlx::query(sql).bind(account).bind(other).execute(&self.db).await?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn handles_are_lower_case_and_plain() {
        assert_eq!(handle_of(" @Ada_L "), "ada_l");
        assert!(valid_handle("ada_l") && valid_handle("a-1"));
        for bad in ["ab", "-ada", "_ada", "ada l", "ada.l", "ädä", &"a".repeat(31)] {
            assert!(!valid_handle(bad), "{bad}");
        }
        for kept in ["tara", "admin", "tara_support", "t-a-r-a"] {
            assert!(reserved(kept), "{kept}");
        }
        assert!(!reserved("aungkomyint") && !reserved("tarafan"));
        assert_eq!(literal("a_b%"), "a\\_b\\%");
    }
}
