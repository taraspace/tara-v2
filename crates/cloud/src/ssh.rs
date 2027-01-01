//! Tara signs in to a person's server to run commands: with her own key from their vault, or, where the provider's
//! account allows it, with a key and certificate Lightsail hands out for a few minutes (GetInstanceAccessDetails).
//! Commands and output are never logged.
use std::{
    sync::{Arc, Mutex},
    time::Duration,
};

use bytes::Bytes;
use russh::{
    ChannelMsg, client,
    keys::{Certificate, HashAlg, PrivateKeyWithHashAlg, PublicKeyOrCertificate, decode_secret_key},
};
use serde_json::{Value, json};
use tara_db::{Error, Result, StatusCode};

const MAX_OUTPUT: usize = 16_000;
/// Of what a command prints, the most held here: the end of it is what is shown.
const HELD: usize = 1 << 20;
/// A machine that does not answer at all is told so, well before the command's own time limit.
const KNOCK: Duration = Duration::from_secs(15);

/// How to sign in.
pub struct Login {
    pub ip: String,
    pub port: u16,
    pub user: String,
    /// The private key, OpenSSH format.
    pub key: String,
    /// Lightsail's certificate for its own short-lived key.
    pub certificate: Option<String>,
    /// The host's keys known already (base64). Empty: the first one seen is taken, and given back to be kept.
    pub hosts: Vec<String>,
}

impl Login {
    /// `details` is GetInstanceAccessDetails' `accessDetails`.
    pub fn lightsail(details: &Value) -> Self {
        let text = |name: &str| details[name].as_str().unwrap_or_default().to_owned();
        Self {
            ip: text("ipAddress"),
            port: 22,
            user: text("username"),
            key: text("privateKey"),
            certificate: Some(text("certKey").trim().to_owned()),
            hosts: details["hostKeys"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|host| {
                    host["publicKey"]
                        .as_str()
                        .map(|key| key.split_whitespace().max_by_key(|word| word.len()).unwrap_or(key).to_owned())
                })
                .collect(),
        }
    }
}

struct Host {
    known: Vec<String>,
    seen: Arc<Mutex<Option<String>>>,
}

impl client::Handler for Host {
    type Error = russh::Error;

    async fn check_server_key(&mut self, key: &PublicKeyOrCertificate) -> std::result::Result<bool, Self::Error> {
        let theirs = match key {
            PublicKeyOrCertificate::PublicKey { key, .. } => key.to_openssh().unwrap_or_default(),
            _ => String::new(),
        };
        let data = theirs.split_whitespace().nth(1).unwrap_or_default().to_owned();
        let fine = !data.is_empty() && (self.known.is_empty() || self.known.contains(&data));
        if fine && let Ok(mut seen) = self.seen.lock() {
            *seen = Some(data);
        }
        Ok(fine)
    }
}

fn failed(why: impl std::fmt::Display) -> Error {
    Error(StatusCode::BAD_GATEWAY, format!("Could not reach the server over SSH: {why}"))
}

/// What a command printed, and the host's key.
pub struct Done {
    pub code: Option<u32>,
    pub out: Vec<u8>,
    pub err: Vec<u8>,
    pub host: Option<String>,
}

impl Done {
    /// As Tara and the screen get it: the exit code and the end of what was printed.
    pub fn told(&self, user: &str, ip: &str) -> Value {
        json!({"exitCode": self.code, "stdout": tail(&self.out), "stderr": tail(&self.err), "user": user, "host": ip})
    }
}

/// Keeps the end of what does not fit.
fn hold(kept: &mut Vec<u8>, more: &[u8]) {
    kept.extend_from_slice(more);
    if kept.len() > 2 * HELD {
        kept.drain(..kept.len() - HELD);
    }
}

/// `input` is what the command reads. With `whole`, all it prints is wanted, and more than that many bytes is refused.
pub async fn run(login: Login, command: &str, input: Option<Bytes>, timeout: Duration, whole: Option<usize>) -> Result<Done> {
    let Login {
        ip,
        port,
        user,
        key,
        certificate,
        hosts,
    } = login;
    if ip.is_empty() || user.is_empty() {
        return Err(Error(
            StatusCode::CONFLICT,
            "The server has no address yet. Try again when it is running.".into(),
        ));
    }
    let key = decode_secret_key(&key, None).map_err(failed)?;
    let certificate = certificate.map(|text| Certificate::from_openssh(&text).map_err(failed)).transpose()?;
    let seen = Arc::new(Mutex::new(None));
    let host = Host {
        known: hosts,
        seen: seen.clone(),
    };
    let config = Arc::new(client::Config {
        inactivity_timeout: Some(timeout),
        ..Default::default()
    });

    let work = async {
        let mut session = tokio::time::timeout(KNOCK, client::connect(config, (ip.as_str(), port), host))
            .await
            .map_err(|_| failed("it did not answer"))?
            .map_err(failed)?;
        // Only RSA keys use this. Without it they sign with SHA-1, which OpenSSH refuses since 8.8 (Ubuntu 22.04).
        let hash = session.best_supported_rsa_hash().await.map_err(failed)?.unwrap_or(Some(HashAlg::Sha512));
        let key = PrivateKeyWithHashAlg::new(Arc::new(key), hash);
        let signed_in = match certificate {
            Some(certificate) => session.authenticate_openssh_cert(&user, key, certificate).await,
            None => session.authenticate_publickey(&user, key).await,
        }
        .map_err(failed)?;
        if !signed_in.success() {
            return Err(failed("Tara's key was refused"));
        }
        let mut channel = session.channel_open_session().await.map_err(failed)?;
        channel.exec(true, command).await.map_err(failed)?;
        if let Some(input) = input {
            channel.data(&input[..]).await.map_err(failed)?;
            channel.eof().await.map_err(failed)?;
        }
        let (mut out, mut err, mut code) = (Vec::new(), Vec::new(), None);
        while let Some(message) = channel.wait().await {
            match message {
                ChannelMsg::Data { data } => match whole {
                    Some(most) if out.len() + data.len() > most => {
                        return Err(Error(StatusCode::PAYLOAD_TOO_LARGE, format!("That is more than {} MB", most >> 20)));
                    }
                    Some(_) => out.extend_from_slice(&data),
                    None => hold(&mut out, &data),
                },
                ChannelMsg::ExtendedData { data, .. } => hold(&mut err, &data),
                ChannelMsg::ExitStatus { exit_status } => code = Some(exit_status),
                _ => {}
            }
        }
        let _ = session.disconnect(russh::Disconnect::ByApplication, "", "en").await;
        Ok((code, out, err))
    };
    let (code, out, err) = tokio::time::timeout(timeout, work)
        .await
        .map_err(|_| Error(StatusCode::GATEWAY_TIMEOUT, "The command ran past its time limit and was cut off.".into()))??;
    Ok(Done {
        code,
        out,
        err,
        host: seen.lock().ok().and_then(|mut seen| seen.take()),
    })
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
