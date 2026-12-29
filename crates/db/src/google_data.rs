//! Whose Google data Tara has touched (`core.google_data`). Such an account is kept away from AI models that train on
//! what they are sent and from gateways that are not ours: what we told Google (`docs/google-verification.md`).
use sqlx::PgPool;
use uuid::Uuid;

/// Called before the data is asked for, so there is no moment when it is here and not marked.
pub async fn mark(db: &PgPool, account: Uuid) -> Result<(), sqlx::Error> {
    sqlx::query("INSERT INTO core.google_data (account_id) VALUES ($1) ON CONFLICT DO NOTHING")
        .bind(account)
        .execute(db)
        .await?;
    Ok(())
}

/// Whether any of these accounts has used Google data: who pays, and the member who asked.
pub async fn used(db: &PgPool, accounts: &[Uuid]) -> Result<bool, sqlx::Error> {
    sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM core.google_data WHERE account_id = ANY($1))")
        .bind(accounts)
        .fetch_one(db)
        .await
}
