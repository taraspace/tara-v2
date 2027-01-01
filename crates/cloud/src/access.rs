//! Letting Tara in to a server. The person says yes; a key is made in their vault, its public half goes to the server,
//! and the private half is used only here: no tool, screen or model is given it. Taking it back removes both.
use std::time::Duration;

use bytes::Bytes;
use serde_json::{Value, json};
use sqlx::Row;
use tara_db::{Error, Result, StatusCode, bad};
use tara_secrets::{By, Secrets};
use uuid::Uuid;

use crate::{Server, Servers, rules, ssh, upstream};

fn key_name(id: Uuid) -> String {
    format!("SERVER_{}_KEY", id.simple().to_string()[..12].to_uppercase())
}

impl Servers {
    fn vault(&self) -> Result<&Secrets> {
        self.secrets
            .as_ref()
            .filter(|vault| vault.available())
            .ok_or_else(|| Error(StatusCode::SERVICE_UNAVAILABLE, "Tara cannot keep a key of her own right now".into()))
    }

    /// Makes Tara's key for one server and gives its public half.
    pub(crate) async fn new_key(&self, account: Uuid, id: Uuid, server: &str) -> Result<String> {
        let vault = self.vault()?;
        let note = format!("Tara's own key for the server \"{server}\". Taking away her access deletes it.");
        let (secret, public) = vault.generate_ssh(account, &key_name(id), &note, By::Tara).await?;
        // Never through {{secret.NAME}}: only `exec` uses it.
        vault.change(account, secret, None, Some(false), None, By::Tara).await?;
        // The last word marks it as hers, so taking access away removes this line and no other.
        Ok(format!("{} tara-access", rules::parse_ssh_key(&public).map_err(bad)?.0))
    }

    /// Archives the key of a server that is gone or that Tara may no longer enter.
    pub(crate) async fn forget_key(&self, id: Uuid) {
        let Ok(vault) = self.vault() else { return };
        let work = async {
            let account: Uuid = sqlx::query_scalar("SELECT account_id FROM core.server WHERE id = $1")
                .bind(id)
                .fetch_one(&self.db)
                .await?;
            let name = key_name(id);
            if let Some(held) = vault.list(account, false).await?.into_iter().find(|one| one.name == name) {
                vault.change(account, held.id, None, None, Some(true), By::Tara).await?;
            }
            Ok::<_, Error>(())
        };
        if let Err(error) = work.await {
            tracing::warn!(server = %id, error = %error.1, "a server's key was not archived");
        }
    }

    /// Turns Tara's access on or off. Turning it on for a server made without it needs the provider to let us in once;
    /// where it does not, the person adds the public key themselves.
    pub async fn set_access(&self, account: Uuid, id: Uuid, on: bool) -> Result<Value> {
        let (server, instance) = self.owned(account, id).await?;
        if server.own && !on {
            return Err(bad("This is their own server: disconnect_server takes Tara's key off it"));
        }
        if server.status != "active" {
            return Err(bad("Tara's access can be changed while the server is active"));
        }
        if on == server.tara_access {
            return Ok(json!({"taraAccess": on}));
        }
        if !on {
            // Hers alone goes; the person's keys stay. What cannot be reached still loses the key in the vault.
            let taken = self.take_key_off(account, &server, &instance).await;
            self.allow(id, false).await?;
            self.forget_key(id).await;
            tracing::info!(server = %id, %account, removed = taken, "tara's access taken away");
            return Ok(json!({"taraAccess": false, "removedFromServer": taken}));
        }
        let public = self.new_key(account, id, &server.name).await?;
        let add = format!("install -d -m 700 ~/.ssh && printf '%s\\n' '{public}' >> ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys");
        let added = match self.provider_login(&instance).await {
            Ok(login) => ssh::run(login, &add, None, Duration::from_secs(20), None)
                .await
                .is_ok_and(|done| done.code == Some(0)),
            Err(_) => false,
        };
        self.allow(id, true).await?;
        tracing::info!(server = %id, %account, added, "tara let in to a server");
        Ok(if added {
            json!({"taraAccess": true, "installed": true})
        } else {
            json!({"taraAccess": true, "installed": false, "publicKey": public, "user": server.ssh_user,
                "note": "The key could not be put on the server from here. The person adds this line to ~/.ssh/authorized_keys on it."})
        })
    }

    /// Removes the line that lets Tara in, and no other. Whether it went.
    pub(crate) async fn take_key_off(&self, account: Uuid, server: &Server, instance: &str) -> bool {
        // On their own server someone else may have let their Tara in too, so only this very key goes.
        let key: Option<String> = sqlx::query_scalar("SELECT tara_key FROM core.server WHERE id = $1")
            .bind(server.id)
            .fetch_one(&self.db)
            .await
            .unwrap_or_default();
        let line = match key.as_deref().and_then(|key| key.split_whitespace().nth(1)) {
            Some(key) => format!("\\|{key}|d"),
            None if server.own => return false,
            None => "/ tara-access$/d".into(),
        };
        let command = format!("sed -i '{line}' ~/.ssh/authorized_keys");
        self.signed_in(account, server, instance, &command, None, Duration::from_secs(20), None)
            .await
            .is_ok_and(|done| done.code == Some(0))
    }

    async fn allow(&self, id: Uuid, on: bool) -> Result<()> {
        sqlx::query("UPDATE core.server SET tara_access = $2 WHERE id = $1")
            .bind(id)
            .bind(on)
            .execute(&self.db)
            .await?;
        Ok(())
    }

    /// Lightsail's key and certificate for the next few minutes.
    async fn provider_login(&self, instance: &str) -> Result<ssh::Login> {
        let asked = json!({"instanceName": instance, "protocol": "ssh"});
        let access = self.aws()?.call(&self.client, "GetInstanceAccessDetails", &asked).await.map_err(upstream)?;
        Ok(ssh::Login::lightsail(&access["accessDetails"]))
    }

    #[allow(clippy::too_many_arguments)]
    async fn signed_in(
        &self,
        account: Uuid,
        server: &Server,
        instance: &str,
        command: &str,
        input: Option<Bytes>,
        limit: Duration,
        whole: Option<usize>,
    ) -> Result<ssh::Done> {
        let key = match &self.secrets {
            Some(vault) => vault.named(account, &key_name(server.id)).await?,
            None => None,
        };
        let login = match key {
            Some(key) => {
                let known: Option<String> = sqlx::query("SELECT host_key FROM core.server WHERE id = $1")
                    .bind(server.id)
                    .fetch_one(&self.db)
                    .await?
                    .get("host_key");
                ssh::Login {
                    ip: server.public_ip.clone().unwrap_or_default(),
                    port: server.ssh_port,
                    user: server.ssh_user.clone(),
                    key,
                    certificate: None,
                    hosts: known.into_iter().collect(),
                }
            }
            None if server.own => return Err(bad("Tara's key for this server is gone from their Secrets. Disconnect it and connect it again")),
            None => self.provider_login(instance).await?,
        };
        let done = match ssh::run(login, command, input, limit, whole).await {
            // The person has not put the key there yet, or something in the address is wrong.
            Err(Error(StatusCode::BAD_GATEWAY, why)) if let Some(setup) = &server.setup => {
                return Err(Error(
                    StatusCode::CONFLICT,
                    format!(
                        "{why}. Not connected yet: the person signs in to the server as {} and runs this there once: {setup}",
                        server.ssh_user
                    ),
                ));
            }
            // A new machine answers before its keys are in place.
            Err(Error(StatusCode::BAD_GATEWAY, _)) if !server.own && self.just_made(server.id).await? => {
                return Err(Error(
                    StatusCode::CONFLICT,
                    "The server is still starting up. Try again in half a minute".into(),
                ));
            }
            done => done?,
        };
        if let Some(host) = &done.host {
            sqlx::query("UPDATE core.server SET host_key = coalesce(host_key, $2), connected_at = coalesce(connected_at, now()) WHERE id = $1 AND (host_key IS NULL OR connected_at IS NULL)")
                .bind(server.id)
                .bind(host)
                .execute(&self.db)
                .await?;
        }
        Ok(done)
    }

    async fn just_made(&self, id: Uuid) -> Result<bool> {
        Ok(
            sqlx::query_scalar("SELECT created_at > now() - interval '3 minutes' FROM core.server WHERE id = $1")
                .bind(id)
                .fetch_one(&self.db)
                .await?,
        )
    }

    /// Runs a shell command on the server as its SSH user, for Tara: to set it up, deploy and look at it.
    pub async fn exec(&self, account: Uuid, id: Uuid, command: &str, seconds: u64) -> Result<Value> {
        self.exec_with(account, id, command, None, seconds).await
    }

    /// Puts a file on the server. `path` is ours, never a person's.
    pub async fn send_file(&self, account: Uuid, id: Uuid, path: &str, body: Bytes) -> Result<()> {
        let out = self.exec_with(account, id, &format!("umask 077; cat > '{path}'"), Some(body), 300).await?;
        if out["exitCode"] == 0 {
            return Ok(());
        }
        Err(Error(
            StatusCode::BAD_GATEWAY,
            "The files could not be written to the server. Its disk may be full".into(),
        ))
    }

    /// Puts a file where the person wants it, whole or not at all. Gives its full path.
    pub async fn put_file(&self, account: Uuid, id: Uuid, path: &str, body: Bytes) -> Result<String> {
        let at = rules::quoted_path(path).map_err(bad)?;
        let command = format!(
            "set -e; p={at}; mkdir -p \"$(dirname \"$p\")\"; if [ -d \"$p\" ]; then echo 'That is a folder: give the file a name too' >&2; exit 1; fi; \
             t=\"$p.tara-part\"; trap 'rm -f \"$t\"' EXIT; cat > \"$t\"; [ \"$(wc -c < \"$t\")\" -eq {} ]; mv \"$t\" \"$p\"; realpath \"$p\"",
            body.len()
        );
        let out = self.exec_with(account, id, &command, Some(body), 600).await?;
        if out["exitCode"] == 0 {
            return Ok(out["stdout"].as_str().unwrap_or_default().trim().to_owned());
        }
        Err(bad(&format!("It was not copied: {}", out["stderr"].as_str().unwrap_or_default().trim())))
    }

    /// A file from the server, whole.
    pub async fn read_file(&self, account: Uuid, id: Uuid, path: &str, most: usize) -> Result<Vec<u8>> {
        let at = rules::quoted_path(path).map_err(bad)?;
        let (server, instance) = self.may_enter(account, id).await?;
        tracing::info!(server = %id, %account, "file read from server");
        let done = self
            .signed_in(account, &server, &instance, &format!("cat {at}"), None, Duration::from_secs(600), Some(most))
            .await?;
        if done.code == Some(0) {
            return Ok(done.out);
        }
        Err(bad(&format!("It could not be read: {}", String::from_utf8_lossy(&done.err).trim())))
    }

    /// The server, when it runs and Tara may sign in to it.
    async fn may_enter(&self, account: Uuid, id: Uuid) -> Result<(Server, String)> {
        let (server, instance) = self.owned(account, id).await?;
        if server.status != "active" {
            return Err(Error(StatusCode::CONFLICT, format!("The server is {}, not running.", server.status)));
        }
        if !server.tara_access {
            return Err(Error(
                StatusCode::FORBIDDEN,
                "Tara may not sign in to this server. The person can let her in with set_server_access, or in the Servers app".into(),
            ));
        }
        // One Tara rents out is never entered with Servers off.
        if !server.own {
            self.aws()?;
        }
        Ok((server, instance))
    }

    async fn exec_with(&self, account: Uuid, id: Uuid, command: &str, input: Option<Bytes>, seconds: u64) -> Result<Value> {
        let (server, instance) = self.may_enter(account, id).await?;
        if command.trim().is_empty() || command.len() > 64_000 {
            return Err(bad("Give a command of at most 64,000 characters"));
        }
        tracing::info!(server = %id, %account, "command run on server");
        let done = self
            .signed_in(account, &server, &instance, command, input, Duration::from_secs(seconds.clamp(5, 900)), None)
            .await?;
        Ok(done.told(&server.ssh_user, server.public_ip.as_deref().unwrap_or_default()))
    }
}
