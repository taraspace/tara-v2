//! The queries. A Space is only ever reached through `open` (someone who may enter) or `owned` (its owner), and
//! to anyone else it does not exist.
use bytes::Bytes;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::{PgConnection, PgPool, Row as _, postgres::PgRow, types::Json};
use tara_db::{Error, Result, StatusCode, bad};
use uuid::Uuid;

use crate::{
    Spaces, media,
    rules::{self, Action, Door, FREE_BYTES, KEPT_BYTES, MAX_FILE, MAX_FILES_PER_SPACE, MAX_MEMBERS, MAX_SPACES, Standing},
};

const ISO: &str = "YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"";
const PAGE: i64 = 100;

/// Who is asking. `email` is set only when it has been verified, because invitations are by email.
#[derive(Clone, Copy, Default)]
pub(crate) struct Viewer<'a> {
    pub id: Option<Uuid>,
    pub email: Option<&'a str>,
    /// The share-link key they came with.
    pub link: Option<Uuid>,
}

#[derive(Debug)]
pub(crate) struct Space {
    pub id: Uuid,
    pub owner: Uuid,
    pub owner_name: String,
    pub slug: String,
    pub name: String,
    pub summary: String,
    pub welcome: String,
    pub door: Door,
    pub link_key: Uuid,
    pub uploads_from: String,
    pub uploads_seen_by: String,
    pub uploads_approval: bool,
    pub uploads_limit: i64,
    pub uploads_limit_each: i64,
    pub actions: Vec<Action>,
    pub archived: bool,
    pub updated_at: String,
}

#[derive(Debug, Serialize)]
pub(crate) struct Summary {
    pub slug: String,
    pub name: String,
    pub summary: String,
    pub owner: String,
    pub door: Door,
    pub archived: bool,
    pub updated_at: String,
}

impl Space {
    pub fn summary(&self) -> Summary {
        Summary {
            slug: self.slug.clone(),
            name: self.name.clone(),
            summary: self.summary.clone(),
            owner: self.owner_name.clone(),
            door: self.door,
            archived: self.archived,
            updated_at: self.updated_at.clone(),
        }
    }
}

#[derive(Debug)]
pub(crate) struct File {
    pub id: Uuid,
    pub uploader: Uuid,
    pub by: String,
    pub name: String,
    pub content_type: String,
    pub size: i64,
    pub state: String,
    pub audience: String,
    pub removed_by: Option<Uuid>,
    pub reports: i64,
    pub created_at: String,
}

impl File {
    pub fn key(&self, space: Uuid) -> String {
        format!("spaces/{space}/{}", self.id)
    }

    pub fn visible_to(&self, who: Standing, viewer: Option<Uuid>) -> bool {
        let own = viewer == Some(self.uploader);
        rules::may_see(who, own, &self.state, &self.audience, viewer.is_some() && self.removed_by == viewer)
    }
}

pub(crate) fn missing() -> Error {
    Error(StatusCode::NOT_FOUND, "No such Space".into())
}

pub(crate) fn no_file() -> Error {
    Error(StatusCode::NOT_FOUND, "No such file".into())
}

/// The first word of a name is all that is shown of a person.
fn first_name(name: Option<String>) -> String {
    name.as_deref().and_then(|name| name.split_whitespace().next()).unwrap_or("Someone").to_owned()
}

// $1 is the date format.
const SPACE: &str = "SELECT s.id, s.owner_id, u.name AS owner_name, s.slug, s.name, s.summary, s.welcome, s.door, s.link_key,
       s.uploads_from, s.uploads_seen_by, s.uploads_approval, s.uploads_limit, s.uploads_limit_each, s.actions,
       s.archived_at IS NOT NULL AS archived, to_char(s.updated_at AT TIME ZONE 'UTC', $1) AS updated_at
     FROM core.space s LEFT JOIN public.\"user\" u ON u.id = s.owner_id";

fn space(row: &PgRow) -> Space {
    Space {
        id: row.get("id"),
        owner: row.get("owner_id"),
        owner_name: first_name(row.get("owner_name")),
        slug: row.get("slug"),
        name: row.get("name"),
        summary: row.get("summary"),
        welcome: row.get("welcome"),
        door: Door::parse(row.get("door")),
        link_key: row.get("link_key"),
        uploads_from: row.get("uploads_from"),
        uploads_seen_by: row.get("uploads_seen_by"),
        uploads_approval: row.get("uploads_approval"),
        uploads_limit: row.get("uploads_limit"),
        uploads_limit_each: row.get("uploads_limit_each"),
        actions: row.get::<Json<Vec<Action>>, _>("actions").0,
        archived: row.get("archived"),
        updated_at: row.get("updated_at"),
    }
}

async fn by_slug(db: &PgPool, slug: &str) -> Result<Space> {
    let sql = format!("{SPACE} WHERE s.slug = $2");
    let row = sqlx::query(&sql).bind(ISO).bind(slug).fetch_optional(db).await?.ok_or_else(missing)?;
    Ok(space(&row))
}

async fn standing(db: &PgPool, space: &Space, viewer: Viewer<'_>) -> Result<Standing> {
    let invited: Option<bool> = match viewer.email {
        Some(email) => {
            sqlx::query_scalar("SELECT can_upload FROM core.space_member WHERE space_id = $1 AND email = $2 AND removed_at IS NULL")
                .bind(space.id)
                .bind(email)
                .fetch_optional(db)
                .await?
        }
        None => None,
    };
    Ok(Standing {
        signed_in: viewer.id.is_some(),
        owner: viewer.id == Some(space.owner),
        member: invited.is_some(),
        member_uploads: invited == Some(true),
        link: viewer.link == Some(space.link_key),
    })
}

/// A Space and how the viewer stands to it, whether or not they may enter. For the few routes that decide
/// something narrower, such as removing one's own file.
pub(crate) async fn find(db: &PgPool, slug: &str, viewer: Viewer<'_>) -> Result<(Space, Standing)> {
    let space = by_slug(db, slug).await?;
    let who = standing(db, &space, viewer).await?;
    Ok((space, who))
}

pub(crate) async fn open(db: &PgPool, slug: &str, viewer: Viewer<'_>) -> Result<(Space, Standing)> {
    let (space, who) = find(db, slug, viewer).await?;
    if !rules::may_enter(space.door, who) || (space.archived && !who.owner) {
        return Err(missing());
    }
    Ok((space, who))
}

pub(crate) async fn owned(db: &PgPool, slug: &str, owner: Uuid) -> Result<Space> {
    let space = by_slug(db, slug).await?;
    if space.owner != owner {
        return Err(missing());
    }
    Ok(space)
}

async fn many(db: &PgPool, filter: &str, bound: Option<&str>) -> Result<Vec<Summary>> {
    let sql = format!("{SPACE} WHERE {filter} ORDER BY s.updated_at DESC LIMIT 100");
    let mut query = sqlx::query(&sql).bind(ISO);
    if let Some(bound) = bound {
        query = query.bind(bound);
    }
    Ok(query.fetch_all(db).await?.iter().map(|row| space(row).summary()).collect())
}

pub(crate) async fn mine(db: &PgPool, owner: Uuid, archived: bool) -> Result<Vec<Summary>> {
    let filter = if archived { "s.archived_at IS NOT NULL" } else { "s.archived_at IS NULL" };
    many(db, &format!("s.owner_id = $2::uuid AND {filter}"), Some(&owner.to_string())).await
}

/// Other people's Spaces that invited this address and have opened their door to members.
pub(crate) async fn joined(db: &PgPool, viewer: Viewer<'_>) -> Result<Vec<Summary>> {
    let Some(email) = viewer.email else { return Ok(Vec::new()) };
    let filter = "s.archived_at IS NULL AND s.door <> 'private' AND EXISTS (SELECT 1 FROM core.space_member m
                  WHERE m.space_id = s.id AND m.email = $2 AND m.removed_at IS NULL)";
    many(db, filter, Some(email)).await
}

pub(crate) async fn explore(db: &PgPool) -> Result<Vec<Summary>> {
    many(db, "s.door = 'public' AND s.archived_at IS NULL", None).await
}

#[derive(Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct New {
    pub name: String,
    pub slug: Option<String>,
    #[serde(default)]
    pub summary: String,
    #[serde(default)]
    pub welcome: String,
}

/// Always private: opening the door is a second, separate act.
pub(crate) async fn create(db: &PgPool, owner: Uuid, new: New, once: Option<&str>) -> Result<Space> {
    if let Some(once) = once {
        let made: Option<String> = sqlx::query_scalar("SELECT slug FROM core.space WHERE once = $1 AND owner_id = $2")
            .bind(once)
            .bind(owner)
            .fetch_optional(db)
            .await?;
        if let Some(slug) = made {
            return by_slug(db, &slug).await;
        }
    }
    let name = rules::text(&new.name, "A name", 80, true)?;
    let summary = rules::text(&new.summary, "The summary", 300, false)?;
    let welcome = rules::text(&new.welcome, "The welcome", 2000, false)?;
    let chosen = new.slug.as_deref().map(rules::slug).transpose()?;
    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM core.space WHERE owner_id = $1 AND archived_at IS NULL")
        .bind(owner)
        .fetch_one(db)
        .await?;
    if count >= MAX_SPACES {
        return Err(bad("You have 50 Spaces. Archive one first."));
    }
    let mut slug = chosen.clone().unwrap_or_else(|| rules::slug_from(&name));
    for _ in 0..5 {
        let inserted = sqlx::query(
            "INSERT INTO core.space (id, owner_id, slug, name, summary, welcome, link_key, once)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT (slug) DO NOTHING",
        )
        .bind(Uuid::new_v4())
        .bind(owner)
        .bind(&slug)
        .bind(&name)
        .bind(&summary)
        .bind(&welcome)
        .bind(Uuid::new_v4())
        .bind(once)
        .execute(db)
        .await?;
        if inserted.rows_affected() == 1 {
            return by_slug(db, &slug).await;
        }
        if chosen.is_some() {
            return Err(bad("That address is taken"));
        }
        slug = format!("{}-{}", rules::slug_from(&name), &Uuid::new_v4().simple().to_string()[..6]);
    }
    Err(bad("Choose an address for this Space"))
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Change {
    pub name: Option<String>,
    pub summary: Option<String>,
    pub welcome: Option<String>,
    pub door: Option<Door>,
    pub uploads_from: Option<String>,
    pub uploads_seen_by: Option<String>,
    pub uploads_approval: Option<bool>,
    pub uploads_limit: Option<i64>,
    pub uploads_limit_each: Option<i64>,
    pub actions: Option<Vec<Action>>,
    /// Ends the old share link.
    #[serde(default)]
    pub new_link: bool,
}

pub(crate) async fn update(db: &PgPool, owner: Uuid, slug: &str, change: Change) -> Result<Space> {
    let space = owned(db, slug, owner).await?;
    let name = change.name.map(|v| rules::text(&v, "A name", 80, true)).transpose()?;
    let summary = change.summary.map(|v| rules::text(&v, "The summary", 300, false)).transpose()?;
    let welcome = change.welcome.map(|v| rules::text(&v, "The welcome", 2000, false)).transpose()?;
    let one_of = |value: &Option<String>, allowed: [&str; 2]| match value.as_deref() {
        Some(value) if !allowed.contains(&value) => Err(bad(&format!("Use {} or {}", allowed[0], allowed[1]))),
        _ => Ok(()),
    };
    one_of(&change.uploads_from, ["nobody", "invited"])?;
    one_of(&change.uploads_seen_by, ["owner", "everyone"])?;
    if [change.uploads_limit, change.uploads_limit_each]
        .into_iter()
        .flatten()
        .any(|n| !(0..=FREE_BYTES).contains(&n))
    {
        return Err(bad("An upload limit is between 0 and 200 MB"));
    }
    let actions = change.actions.map(rules::actions).transpose()?;
    for Action::File { file_id, .. } in actions.iter().flatten() {
        let there: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM core.space_file WHERE id = $1 AND space_id = $2 AND state = 'shown')")
            .bind(file_id)
            .bind(space.id)
            .fetch_one(db)
            .await?;
        if !there {
            return Err(bad("A button can only open a file shown in this Space"));
        }
    }
    sqlx::query(
        "UPDATE core.space SET name = COALESCE($2, name), summary = COALESCE($3, summary), welcome = COALESCE($4, welcome),
           door = COALESCE($5, door), uploads_from = COALESCE($6, uploads_from), uploads_seen_by = COALESCE($7, uploads_seen_by),
           uploads_approval = COALESCE($8, uploads_approval), uploads_limit = COALESCE($9, uploads_limit),
           uploads_limit_each = COALESCE($10, uploads_limit_each), actions = COALESCE($11, actions),
           link_key = COALESCE($12, link_key), updated_at = now() WHERE id = $1",
    )
    .bind(space.id)
    .bind(name)
    .bind(summary)
    .bind(welcome)
    .bind(change.door.map(Door::as_str))
    .bind(change.uploads_from)
    .bind(change.uploads_seen_by)
    .bind(change.uploads_approval)
    .bind(change.uploads_limit)
    .bind(change.uploads_limit_each)
    .bind(actions.map(Json))
    .bind(change.new_link.then(Uuid::new_v4))
    .execute(db)
    .await?;
    by_slug(db, slug).await
}

pub(crate) async fn set_archived(db: &PgPool, owner: Uuid, slug: &str, archived: bool) -> Result<Space> {
    let space = owned(db, slug, owner).await?;
    sqlx::query("UPDATE core.space SET archived_at = CASE WHEN $2 THEN now() END, updated_at = now() WHERE id = $1")
        .bind(space.id)
        .bind(archived)
        .execute(db)
        .await?;
    by_slug(db, slug).await
}

#[derive(Debug, Serialize)]
pub(crate) struct Member {
    pub id: Uuid,
    pub email: String,
    pub can_upload: bool,
}

pub(crate) async fn members(db: &PgPool, space: &Space) -> Result<Vec<Member>> {
    let rows = sqlx::query("SELECT id, email, can_upload FROM core.space_member WHERE space_id = $1 AND removed_at IS NULL ORDER BY added_at")
        .bind(space.id)
        .fetch_all(db)
        .await?;
    Ok(rows
        .iter()
        .map(|row| Member {
            id: row.get("id"),
            email: row.get("email"),
            can_upload: row.get("can_upload"),
        })
        .collect())
}

/// Inviting again changes whether they may upload. No email is sent, and nothing tells whether the address has
/// an account.
pub(crate) async fn invite(db: &PgPool, space: &Space, email: &str, can_upload: bool) -> Result<()> {
    let email = rules::email(email)?;
    let others: i64 = sqlx::query_scalar("SELECT count(*) FROM core.space_member WHERE space_id = $1 AND removed_at IS NULL AND email <> $2")
        .bind(space.id)
        .bind(&email)
        .fetch_one(db)
        .await?;
    if others >= MAX_MEMBERS {
        return Err(bad("A Space has at most 500 invited people"));
    }
    sqlx::query(
        "INSERT INTO core.space_member (id, space_id, email, can_upload) VALUES ($1, $2, $3, $4)
         ON CONFLICT (space_id, email) DO UPDATE SET can_upload = excluded.can_upload, removed_at = NULL",
    )
    .bind(Uuid::new_v4())
    .bind(space.id)
    .bind(email)
    .bind(can_upload)
    .execute(db)
    .await?;
    Ok(())
}

pub(crate) async fn uninvite(db: &PgPool, space: &Space, member: Uuid) -> Result<()> {
    sqlx::query("UPDATE core.space_member SET removed_at = now() WHERE id = $1 AND space_id = $2")
        .bind(member)
        .bind(space.id)
        .execute(db)
        .await?;
    Ok(())
}

// $1 is the date format.
const FILE: &str = "SELECT f.id, f.uploader_id, u.name AS by, f.name, f.content_type, f.size, f.state, f.audience, f.removed_by,
       (SELECT count(*) FROM core.space_report r WHERE r.file_id = f.id) AS reports,
       to_char(f.created_at AT TIME ZONE 'UTC', $1) AS created_at
     FROM core.space_file f LEFT JOIN public.\"user\" u ON u.id = f.uploader_id";

fn file_row(row: &PgRow) -> File {
    File {
        id: row.get("id"),
        uploader: row.get("uploader_id"),
        by: first_name(row.get("by")),
        name: row.get("name"),
        content_type: row.get("content_type"),
        size: row.get("size"),
        state: row.get("state"),
        audience: row.get("audience"),
        removed_by: row.get("removed_by"),
        reports: row.get("reports"),
        created_at: row.get("created_at"),
    }
}

pub(crate) async fn file(db: &PgPool, space: &Space, id: Uuid) -> Result<File> {
    let sql = format!("{FILE} WHERE f.id = $2 AND f.space_id = $3");
    let row = sqlx::query(&sql)
        .bind(ISO)
        .bind(id)
        .bind(space.id)
        .fetch_optional(db)
        .await?
        .ok_or_else(no_file)?;
    Ok(file_row(&row))
}

/// Newest first, `PAGE` at a time. The filter is `rules::may_see` written as SQL, and every row is checked
/// against the rule again.
pub(crate) async fn files(db: &PgPool, space: &Space, who: Standing, viewer: Option<Uuid>, before: Option<Uuid>) -> Result<(Vec<File>, bool)> {
    let sql = format!(
        "{FILE} WHERE f.space_id = $2 AND f.state <> 'storing'
           AND CASE WHEN f.state = 'removed' THEN $3 AND f.removed_by = $4 AND f.uploader_id = $4
                    ELSE $3 OR f.uploader_id = $4 OR (f.state = 'shown' AND f.audience = 'everyone') END IS TRUE
           AND ($5::uuid IS NULL OR (f.created_at, f.id) < (SELECT created_at, id FROM core.space_file WHERE id = $5 AND space_id = $2))
         ORDER BY f.created_at DESC, f.id DESC LIMIT $6"
    );
    let rows = sqlx::query(&sql)
        .bind(ISO)
        .bind(space.id)
        .bind(who.owner)
        .bind(viewer)
        .bind(before)
        .bind(PAGE + 1)
        .fetch_all(db)
        .await?;
    let more = rows.len() as i64 > PAGE;
    let files = rows
        .iter()
        .take(PAGE as usize)
        .map(file_row)
        .filter(|file| file.visible_to(who, viewer))
        .collect();
    Ok((files, more))
}

#[derive(Serialize)]
pub(crate) struct Usage {
    pub used: i64,
    pub free: i64,
    pub waiting: i64,
}

// An upload that never finished stops counting after an hour.
const COUNTS: &str = "(f.state IN ('waiting', 'shown', 'hidden') OR (f.state = 'storing' AND f.created_at > now() - interval '1 hour'))";

async fn total(db: &mut PgConnection, owner: Uuid) -> Result<(i64, i64)> {
    let sql = format!(
        "SELECT COALESCE(sum(f.size) FILTER (WHERE {COUNTS}), 0)::bigint AS used, COALESCE(sum(f.size), 0)::bigint AS kept
         FROM core.space_file f JOIN core.space s ON s.id = f.space_id WHERE s.owner_id = $1"
    );
    let row = sqlx::query(&sql).bind(owner).fetch_one(db).await?;
    Ok((row.get("used"), row.get("kept")))
}

pub(crate) async fn usage(db: &PgPool, space: &Space) -> Result<Usage> {
    let (used, _) = total(&mut *db.acquire().await?, space.owner).await?;
    let waiting = sqlx::query_scalar("SELECT count(*) FROM core.space_file WHERE space_id = $1 AND state = 'waiting'")
        .bind(space.id)
        .fetch_one(db)
        .await?;
    Ok(Usage {
        used,
        free: FREE_BYTES,
        waiting,
    })
}

/// One owner's storage is counted by one request at a time.
async fn lock(tx: &mut PgConnection, owner: Uuid) -> Result<()> {
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))")
        .bind(format!("space-storage:{owner}"))
        .execute(tx)
        .await?;
    Ok(())
}

fn full() -> Error {
    bad("This Space's owner is out of storage")
}

impl Spaces {
    /// Takes a file whose uploader has already passed `rules::may_upload`. Room is reserved before the bytes are
    /// stored, so uploads made at once cannot pass a limit together.
    pub(crate) async fn add_file(&self, space: &Space, who: Standing, uploader: Uuid, name: &str, body: &[u8], once: Option<&str>) -> Result<File> {
        if let Some(once) = once {
            let made: Option<Uuid> = sqlx::query_scalar("SELECT id FROM core.space_file WHERE once = $1 AND space_id = $2 AND state <> 'storing'")
                .bind(once)
                .bind(space.id)
                .fetch_optional(&self.db)
                .await?;
            if let Some(id) = made {
                return file(&self.db, space, id).await;
            }
        }
        let name = rules::file_name(name)?;
        if body.is_empty() || body.len() > MAX_FILE {
            return Err(bad("A file is between 1 byte and 20 MB"));
        }
        // The owner keeps files of any kind (a zip, a program, a data set), but one that is not on the list is theirs alone:
        // a Space open to others never hands it out.
        let (kind, body) = match media::kind(&name, body) {
            Ok(kind) => (kind, Bytes::from(media::strip(kind, body)?)),
            Err(_) if who.owner => (media::OTHER, Bytes::copy_from_slice(body)),
            Err(why) => return Err(why),
        };
        let size = body.len() as i64;
        let id = Uuid::new_v4();
        let audience = if who.owner { "everyone" } else { space.uploads_seen_by.as_str() };

        let mut tx = self.db.begin().await?;
        lock(&mut tx, space.owner).await?;
        let (used, kept) = total(&mut tx, space.owner).await?;
        if used + size > FREE_BYTES || kept + size > KEPT_BYTES {
            return Err(full());
        }
        let sql = format!(
            "SELECT count(*) AS files,
               COALESCE(sum(f.size) FILTER (WHERE f.uploader_id <> $2 AND {COUNTS}), 0)::bigint AS visitors,
               COALESCE(sum(f.size) FILTER (WHERE f.uploader_id = $3 AND {COUNTS}), 0)::bigint AS theirs
             FROM core.space_file f WHERE f.space_id = $1 AND f.state <> 'removed'"
        );
        let counts = sqlx::query(&sql).bind(space.id).bind(space.owner).bind(uploader).fetch_one(&mut *tx).await?;
        if counts.get::<i64, _>("files") >= MAX_FILES_PER_SPACE {
            return Err(bad("This Space holds 5,000 files, the most it can"));
        }
        if !who.owner {
            if counts.get::<i64, _>("visitors") + size > space.uploads_limit {
                return Err(bad("This Space takes no more uploads"));
            }
            if counts.get::<i64, _>("theirs") + size > space.uploads_limit_each {
                return Err(bad("That would pass your upload limit in this Space"));
            }
        }
        // A `once` left behind by an upload that failed is freed for the retry.
        sqlx::query("UPDATE core.space_file SET once = NULL WHERE once = $1")
            .bind(once)
            .execute(&mut *tx)
            .await?;
        sqlx::query(
            "INSERT INTO core.space_file (id, space_id, uploader_id, name, content_type, size, state, audience, once)
             VALUES ($1, $2, $3, $4, $5, $6, 'storing', $7, $8)",
        )
        .bind(id)
        .bind(space.id)
        .bind(uploader)
        .bind(&name)
        .bind(kind)
        .bind(size)
        .bind(audience)
        .bind(once)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;

        if let Err(error) = self.storage.put(&format!("spaces/{}/{id}", space.id), body).await {
            sqlx::query("UPDATE core.space_file SET state = 'removed', size = 0, once = NULL WHERE id = $1")
                .bind(id)
                .execute(&self.db)
                .await?;
            return Err(error);
        }
        let state = match kind {
            media::OTHER => "hidden",
            _ if who.owner || !space.uploads_approval => "shown",
            _ => "waiting",
        };
        sqlx::query("UPDATE core.space_file SET state = $2 WHERE id = $1")
            .bind(id)
            .bind(state)
            .execute(&self.db)
            .await?;
        touch(&self.db, space.id).await?;
        file(&self.db, space, id).await
    }
}

async fn touch(db: &PgPool, space: Uuid) -> Result<()> {
    sqlx::query("UPDATE core.space SET updated_at = now() WHERE id = $1")
        .bind(space)
        .execute(db)
        .await?;
    Ok(())
}

/// The owner shows (approves, or brings back) or hides a file they can see.
pub(crate) async fn set_state(db: &PgPool, space: &Space, who: Standing, id: Uuid, state: &str) -> Result<()> {
    if !matches!(state, "shown" | "hidden") {
        return Err(bad("A file can be shown or hidden"));
    }
    let found = file(db, space, id).await?;
    if !found.visible_to(who, Some(space.owner)) {
        return Err(no_file());
    }
    if state == "shown" && found.content_type == media::OTHER {
        return Err(bad("Only you can see a file of this kind"));
    }
    let mut tx = db.begin().await?;
    if found.state == "removed" {
        lock(&mut tx, space.owner).await?;
        if total(&mut tx, space.owner).await?.0 + found.size > FREE_BYTES {
            return Err(full());
        }
    }
    // Only as it was just read: a file deleted meanwhile must not come back without its bytes.
    let changed = sqlx::query("UPDATE core.space_file SET state = $2, removed_by = NULL WHERE id = $1 AND state = $3 AND size > 0")
        .bind(id)
        .bind(state)
        .bind(&found.state)
        .execute(&mut *tx)
        .await?;
    if changed.rows_affected() == 0 {
        return Err(no_file());
    }
    tx.commit().await?;
    touch(db, space.id).await
}

/// Files whose bytes are deleted at once.
const DELETES_AT_ONCE: usize = 8;

impl Spaces {
    /// Deletes files for good: by the Space's owner, or by whoever uploaded them, even after the door closed on them. All
    /// of them must be theirs, or none is touched. What is left is an empty row, which reports and retries still point at.
    /// Gives back the files whose bytes could not be deleted: those stay "removed", and can be deleted again.
    pub(crate) async fn erase(&self, space: &Space, ids: &[Uuid], by: Uuid) -> Result<Vec<Uuid>> {
        let ids: std::collections::BTreeSet<Uuid> = ids.iter().copied().collect();
        let ids: Vec<Uuid> = ids.into_iter().collect();
        let theirs: i64 =
            sqlx::query_scalar("SELECT count(*) FROM core.space_file WHERE space_id = $1 AND id = ANY($2) AND state <> 'storing' AND ($3 OR uploader_id = $4)")
                .bind(space.id)
                .bind(&ids)
                .bind(by == space.owner)
                .bind(by)
                .fetch_one(&self.db)
                .await?;
        if theirs != ids.len() as i64 {
            return Err(no_file());
        }
        // Out of sight before the bytes go, and buttons that open them go too.
        sqlx::query("UPDATE core.space_file SET state = 'removed', removed_by = $2 WHERE id = ANY($1) AND state <> 'removed'")
            .bind(&ids)
            .bind(by)
            .execute(&self.db)
            .await?;
        let names: Vec<String> = ids.iter().map(Uuid::to_string).collect();
        sqlx::query(
            "UPDATE core.space SET updated_at = now(), actions = COALESCE(
               (SELECT jsonb_agg(one ORDER BY place) FROM jsonb_array_elements(actions) WITH ORDINALITY AS button(one, place)
                WHERE NOT (one->>'fileId' = ANY($2))), '[]'::jsonb) WHERE id = $1",
        )
        .bind(space.id)
        .bind(&names)
        .execute(&self.db)
        .await?;

        let mut left = Vec::new();
        for some in ids.chunks(DELETES_AT_ONCE) {
            let mut deletes = tokio::task::JoinSet::new();
            for &id in some {
                let (storage, key) = (self.storage.clone(), format!("spaces/{}/{id}", space.id));
                deletes.spawn(async move {
                    // The preview first: while the photo's bytes are still there, this can be tried again.
                    let gone = storage.delete(&crate::preview::key(&key)).await.is_ok() && storage.delete(&key).await.is_ok();
                    gone.then_some(id)
                });
            }
            let gone: Vec<Uuid> = deletes.join_all().await.into_iter().flatten().collect();
            // The state again: someone may have brought a file back in between, and its bytes are gone.
            sqlx::query("UPDATE core.space_file SET state = 'removed', removed_by = NULL, size = 0, name = 'deleted' WHERE id = ANY($1)")
                .bind(&gone)
                .execute(&self.db)
                .await?;
            left.extend(some.iter().copied().filter(|id| !gone.contains(id)));
        }
        Ok(left)
    }
}

pub(crate) async fn report(db: &PgPool, id: Uuid, reporter: Uuid, reason: &str) -> Result<()> {
    let reason = rules::text(reason, "The reason", 300, true)?;
    sqlx::query("INSERT INTO core.space_report (file_id, reporter_id, reason) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING")
        .bind(id)
        .bind(reporter)
        .bind(reason)
        .execute(db)
        .await?;
    Ok(())
}

/// A Space's front page as one viewer gets it.
pub(crate) async fn view(db: &PgPool, space: &Space, who: Standing) -> Result<Value> {
    // A button to a file this viewer cannot open is left out.
    let mut actions = Vec::new();
    for action in &space.actions {
        let Action::File { file_id, .. } = action;
        if let Ok(found) = file(db, space, *file_id).await
            && found.state == "shown"
            && (who.owner || found.audience == "everyone")
        {
            actions.push(action);
        }
    }
    let uploads = rules::may_upload(space.door, &space.uploads_from, who);
    let mut view = json!({
        "slug": space.slug,
        "name": space.name,
        "summary": space.summary,
        "welcome": space.welcome,
        "owner": space.owner_name,
        "door": space.door,
        "role": if who.owner { "owner" } else if who.member { "member" } else { "visitor" },
        "actions": actions,
        "archived": space.archived,
        "updated_at": space.updated_at,
        // What an uploader is told before they send anything.
        "upload": uploads.then(|| json!({
            "seenBy": if who.owner { "everyone" } else { space.uploads_seen_by.as_str() },
            "needsApproval": !who.owner && space.uploads_approval,
            "maxFileBytes": MAX_FILE,
        })),
    });
    if who.owner {
        view["settings"] = json!({
            "linkKey": space.link_key,
            "uploadsFrom": space.uploads_from,
            "uploadsSeenBy": space.uploads_seen_by,
            "uploadsApproval": space.uploads_approval,
            "uploadsLimit": space.uploads_limit,
            "uploadsLimitEach": space.uploads_limit_each,
        });
        view["storage"] = serde_json::to_value(usage(db, space).await?).unwrap_or_default();
    }
    Ok(view)
}
