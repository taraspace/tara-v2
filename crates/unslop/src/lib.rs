//! Unslop: a feed of short vertical videos. Every upload is made 9:16 by the core (`tara_video::vertical`), kept in
//! the files bucket, judged by a model through Tara Gateway on the uploader's credit, and shown to members by score.
//! This crate owns `core.unslop_video`, `core.unslop_like` and `core.unslop_seen`. Any signed-in member watches live
//! videos; only the owner sees or changes a video that is pending, rejected or hidden. Videos and what the judge saw
//! are never logged. For now it is a place to stream: generated video is uploaded the same way later (`origin`).
#![forbid(unsafe_code)]

mod files;
mod judge;
mod routes;
pub mod rules;
mod tools;

use std::{path::PathBuf, sync::Arc};

use serde_json::{Value, json};
use sqlx::{PgPool, Row as _, postgres::PgRow};
use tara_db::{Error, Result, StatusCode, bad};
use tara_spaces::{Spaces, Storage};
use uuid::Uuid;

pub use routes::router;
pub use tools::Spec;

/// The gateway name of the model that judges (`config/routes.json`); it must take pictures.
const DEFAULT_MODEL: &str = "muse-spark-1.3";

#[derive(Clone)]
pub struct Unslop {
    db: PgPool,
    gateway: Arc<tara_gateway::Gateway>,
    storage: Storage,
    spaces: Spaces,
    model: String,
    ffmpeg: Option<PathBuf>,
    auth: Option<tara_auth::Auth>,
    /// Signs the short-lived addresses a video tag loads without a sign-in header (files in a folder only).
    secret: Vec<u8>,
}

fn missing() -> Error {
    Error(StatusCode::NOT_FOUND, "There is no such video".into())
}

impl Unslop {
    pub fn new(db: PgPool, gateway: Arc<tara_gateway::Gateway>, storage: Storage, spaces: Spaces, ffmpeg: Option<PathBuf>, model: Option<String>) -> Self {
        Self {
            db,
            gateway,
            storage,
            spaces,
            model: model.unwrap_or_else(|| DEFAULT_MODEL.into()),
            ffmpeg,
            auth: None,
            secret: Vec::new(),
        }
    }

    pub fn with_auth(mut self, auth: tara_auth::Auth) -> Self {
        self.auth = Some(auth);
        self
    }

    pub fn with_secret(mut self, secret: Vec<u8>) -> Self {
        self.secret = secret;
        self
    }

    fn ready(&self) -> Result<&std::path::Path> {
        if matches!(self.storage, Storage::Off) {
            return Err(Error(StatusCode::SERVICE_UNAVAILABLE, "File storage is not set up".into()));
        }
        self.ffmpeg
            .as_deref()
            .ok_or_else(|| Error(StatusCode::SERVICE_UNAVAILABLE, "Video is not set up on this server".into()))
    }

    /// An address a video tag loads with no sign-in header, so the browser streams it with Range requests: a signed
    /// R2 link, or (files in a folder, development) a signed address on this core. Good for `LINK_SECONDS`.
    fn address(&self, owner: Uuid, id: Uuid, poster: bool) -> String {
        let key = if poster { files::poster_key(owner, id) } else { files::video_key(owner, id) };
        if let Some(link) = self.storage.presign_get(&key, rules::LINK_SECONDS) {
            return link;
        }
        let kind = if poster { "poster" } else { "video" };
        let expires = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_secs()) + rules::LINK_SECONDS;
        let signature = files::sign(&self.secret, &format!("{id}|{kind}|{expires}"));
        format!("/v1/unslop/f/{id}/{kind}?expires={expires}&signature={signature}")
    }

    /// One video as a screen reads it, with addresses that load it for an hour. `viewer` decides `mine`.
    fn shape(&self, row: &PgRow, viewer: Uuid) -> Value {
        let id: Uuid = row.get("id");
        let mine = row.get::<Uuid, _>("account_id") == viewer;
        let mut video = json!({
            "id": id,
            "title": row.get::<String, _>("title"),
            "caption": row.get::<String, _>("caption"),
            "origin": row.get::<String, _>("origin"),
            "seconds": row.get::<f32, _>("seconds"),
            "status": row.get::<String, _>("status"),
            "score": row.get::<Option<i32>, _>("score"),
            "views": row.get::<i64, _>("views"),
            "likes": row.get::<i32, _>("likes"),
            "liked": row.get::<bool, _>("liked"),
            "mine": mine,
            "createdAt": row.get::<String, _>("made"),
            "videoUrl": self.address(row.get("account_id"), id, false),
            "posterUrl": self.address(row.get("account_id"), id, true),
        });
        if mine {
            video["verdict"] = row.get::<Value, _>("verdict");
        }
        video
    }

    const COLUMNS: &'static str = "v.id, v.account_id, v.title, v.caption, v.origin, v.seconds, v.status, v.score, v.verdict, v.views, v.likes,
         to_char(v.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') AS made,
         EXISTS (SELECT 1 FROM core.unslop_like l WHERE l.video_id = v.id AND l.account_id = $1) AS liked";

    /// What a member scrolls through: live videos, best first by `rules::RANKING`, those they have not seen before the
    /// ones they have.
    pub async fn feed(&self, account: Uuid) -> Result<Value> {
        let sql = format!(
            "SELECT {cols} FROM core.unslop_video v
             LEFT JOIN core.unslop_seen s ON s.video_id = v.id AND s.account_id = $1
             WHERE v.status = 'live'
             ORDER BY (s.video_id IS NOT NULL),
                      (v.score + 12 * ln(1 + v.likes) + 4 * ln(1 + v.views)
                       + 30 * exp(-extract(epoch FROM now() - v.created_at) / 3600 / 72) + random() * 8) DESC
             LIMIT $2",
            cols = Self::COLUMNS
        );
        let rows = sqlx::query(&sql).bind(account).bind(rules::FEED_MOST).fetch_all(&self.db).await?;
        Ok(json!({"videos": rows.iter().map(|row| self.shape(row, account)).collect::<Vec<_>>()}))
    }

    /// The member's own videos, every status, newest first.
    pub async fn mine(&self, account: Uuid) -> Result<Value> {
        let sql = format!(
            "SELECT {cols} FROM core.unslop_video v WHERE v.account_id = $1 ORDER BY v.created_at DESC LIMIT 100",
            cols = Self::COLUMNS
        );
        let rows = sqlx::query(&sql).bind(account).fetch_all(&self.db).await?;
        Ok(json!({"videos": rows.iter().map(|row| self.shape(row, account)).collect::<Vec<_>>()}))
    }

    /// One video: a live one to any member, any other only to its owner (a 404 otherwise).
    pub async fn get(&self, account: Uuid, id: Uuid) -> Result<Value> {
        let sql = format!(
            "SELECT {cols} FROM core.unslop_video v WHERE v.id = $2 AND (v.status = 'live' OR v.account_id = $1)",
            cols = Self::COLUMNS
        );
        let row = sqlx::query(&sql).bind(account).bind(id).fetch_optional(&self.db).await?.ok_or_else(missing)?;
        Ok(self.shape(&row, account))
    }

    /// Whether `account` may watch this video, and what is stored for it.
    pub(crate) async fn may_watch(&self, account: Uuid, id: Uuid) -> Result<()> {
        let found: Option<Uuid> = sqlx::query_scalar("SELECT id FROM core.unslop_video WHERE id = $2 AND (status = 'live' OR account_id = $1)")
            .bind(account)
            .bind(id)
            .fetch_optional(&self.db)
            .await?;
        found.map(drop).ok_or_else(missing)
    }

    /// A member watched a live video: it counts once a member and is not shown to them again before the others.
    pub async fn watched(&self, account: Uuid, id: Uuid) -> Result<Value> {
        let mut tx = self.db.begin().await?;
        let live: Option<Uuid> = sqlx::query_scalar("SELECT id FROM core.unslop_video WHERE id = $1 AND status = 'live'")
            .bind(id)
            .fetch_optional(&mut *tx)
            .await?;
        live.ok_or_else(missing)?;
        let first = sqlx::query("INSERT INTO core.unslop_seen (video_id, account_id) VALUES ($1, $2) ON CONFLICT DO NOTHING")
            .bind(id)
            .bind(account)
            .execute(&mut *tx)
            .await?
            .rows_affected()
            == 1;
        if first {
            sqlx::query("UPDATE core.unslop_video SET views = views + 1 WHERE id = $1")
                .bind(id)
                .execute(&mut *tx)
                .await?;
        }
        tx.commit().await?;
        Ok(json!({"id": id, "counted": first}))
    }

    pub async fn like(&self, account: Uuid, id: Uuid, on: bool) -> Result<Value> {
        let mut tx = self.db.begin().await?;
        let live: Option<Uuid> = sqlx::query_scalar("SELECT id FROM core.unslop_video WHERE id = $1 AND status = 'live' FOR UPDATE")
            .bind(id)
            .fetch_optional(&mut *tx)
            .await?;
        live.ok_or_else(missing)?;
        let changed = if on {
            sqlx::query("INSERT INTO core.unslop_like (video_id, account_id) VALUES ($1, $2) ON CONFLICT DO NOTHING")
        } else {
            sqlx::query("DELETE FROM core.unslop_like WHERE video_id = $1 AND account_id = $2")
        }
        .bind(id)
        .bind(account)
        .execute(&mut *tx)
        .await?
        .rows_affected();
        if changed == 1 {
            sqlx::query("UPDATE core.unslop_video SET likes = greatest(likes + $2, 0) WHERE id = $1")
                .bind(id)
                .bind(if on { 1 } else { -1 })
                .execute(&mut *tx)
                .await?;
        }
        let likes: i32 = sqlx::query_scalar("SELECT likes FROM core.unslop_video WHERE id = $1")
            .bind(id)
            .fetch_one(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(json!({"id": id, "liked": on, "likes": likes}))
    }

    /// The owner takes a video down (`hidden`), or brings it back: a hidden one returns to `live` only if the judge
    /// had passed it. Nothing is deleted.
    pub async fn set_hidden(&self, account: Uuid, id: Uuid, hidden: bool) -> Result<Value> {
        let row = sqlx::query("SELECT status, score, (verdict->>'safe') AS safe FROM core.unslop_video WHERE id = $1 AND account_id = $2")
            .bind(id)
            .bind(account)
            .fetch_optional(&self.db)
            .await?
            .ok_or_else(missing)?;
        let status: String = row.get("status");
        let passed = row.get::<Option<i32>, _>("score").is_some_and(|score| i64::from(score) >= rules::SHOWN_FROM)
            && row.get::<Option<String>, _>("safe").as_deref() == Some("true");
        let next = match (hidden, status.as_str()) {
            (true, "live" | "pending") => "hidden",
            (false, "hidden") if passed => "live",
            (false, "hidden") => "rejected",
            _ => return Ok(json!({"id": id, "status": status})),
        };
        sqlx::query("UPDATE core.unslop_video SET status = $3 WHERE id = $1 AND account_id = $2")
            .bind(id)
            .bind(account)
            .bind(next)
            .execute(&self.db)
            .await?;
        Ok(json!({"id": id, "status": next}))
    }

    /// Makes a video from a file, judges it and keeps it. The same `once` again gives the video made the first time
    /// without making or judging anything again. `origin` is `upload`, or `tara` for one an agent made.
    pub async fn upload(&self, account: Uuid, heading: &str, words: &str, once: &str, source: &[u8], origin: &str) -> Result<Value> {
        let (heading, words) = (rules::title(heading)?, rules::caption(words)?);
        if once.is_empty() || once.len() > 160 {
            return Err(bad("once is 1 to 160 characters"));
        }
        let binary = self.ready()?;
        if let Some(id) = sqlx::query_scalar::<_, Uuid>("SELECT id FROM core.unslop_video WHERE account_id = $1 AND once = $2")
            .bind(account)
            .bind(once)
            .fetch_optional(&self.db)
            .await?
        {
            return self.get(account, id).await;
        }
        let today: i64 = sqlx::query_scalar("SELECT count(*) FROM core.unslop_video WHERE account_id = $1 AND created_at > now() - interval '1 day'")
            .bind(account)
            .fetch_one(&self.db)
            .await?;
        if today >= rules::UPLOADS_PER_DAY {
            return Err(Error(
                StatusCode::TOO_MANY_REQUESTS,
                format!("At most {} uploads a day", rules::UPLOADS_PER_DAY),
            ));
        }
        let short = tara_video::vertical(binary, source).await.map_err(|failure| match failure {
            tara_video::Failure::Theirs(why) => bad(&why),
            tara_video::Failure::Late => Error(StatusCode::GATEWAY_TIMEOUT, "That video took too long to make vertical".into()),
            tara_video::Failure::Ours(why) => {
                tracing::error!(why, "unslop: ffmpeg failed");
                Error(StatusCode::BAD_GATEWAY, "The video could not be made".into())
            }
        })?;
        let id = Uuid::new_v4();
        let (video_key, poster_key) = (files::video_key(account, id), files::poster_key(account, id));
        self.storage.put(&video_key, short.video.clone().into()).await?;
        self.storage.put(&poster_key, short.poster.clone().into()).await?;
        let made = sqlx::query(
            "INSERT INTO core.unslop_video (id, account_id, title, caption, origin, video_key, poster_key, seconds, bytes, once)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) ON CONFLICT (account_id, once) DO NOTHING",
        )
        .bind(id)
        .bind(account)
        .bind(&heading)
        .bind(&words)
        .bind(origin)
        .bind(&video_key)
        .bind(&poster_key)
        .bind(short.seconds.min(f64::from(tara_video::SHORT_SECONDS)) as f32)
        .bind(i32::try_from(short.video.len()).unwrap_or(i32::MAX))
        .bind(once)
        .execute(&self.db)
        .await?
        .rows_affected();
        if made == 0 {
            let id: Uuid = sqlx::query_scalar("SELECT id FROM core.unslop_video WHERE account_id = $1 AND once = $2")
                .bind(account)
                .bind(once)
                .fetch_one(&self.db)
                .await?;
            return self.get(account, id).await;
        }
        // The judge needs credit and a model; if it fails the video stays `pending` and `rate` tries again.
        if let Err(error) = self.judge(account, id, &heading, &words, &short.poster, &short.sheet).await {
            let mut video = self.get(account, id).await?;
            video["rateError"] = json!(error.1);
            return Ok(video);
        }
        self.get(account, id).await
    }

    /// Judges a video that is still `pending` (the model was down, or the member had no credit) from its stored files.
    pub async fn rate(&self, account: Uuid, id: Uuid) -> Result<Value> {
        let row = sqlx::query("SELECT title, caption, poster_key, video_key, status FROM core.unslop_video WHERE id = $1 AND account_id = $2")
            .bind(id)
            .bind(account)
            .fetch_optional(&self.db)
            .await?
            .ok_or_else(missing)?;
        if row.get::<String, _>("status") != "pending" {
            return Err(bad("That video has already been judged"));
        }
        let binary = self.ready()?;
        let video = self.storage.get(&row.get::<String, _>("video_key")).await?;
        let (poster, sheet) = tara_video::frames(binary, &video)
            .await
            .map_err(|_| Error(StatusCode::BAD_GATEWAY, "The video could not be read".into()))?;
        self.judge(account, id, &row.get::<String, _>("title"), &row.get::<String, _>("caption"), &poster, &sheet)
            .await?;
        self.get(account, id).await
    }
}
