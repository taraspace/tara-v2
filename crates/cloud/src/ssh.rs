//! Tara signs in to a person's server to run commands. Lightsail hands out a key and a certificate that last a few
//! minutes (GetInstanceAccessDetails), so no private key is ever stored. Commands and output are never logged.
use std::{sync::Arc, time::Duration};

use russh::{
    ChannelMsg, client,
    keys::{Certificate, HashAlg, PrivateKeyWithHashAlg, PublicKeyOrCertificate, decode_secret_key},
};
use serde_json::{Value, json};
use tara_db::{Error, Result, StatusCode};

const MAX_OUTPUT: usize = 16_000;

struct Host {
    /// The host's keys as Lightsail reports them (base64). Empty: Lightsail sent none, so any key is taken.
    keys: Vec<String>,
}

impl client::Handler for Host {
    type Error = russh::Error;

    async fn check_server_key(&mut self, key: &PublicKeyOrCertificate) -> std::result::Result<bool, Self::Error> {
        let theirs = match key {
            PublicKeyOrCertificate::PublicKey { key, .. } => key.to_openssh().unwrap_or_default(),
            _ => String::new(),
        };
        Ok(self.keys.is_empty() || self.keys.iter().any(|known| !known.is_empty() && theirs.contains(known.as_str())))
    }
}

fn failed(why: impl std::fmt::Display) -> Error {
    Error(StatusCode::BAD_GATEWAY, format!("Could not reach the server over SSH: {why}"))
}

/// `details` is GetInstanceAccessDetails' `accessDetails`. Gives the exit code and the end of stdout and stderr.
pub async fn run(details: &Value, command: &str, timeout: Duration) -> Result<Value> {
    let text = |name: &str| details[name].as_str().unwrap_or_default().to_owned();
    let (ip, user) = (text("ipAddress"), text("username"));
    if ip.is_empty() || user.is_empty() {
        return Err(Error(
            StatusCode::CONFLICT,
            "The server has no address yet. Try again when it is running.".into(),
        ));
    }
    let key = decode_secret_key(&text("privateKey"), None).map_err(failed)?;
    let cert = Certificate::from_openssh(text("certKey").trim()).map_err(failed)?;
    let keys = details["hostKeys"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|host| host["publicKey"].as_str().map(|key| key.split_whitespace().last().unwrap_or(key).to_owned()))
        .collect();
    let config = Arc::new(client::Config {
        inactivity_timeout: Some(timeout),
        ..Default::default()
    });

    let work = async {
        let mut session = client::connect(config, (ip.as_str(), 22), Host { keys }).await.map_err(failed)?;
        // Only RSA keys use this. Without it they sign with SHA-1, which OpenSSH refuses since 8.8 (Ubuntu 22.04).
        let hash = session.best_supported_rsa_hash().await.map_err(failed)?.unwrap_or(Some(HashAlg::Sha512));
        let signed_in = session
            .authenticate_openssh_cert(&user, PrivateKeyWithHashAlg::new(Arc::new(key), hash), cert)
            .await
            .map_err(failed)?;
        if !signed_in.success() {
            return Err(failed("the certificate was refused"));
        }
        let mut channel = session.channel_open_session().await.map_err(failed)?;
        channel.exec(true, command).await.map_err(failed)?;
        let (mut out, mut err, mut code) = (Vec::new(), Vec::new(), None);
        while let Some(message) = channel.wait().await {
            match message {
                ChannelMsg::Data { data } => out.extend_from_slice(&data),
                ChannelMsg::ExtendedData { data, .. } => err.extend_from_slice(&data),
                ChannelMsg::ExitStatus { exit_status } => code = Some(exit_status),
                _ => {}
            }
        }
        let _ = session.disconnect(russh::Disconnect::ByApplication, "", "en").await;
        Ok(json!({"exitCode": code, "stdout": tail(&out), "stderr": tail(&err), "user": user, "host": ip}))
    };
    tokio::time::timeout(timeout, work)
        .await
        .map_err(|_| Error(StatusCode::GATEWAY_TIMEOUT, "The command ran past its time limit and was cut off.".into()))?
}

/// The last `MAX_OUTPUT` characters, where what matters usually is.
fn tail(bytes: &[u8]) -> String {
    let text = String::from_utf8_lossy(bytes);
    let count = text.chars().count();
    if count <= MAX_OUTPUT {
        return text.into_owned();
    }
    let rest: String = text.chars().skip(count - MAX_OUTPUT).collect();
    format!("[{} characters cut]\n{rest}", count - MAX_OUTPUT)
}
