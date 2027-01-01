//! The SSH public keys a person keeps, so they give one once and pick it for every server. A key made for them is made
//! in their browser: its private half never comes here.
use serde_json::{Value, json};
use sqlx::Row;
use tara_db::{Error, Result, StatusCode, bad};
use uuid::Uuid;

use crate::{Servers, rules};

const MAX_KEYS: i64 = 20;

impl Servers {
    pub async fn ssh_keys(&self, account: Uuid) -> Result<Vec<Value>> {
        let rows = sqlx::query("SELECT id, name, public_key, fingerprint FROM core.ssh_key WHERE account_id = $1 ORDER BY created_at DESC")
            .bind(account)
            .fetch_all(&self.db)
            .await?;
        Ok(rows
            .iter()
            .map(|row| {
                json!({"id": row.get::<Uuid, _>("id"), "name": row.get::<String, _>("name"),
                    "publicKey": row.get::<String, _>("public_key"), "fingerprint": row.get::<String, _>("fingerprint")})
            })
            .collect())
    }

    /// Keeps a public key. One they have already only gets the new name.
    pub async fn save_ssh_key(&self, account: Uuid, name: &str, key: &str) -> Result<Value> {
        let name = name.trim();
        if name.is_empty() || name.chars().count() > 60 || name.chars().any(char::is_control) {
            return Err(bad("The name must be 1 to 60 characters"));
        }
        let (key, fingerprint) = rules::parse_ssh_key(key).map_err(bad)?;
        if key.len() > 2000 {
            return Err(bad("The key is too long"));
        }
        let have: i64 = sqlx::query_scalar("SELECT count(*) FROM core.ssh_key WHERE account_id = $1 AND fingerprint <> $2")
            .bind(account)
            .bind(&fingerprint)
            .fetch_one(&self.db)
            .await?;
        if have >= MAX_KEYS {
            return Err(bad("You can keep up to 20 keys. Remove one first"));
        }
        let id: Uuid = sqlx::query_scalar(
            "INSERT INTO core.ssh_key (id, account_id, name, public_key, fingerprint) VALUES ($1, $2, $3, $4, $5)
             ON CONFLICT (account_id, fingerprint) DO UPDATE SET name = excluded.name RETURNING id",
        )
        .bind(Uuid::new_v4())
        .bind(account)
        .bind(name)
        .bind(&key)
        .bind(&fingerprint)
        .fetch_one(&self.db)
        .await?;
        Ok(json!({"id": id, "name": name, "publicKey": key, "fingerprint": fingerprint}))
    }

    /// Takes it off the list. Servers that have it keep it.
    pub async fn forget_ssh_key(&self, account: Uuid, id: Uuid) -> Result<()> {
        let gone = sqlx::query("DELETE FROM core.ssh_key WHERE id = $1 AND account_id = $2")
            .bind(id)
            .bind(account)
            .execute(&self.db)
            .await?
            .rows_affected();
        if gone == 0 {
            return Err(Error(StatusCode::NOT_FOUND, "There is no such key".into()));
        }
        Ok(())
    }
}
