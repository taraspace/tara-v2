//! Live streams: a member publishes from a phone or a screen to LiveKit, which records the stream as one small MP4 in
//! the files bucket; it can be watched live by members and replayed after. This crate owns `core.live_stream`. The
//! core never carries the picture: it makes rooms, signs passes and links, and keeps the state.
#![forbid(unsafe_code)]

pub mod rules;
mod tools;
mod video;

use serde::Serialize;
use sqlx::PgPool;
use tara_db::{Error, Result, StatusCode};
use tara_spaces::Storage;
use uuid::Uuid;

pub use tools::Spec;
pub use video::{Pass, Video};

#[derive(Clone)]
pub struct Streams {
    db: PgPool,
    video: Option<Video>,
    files: Storage,
}

/// One stream as a screen sees it. Never an id of the owner, an address or the file's name.
#[derive(sqlx::FromRow, Serialize)]
pub struct Stream {
    pub id: Uuid,
    pub title: String,
    pub visibility: String,
    pub status: String,
    pub size_bytes: i64,
    pub duration_ms: i64,
    pub created: i64,
    /// The owner's first name.
    pub by: String,
    pub mine: bool,
    #[sqlx(skip)]
    #[serde(skip)]
    egress: Option<String>,
}

const COLUMNS: &str = "s.id, s.title, s.visibility, s.status, s.size_bytes, s.duration_ms, extract(epoch FROM s.created_at)::bigint AS created,
    coalesce(nullif(split_part(u.name, ' ', 1), ''), 'Someone') AS by, (s.owner = $1) AS mine";
const FROM: &str = "FROM core.live_stream s LEFT JOIN public.\"user\" u ON u.id = s.owner";

fn off() -> Error {
    Error(StatusCode::SERVICE_UNAVAILABLE, "Live streaming is not set up yet".into())
}

impl Streams {
    pub fn new(db: PgPool, files: Storage) -> Self {
        Self { db, video: None, files }
    }

    pub fn with_video(mut self, video: Option<Video>) -> Self {
        self.video = video;
        self
    }

    /// The video server and the files bucket it records to, or an error saying streaming is off.
    fn ready(&self) -> Result<(&Video, &tara_spaces::R2)> {
        match (&self.video, &self.files) {
            (Some(video), Storage::R2(bucket)) => Ok((video, bucket)),
            _ => Err(off()),
        }
    }

    /// A stream the caller may see, or a 404: the same answer as for one that does not exist.
    async fn find(&self, account: Uuid, id: Uuid) -> Result<(Stream, Uuid, String)> {
        let row: Option<(Stream, Uuid, String, Option<String>)> = {
            let query = format!("SELECT {COLUMNS}, s.owner, s.visibility AS v, s.egress_id {FROM} WHERE s.id = $2");
            sqlx::query(&query)
                .bind(account)
                .bind(id)
                .fetch_optional(&self.db)
                .await?
                .map(|row| {
                    use sqlx::{FromRow, Row};
                    let stream = Stream::from_row(&row);
                    (
                        stream,
                        row.get::<Uuid, _>("owner"),
                        row.get::<String, _>("v"),
                        row.get::<Option<String>, _>("egress_id"),
                    )
                })
                .map(|(stream, owner, visibility, egress)| stream.map(|stream| (stream, owner, visibility, egress)))
                .transpose()?
        };
        let (mut stream, owner, visibility, egress) = row.ok_or_else(rules::not_found)?;
        if !rules::may_see(owner, account, &visibility) {
            return Err(rules::not_found());
        }
        stream.egress = egress;
        Ok((self.refresh(stream, owner).await?, owner, visibility))
    }

    /// While a stream is live or ending, ask the video server whether its recording has finished, so no webhook is
    /// needed and a streamer who just closed the tab still ends up with a replay.
    async fn refresh(&self, mut stream: Stream, owner: Uuid) -> Result<Stream> {
        let Some(video) = &self.video else { return Ok(stream) };
        if !matches!(stream.status.as_str(), "live" | "ending") {
            return Ok(stream);
        }
        let Some(egress) = stream.egress.clone() else { return Ok(stream) };
        let Some(recorded) = video.recorded(&egress).await else { return Ok(stream) };
        let next = if recorded.done {
            "ready"
        } else if recorded.failed {
            "failed"
        } else {
            return Ok(stream);
        };
        sqlx::query(
            "UPDATE core.live_stream SET status = $2, size_bytes = $3, duration_ms = $4, ended_at = coalesce(ended_at, now())
             WHERE id = $1 AND status IN ('live', 'ending')",
        )
        .bind(stream.id)
        .bind(next)
        .bind(recorded.size)
        .bind(recorded.duration_ms)
        .execute(&self.db)
        .await?;
        let _ = owner;
        stream.status = next.into();
        stream.size_bytes = recorded.size;
        stream.duration_ms = recorded.duration_ms;
        Ok(stream)
    }

    /// Makes a stream (not yet live). `once` names the request, so asking again gives the same stream.
    pub async fn start(&self, account: Uuid, title: &str, visibility: &str, once: &str) -> Result<Stream> {
        self.ready()?;
        let title = rules::clean_title(title)?;
        let visibility = rules::visibility(visibility)?;
        let mut tx = self.db.begin().await?;
        // One person's requests run in turn, so the limits hold.
        sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1::text, 44))")
            .bind(account)
            .execute(&mut *tx)
            .await?;
        let made: Option<Uuid> = sqlx::query_scalar("SELECT id FROM core.live_stream WHERE owner = $1 AND once = $2")
            .bind(account)
            .bind(once)
            .fetch_optional(&mut *tx)
            .await?;
        let id = match made {
            Some(id) => id,
            None => {
                let open: i64 = sqlx::query_scalar("SELECT count(*) FROM core.live_stream WHERE owner = $1 AND status IN ('created', 'live', 'ending')")
                    .bind(account)
                    .fetch_one(&mut *tx)
                    .await?;
                if open > 0 {
                    return Err(Error(StatusCode::CONFLICT, "End your current stream first".into()));
                }
                let today: i64 = sqlx::query_scalar("SELECT count(*) FROM core.live_stream WHERE owner = $1 AND created_at > now() - interval '1 day'")
                    .bind(account)
                    .fetch_one(&mut *tx)
                    .await?;
                if today >= rules::STARTS_PER_DAY {
                    return Err(Error(StatusCode::TOO_MANY_REQUESTS, "That is enough streams for today".into()));
                }
                let kept: i64 = sqlx::query_scalar("SELECT coalesce(sum(size_bytes), 0)::bigint FROM core.live_stream WHERE owner = $1 AND NOT archived")
                    .bind(account)
                    .fetch_one(&mut *tx)
                    .await?;
                if kept >= rules::STORAGE_CAP {
                    return Err(Error(StatusCode::PAYLOAD_TOO_LARGE, "Your recordings are full. Archive some first".into()));
                }
                let id = Uuid::new_v4();
                sqlx::query("INSERT INTO core.live_stream (id, owner, title, visibility, room, once) VALUES ($1, $2, $3, $4, $5, $6)")
                    .bind(id)
                    .bind(account)
                    .bind(&title)
                    .bind(visibility)
                    .bind(rules::room(id))
                    .bind(once)
                    .execute(&mut *tx)
                    .await?;
                id
            }
        };
        tx.commit().await?;
        Ok(self.find(account, id).await?.0)
    }

    /// The stream's title when `account` owns it and it is not over, else a 404 (as for one that does not exist).
    pub async fn owned_title(&self, account: Uuid, id: Uuid) -> Result<String> {
        let (stream, _, _) = self.find(account, id).await?;
        if !stream.mine || !matches!(stream.status.as_str(), "created" | "live") {
            return Err(Error(StatusCode::NOT_FOUND, "No such stream".into()));
        }
        Ok(stream.title)
    }

    /// The pass to publish with. The first call starts the room and the recording; later ones reconnect.
    pub async fn publish(&self, account: Uuid, id: Uuid) -> Result<Pass> {
        let (video, bucket) = self.ready()?;
        let (stream, owner, _) = self.find(account, id).await?;
        if owner != account {
            return Err(rules::not_found());
        }
        match stream.status.as_str() {
            "created" => {
                let claimed = sqlx::query("UPDATE core.live_stream SET status = 'live', started_at = now() WHERE id = $1 AND status = 'created'")
                    .bind(id)
                    .execute(&self.db)
                    .await?
                    .rows_affected();
                if claimed == 1 {
                    let begun = async {
                        video.make_room(id).await?;
                        video.start_recording(id, bucket).await
                    }
                    .await;
                    match begun {
                        Ok(egress) => {
                            sqlx::query("UPDATE core.live_stream SET egress_id = $2 WHERE id = $1")
                                .bind(id)
                                .bind(egress)
                                .execute(&self.db)
                                .await?;
                        }
                        Err(error) => {
                            sqlx::query("UPDATE core.live_stream SET status = 'failed', ended_at = now() WHERE id = $1")
                                .bind(id)
                                .execute(&self.db)
                                .await?;
                            video.stop(id, None).await;
                            return Err(error);
                        }
                    }
                }
            }
            "live" => {}
            _ => return Err(Error(StatusCode::CONFLICT, "This stream has ended".into())),
        }
        video.pass(id, &format!("host-{id}"), &stream.by, true)
    }

    /// The pass to watch with, while the stream is live.
    pub async fn watch(&self, account: Uuid, id: Uuid) -> Result<Pass> {
        let (video, _) = self.ready()?;
        let (stream, _, _) = self.find(account, id).await?;
        if stream.status != "live" {
            return Err(Error(StatusCode::CONFLICT, "This stream is not live".into()));
        }
        video.pass(id, &format!("viewer-{}", Uuid::new_v4()), "Viewer", false)
    }

    /// Stops a stream; its recording finishes and can be played shortly after.
    pub async fn end(&self, account: Uuid, id: Uuid) -> Result<Stream> {
        let (video, _) = self.ready()?;
        let (stream, owner, _) = self.find(account, id).await?;
        if owner != account {
            return Err(rules::not_found());
        }
        match stream.status.as_str() {
            "created" => {
                sqlx::query("UPDATE core.live_stream SET status = 'failed', ended_at = now() WHERE id = $1 AND status = 'created'")
                    .bind(id)
                    .execute(&self.db)
                    .await?;
            }
            "live" => {
                sqlx::query("UPDATE core.live_stream SET status = 'ending', ended_at = now() WHERE id = $1 AND status = 'live'")
                    .bind(id)
                    .execute(&self.db)
                    .await?;
                video.stop(id, stream.egress.as_deref()).await;
            }
            _ => {}
        }
        Ok(self.find(account, id).await?.0)
    }

    /// A short-lived link that plays the recording. A key to one file: given to a screen, never to a model.
    pub async fn replay(&self, account: Uuid, id: Uuid) -> Result<serde_json::Value> {
        let (stream, _, _) = self.find(account, id).await?;
        if stream.status != "ready" {
            return Err(Error(StatusCode::CONFLICT, format!("This stream is {}", stream.status)));
        }
        let url = self.files.presign_get(&rules::file_key(id), rules::REPLAY_SECONDS).ok_or_else(off)?;
        Ok(
            serde_json::json!({"url": url, "expires_in": rules::REPLAY_SECONDS, "title": stream.title, "duration_ms": stream.duration_ms, "size": stream.size_bytes}),
        )
    }

    /// Takes a finished stream off the person's list and out of their storage allowance. Never deleted.
    pub async fn archive(&self, account: Uuid, id: Uuid) -> Result<()> {
        let (stream, owner, _) = self.find(account, id).await?;
        if owner != account {
            return Err(rules::not_found());
        }
        if !matches!(stream.status.as_str(), "ready" | "failed") {
            return Err(Error(StatusCode::CONFLICT, "End the stream first".into()));
        }
        sqlx::query("UPDATE core.live_stream SET archived = true WHERE id = $1")
            .bind(id)
            .execute(&self.db)
            .await?;
        Ok(())
    }

    /// Mine, what members are streaming now, and replays members made for members.
    pub async fn list(&self, account: Uuid) -> Result<serde_json::Value> {
        let mine = format!("SELECT {COLUMNS}, s.egress_id {FROM} WHERE s.owner = $1 AND NOT s.archived ORDER BY s.created_at DESC LIMIT 50");
        let mut mine: Vec<Stream> = {
            use sqlx::{FromRow, Row};
            sqlx::query(&mine)
                .bind(account)
                .fetch_all(&self.db)
                .await?
                .iter()
                .map(|row| {
                    let mut stream = Stream::from_row(row)?;
                    stream.egress = row.get("egress_id");
                    Ok(stream)
                })
                .collect::<std::result::Result<_, sqlx::Error>>()?
        };
        for stream in &mut mine {
            if matches!(stream.status.as_str(), "live" | "ending") {
                *stream = self.refresh(std::mem::replace(stream, empty()), account).await?;
            }
        }
        let others = |status: &str, limit: i32| {
            format!(
                "SELECT {COLUMNS} {FROM} WHERE s.visibility = 'members' AND s.owner <> $1 AND NOT s.archived AND s.status = '{status}' ORDER BY s.created_at DESC LIMIT {limit}"
            )
        };
        let live: Vec<Stream> = sqlx::query_as(&others("live", 30)).bind(account).fetch_all(&self.db).await?;
        let replays: Vec<Stream> = sqlx::query_as(&others("ready", 20)).bind(account).fetch_all(&self.db).await?;
        Ok(serde_json::json!({"mine": mine, "live": live, "replays": replays}))
    }
}

fn empty() -> Stream {
    Stream {
        id: Uuid::nil(),
        title: String::new(),
        visibility: String::new(),
        status: String::new(),
        size_bytes: 0,
        duration_ms: 0,
        created: 0,
        by: String::new(),
        mine: false,
        egress: None,
    }
}
