//! Spaces: places that hold files and pages behind a door their owner sets, with optional uploads by the people
//! invited in. This crate owns `core.space`, `core.space_member`, `core.space_file` and `core.space_report`.
//! Who may do what is decided in `rules`; the rest asks it.
#![forbid(unsafe_code)]

mod data;
mod media;
mod preview;
mod routes;
pub mod rules;
mod storage;
mod table;
mod tools;

use std::sync::Arc;

use sqlx::PgPool;
use tara_auth::Auth;
use tokio::sync::Semaphore;

pub use routes::router;
pub use storage::{R2, Storage};
pub use tools::Spec;

/// Uploads held in memory at once by one copy of the core.
const UPLOADS_AT_ONCE: usize = 8;

#[derive(Clone)]
pub struct Spaces {
    db: PgPool,
    auth: Auth,
    storage: Storage,
    /// Signs the short-lived file addresses, which a picture tag can load without a sign-in header.
    secret: Arc<[u8]>,
    uploads: Arc<Semaphore>,
    previews: Arc<Semaphore>,
}

impl Spaces {
    /// Every copy of the core must be given the same `secret`.
    pub fn new(db: PgPool, auth: Auth, storage: Storage, secret: &[u8]) -> Self {
        Self {
            db,
            auth,
            storage,
            secret: secret.into(),
            uploads: Arc::new(Semaphore::new(UPLOADS_AT_ONCE)),
            previews: Arc::new(Semaphore::new(preview::AT_ONCE)),
        }
    }

    /// Keeps bytes under a key made of ids, outside any Space: for records staff must be able to read later.
    pub async fn keep_record(&self, key: &str, body: bytes::Bytes) -> tara_db::Result<()> {
        self.storage.put(key, body).await
    }

    pub fn storing(&self) -> bool {
        !matches!(self.storage, Storage::Off)
    }
}
