//! The models a person does not want to see when they choose one, by maker or one by one. It changes what the picker
//! shows and nothing else: a hidden model still answers a chat or a program that names it.
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::PgPool;
use tara_db::{Result, bad};
use uuid::Uuid;

const MAX_NAMES: usize = 200;
const MAX_NAME: usize = 100;

#[derive(Debug, Default, Deserialize, Serialize, PartialEq)]
#[serde(default, deny_unknown_fields)]
pub struct Hidden {
    /// As `owned_by` in `/v1/models`. New models of a hidden maker are hidden too.
    pub makers: Vec<String>,
    pub models: Vec<String>,
}

pub async fn read(db: &PgPool, account: Uuid) -> Result<Hidden> {
    let saved: Option<Value> = sqlx::query_scalar("SELECT hidden FROM core.hidden_model WHERE account_id = $1")
        .bind(account)
        .fetch_optional(db)
        .await?;
    Ok(saved.and_then(|saved| serde_json::from_value(saved).ok()).unwrap_or_default())
}

/// Replaces the whole list. A name that is not served now is kept: the model may come back.
pub async fn save(db: &PgPool, account: Uuid, mut list: Hidden) -> Result<Hidden> {
    for names in [&mut list.makers, &mut list.models] {
        names.sort();
        names.dedup();
        if names.len() > MAX_NAMES || names.iter().any(|name| name.trim().is_empty() || name.len() > MAX_NAME) {
            return Err(bad("That list of hidden models is too long, or has an empty name"));
        }
    }
    sqlx::query(
        "INSERT INTO core.hidden_model (account_id, hidden) VALUES ($1, $2)
         ON CONFLICT (account_id) DO UPDATE SET hidden = EXCLUDED.hidden, updated_at = now()",
    )
    .bind(account)
    .bind(json!(list))
    .execute(db)
    .await?;
    Ok(list)
}
