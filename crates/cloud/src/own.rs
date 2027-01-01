//! A server the person already has, rented anywhere. They give its address and who to sign in as; Tara makes a key of her
//! own and they put its public half there with one command, so no password or private key of theirs comes here.
use std::{net::IpAddr, time::Duration};

use serde_json::{Value, json};
use tara_db::{Error, Result, StatusCode, bad};
use uuid::Uuid;

use crate::{Server, Servers};

/// Connected at once, and made in a day: Tara knocks at the address, so this is not a way to knock at many.
const MOST: i64 = 10;
const MOST_A_DAY: i64 = 20;

/// Run on the server by the person, once. The line break first: the file may not end with one.
pub(crate) fn setup(public: &str) -> String {
    format!("mkdir -p ~/.ssh && chmod 700 ~/.ssh && printf '\\n%s\\n' '{public}' >> ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys")
}

/// The public address behind what they typed. It is looked up once and kept, so a name cannot lead somewhere else later.
async fn locate(address: &str, port: u16) -> Result<IpAddr> {
    let host = address.trim().trim_start_matches('[').trim_end_matches(']');
    let fine = (1..=253).contains(&host.len()) && host.chars().all(|c| c.is_ascii_alphanumeric() || ".-:".contains(c));
    if !fine {
        return Err(bad("The address must be an IP address or a name, such as 203.0.113.5 or vps.example.com"));
    }
    let found: Vec<IpAddr> = match host.parse() {
        Ok(ip) => vec![ip],
        Err(_) => tokio::time::timeout(Duration::from_secs(5), tokio::net::lookup_host((host, port)))
            .await
            .ok()
            .and_then(|found| found.ok())
            .map(|found| found.map(|each| each.ip()).collect())
            .unwrap_or_default(),
    };
    if found.is_empty() {
        return Err(bad("No server was found at that name"));
    }
    if !found.iter().all(|ip| tara_mcp::safe::public(*ip)) {
        return Err(bad("That address is private: Tara can only reach a server that is on the internet"));
    }
    Ok(found.iter().copied().find(IpAddr::is_ipv4).unwrap_or(found[0]))
}

impl Servers {
    /// Whether the person's own servers can be connected: Tara's key for each needs the vault.
    pub fn can_connect(&self) -> bool {
        self.secrets.as_ref().is_some_and(tara_secrets::Secrets::available)
    }

    /// Adds it and makes Tara's key. Nothing is reached yet. The same address again gives the one that is there.
    pub async fn connect(&self, account: Uuid, name: &str, address: &str, user: &str, port: u16, once: &str) -> Result<Server> {
        let (name, user) = (name.trim(), user.trim());
        if name.is_empty() || name.chars().count() > 40 || name.chars().any(char::is_control) {
            return Err(bad("The name must be 1 to 40 characters"));
        }
        let fine = (1..=32).contains(&user.len()) && !user.starts_with('-') && user.chars().all(|c| c.is_ascii_alphanumeric() || "_-.".contains(c));
        if !fine {
            return Err(bad("Say who to sign in as, such as root or ubuntu"));
        }
        if port == 0 {
            return Err(bad("The port must be 1 to 65535. It is 22 unless they changed it"));
        }
        if !self.can_connect() {
            return Err(Error(StatusCode::SERVICE_UNAVAILABLE, "Tara cannot keep a key of her own right now".into()));
        }
        let ip = locate(address, port).await?.to_string();

        let id = Uuid::new_v4();
        let mut tx = self.db.begin().await?;
        sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended('server:' || $1::text, 0))")
            .bind(account)
            .execute(&mut *tx)
            .await?;
        let before: Option<Uuid> = sqlx::query_scalar(
            "SELECT id FROM core.server WHERE account_id = $1 AND own AND status <> 'deleted' AND (once = $2 OR (public_ip = $3 AND ssh_port = $4 AND ssh_user = $5))",
        )
        .bind(account)
        .bind(once)
        .bind(&ip)
        .bind(i32::from(port))
        .bind(user)
        .fetch_optional(&mut *tx)
        .await?;
        if let Some(before) = before {
            tx.commit().await?;
            return self.get(account, before).await;
        }
        let (now, today): (i64, i64) = sqlx::query_as(
            "SELECT count(*) FILTER (WHERE status <> 'deleted'), count(*) FILTER (WHERE created_at > now() - interval '1 day') FROM core.server WHERE account_id = $1 AND own",
        )
        .bind(account)
        .fetch_one(&mut *tx)
        .await?;
        if now >= MOST || today >= MOST_A_DAY {
            return Err(bad(&format!(
                "You can have up to {MOST} servers of your own connected, and add {MOST_A_DAY} in a day"
            )));
        }
        // Made before the row is seen by anyone: a server without its key could never be entered.
        let public = self.new_key(account, id, name).await?;
        sqlx::query(
            "INSERT INTO core.server (id, account_id, name, plan, bundle_id, image, region, instance_name, ssh_user, ssh_key_fingerprint, status, price, once, expires_at,
                public_ip, tara_access, own, ssh_port, tara_key)
             VALUES ($1, $2, $3, 'own', 'own', '', '', $4, $5, '', 'active', 0, $6, now() + interval '100 years', $7, true, true, $8, $9)",
        )
        .bind(id)
        .bind(account)
        .bind(name)
        .bind(format!("own-{}", id.simple()))
        .bind(user)
        .bind(once)
        .bind(&ip)
        .bind(i32::from(port))
        .bind(&public)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        tracing::info!(server = %id, %account, "own server added");
        self.get(account, id).await
    }

    /// Takes Tara's key off it, where she can still get in, and the server off the list. Nothing else on it changes.
    pub async fn disconnect(&self, account: Uuid, id: Uuid) -> Result<Value> {
        let (server, instance) = self.owned(account, id).await?;
        if !server.own {
            return Err(bad("This server is rented from Tara: delete_server ends it and its charges"));
        }
        let removed = server.setup.is_none() && self.take_key_off(account, &server, &instance).await;
        self.mark_deleted(id).await?;
        tracing::info!(server = %id, %account, removed, "own server disconnected");
        Ok(
            json!({"disconnected": id, "keyRemoved": removed, "note": if removed || server.setup.is_some() { Value::Null } else {
                json!("Tara could not get in to take her key off. The person can delete the line ending in tara-access from ~/.ssh/authorized_keys there.")
            }}),
        )
    }
}
