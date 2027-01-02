//! The core's database: the connection, every migration of the `core` schema, and the error all crates return.
#![forbid(unsafe_code)]

mod error;
pub mod google_data;
pub mod testing;

use std::time::Duration;

pub use error::{Error, Result, StatusCode, bad, parse};
use sqlx::{PgPool, postgres::PgPoolOptions};

pub async fn connect(url: &str, max_connections: u32) -> std::result::Result<PgPool, sqlx::Error> {
    PgPoolOptions::new()
        .max_connections(max_connections)
        // Under load a caller gets an error after this, instead of waiting without end.
        .acquire_timeout(Duration::from_secs(10))
        // sqlx pings a connection before handing it out by default, which doubles every query's time to a remote
        // database (33 ms to Neon becomes 63). Instead an idle connection is closed after a minute, well before
        // Neon suspends a compute (five), so a connection handed out is rarely one the server has dropped.
        .test_before_acquire(false)
        .idle_timeout(Duration::from_secs(60))
        .connect(url)
        .await
}

/// Applies the pending migrations. Run by `tara-core migrate` before new code serves traffic, never at startup.
/// One transaction holds the lock, so two deploys cannot migrate at once, even through a transaction pooler.
pub async fn migrate(db: &PgPool) -> std::result::Result<(), sqlx::migrate::MigrateError> {
    let mut tx = db.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock(714702903184)").execute(&mut *tx).await?;
    sqlx::query("CREATE SCHEMA IF NOT EXISTS core").execute(&mut *tx).await?;
    // The migration history lives in `core` too, away from the auth service's tables.
    sqlx::query("SET LOCAL search_path TO core").execute(&mut *tx).await?;
    let mut migrator = sqlx::migrate!("./migrations");
    migrator.set_locking(false);
    migrator.run(&mut *tx).await?;
    tx.commit().await?;
    Ok(())
}
