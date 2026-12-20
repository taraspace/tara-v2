//! Chat attachments too big to put in a message: a book, a recording, a data file. The person's browser sends the file
//! straight to the private bucket (a signed PUT link; no byte goes through the core), a row here records who owns it,
//! and Tara later copies it into a sandbox with a signed GET link that the sandbox's own `curl` uses, so the file never
//! enters a model's context and the core never holds it. Only the owner can see or use an attachment (404 otherwise).
//! Nothing here reads a file's content or logs a name.
#![forbid(unsafe_code)]

mod routes;
pub mod rules;

use sqlx::{PgPool, Row};
use tara_auth::Auth;
use tara_db::{Error, Result, StatusCode};
use tara_spaces::Storage;
use uuid::Uuid;

pub use routes::router;

#[derive(Clone)]
pub struct Attachments {
    db: PgPool,
    auth: Auth,
    storage: Storage,
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Attachment {
    pub id: Uuid,
    pub name: String,
    pub size: i64,
    pub content_type: String,
}

fn missing() -> Error {
    Error(StatusCode::NOT_FOUND, "No such attachment".into())
}

fn key(account: Uuid, id: Uuid) -> String {
    format!("attachments/{account}/{id}")
}

impl Attachments {
    pub fn new(db: PgPool, auth: Auth, storage: Storage) -> Self {
        Self { db, auth, storage }
    }

    pub fn storing(&self) -> bool {
        !matches!(self.storage, Storage::Off)
    }

    /// Records a file about to be sent, after the limits in `rules`.
    pub(crate) async fn begin(&self, account: Uuid, name: &str, size: i64, content_type: &str) -> Result<Attachment> {
        let name = rules::clean_name(name)?;
        rules::check_size(size)?;
        let content_type = rules::clean_type(content_type);
        let row = sqlx::query(
            "WITH day AS (SELECT count(*) AS n FROM core.attachment WHERE account_id = $1 AND created_at > now() - interval '1 day'),
                  held AS (SELECT coalesce(sum(size), 0)::bigint AS bytes FROM core.attachment WHERE account_id = $1 AND expires_at > now())
             INSERT INTO core.attachment (id, account_id, name, size, content_type, expires_at)
             SELECT $2, $1, $3, $4, $5, now() + make_interval(days => $6)
             FROM day, held WHERE day.n < $7 AND held.bytes + $4 <= $8
             RETURNING id",
        )
        .bind(account)
        .bind(Uuid::new_v4())
        .bind(&name)
        .bind(size)
        .bind(&content_type)
        .bind(rules::KEEP_DAYS)
        .bind(rules::PER_DAY)
        .bind(rules::HELD_BYTES)
        .fetch_optional(&self.db)
        .await?;
        let Some(row) = row else {
            return Err(Error(
                StatusCode::TOO_MANY_REQUESTS,
                format!("You can send {} files a day and keep {} GB at once", rules::PER_DAY, rules::HELD_BYTES >> 30),
            ));
        };
        Ok(Attachment {
            id: row.get("id"),
            name,
            size,
            content_type,
        })
    }

    async fn find(&self, account: Uuid, id: Uuid, ready: bool) -> Result<Attachment> {
        let row = sqlx::query(
            "SELECT id, name, size, content_type FROM core.attachment
             WHERE id = $1 AND account_id = $2 AND expires_at > now() AND (state = 'ready' OR NOT $3)",
        )
        .bind(id)
        .bind(account)
        .bind(ready)
        .fetch_optional(&self.db)
        .await?
        .ok_or_else(missing)?;
        Ok(Attachment {
            id: row.get("id"),
            name: row.get("name"),
            size: row.get("size"),
            content_type: row.get("content_type"),
        })
    }

    /// Where the browser sends the bytes: a signed bucket link, or (development, no bucket) this core's own route.
    pub(crate) fn upload_link(&self, account: Uuid, id: Uuid) -> Option<String> {
        self.storage.presign_put(&key(account, id), rules::UPLOAD_SECONDS)
    }

    /// Checks the bucket holds exactly the declared size, then marks the file ready to use.
    pub(crate) async fn finish(&self, account: Uuid, id: Uuid) -> Result<Attachment> {
        let found = self.find(account, id, false).await?;
        if self.storage.size(&key(account, id)).await? != Some(found.size as u64) {
            return Err(Error(StatusCode::CONFLICT, "The file did not arrive whole. Send it again.".into()));
        }
        sqlx::query("UPDATE core.attachment SET state = 'ready' WHERE id = $1 AND account_id = $2")
            .bind(id)
            .bind(account)
            .execute(&self.db)
            .await?;
        Ok(found)
    }

    /// The person's files that can still be used, newest first.
    pub async fn list(&self, account: Uuid) -> Result<Vec<Attachment>> {
        let rows = sqlx::query(
            "SELECT id, name, size, content_type FROM core.attachment
             WHERE account_id = $1 AND state = 'ready' AND expires_at > now() ORDER BY created_at DESC LIMIT 50",
        )
        .bind(account)
        .fetch_all(&self.db)
        .await?;
        Ok(rows
            .into_iter()
            .map(|row| Attachment {
                id: row.get("id"),
                name: row.get("name"),
                size: row.get("size"),
                content_type: row.get("content_type"),
            })
            .collect())
    }

    /// For Tara's tool: the file's facts and a signed link a sandbox can download it from for `seconds`. The link is a
    /// secret for that time: put it in a command, never in a reply. `None` for the link without a bucket.
    pub async fn download_link(&self, account: Uuid, id: Uuid, seconds: u64) -> Result<(Attachment, Option<String>)> {
        let found = self.find(account, id, true).await?;
        Ok((found, self.storage.presign_get(&key(account, id), seconds)))
    }

    /// Development only (no bucket): the whole file, if it is small enough to hold.
    pub async fn read_small(&self, account: Uuid, id: Uuid, most: usize) -> Result<bytes::Bytes> {
        let found = self.find(account, id, true).await?;
        if found.size as usize > most {
            return Err(Error(
                StatusCode::PAYLOAD_TOO_LARGE,
                format!("Without the file bucket only files up to {} MB can be copied", most >> 20),
            ));
        }
        self.storage.get(&key(account, id)).await
    }
}
