//! Swarm: a hosted Orbit app (its own web stack, sign-in and database), reached as an app's actions.
//!
//! Tara does not store Swarm's data. It calls the app's own action endpoint (`{SWARM_ORIGIN}/api/orbit/actions/...`)
//! with a shared secret (`SWARM_ACTION_SECRET`) and the person's Tara account id. Swarm verifies the secret, and its
//! owner functions verify a proof derived from the same secret before touching a linked profile. The account link
//! itself is made in the app: Orbit hands it a short-lived code made here (`swarm_link`).
#![forbid(unsafe_code)]

mod tools;

pub use tools::Spec;

use std::time::{Duration, SystemTime, UNIX_EPOCH};

use hmac::{Hmac, Mac};
use serde_json::{Value, json};
use sha2::Sha256;
use tara_db::{Error, Result, StatusCode, bad};
use uuid::Uuid;

const TIMEOUT: Duration = Duration::from_secs(20);
/// How long a linking code stays good. The person presses Connect Tara in the app and the frame sends it at once.
const LINK_SECONDS: u64 = 300;

#[derive(Clone)]
pub struct Swarm {
    origin: Option<String>,
    secret: Option<String>,
    http: reqwest::Client,
}

fn hex(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        use std::fmt::Write;
        let _ = write!(out, "{byte:02x}");
    }
    out
}

fn sign(secret: &str, message: &str) -> String {
    let mut mac = Hmac::<Sha256>::new_from_slice(secret.as_bytes()).expect("HMAC accepts a key of any length");
    mac.update(message.as_bytes());
    hex(&mac.finalize().into_bytes())
}

impl Swarm {
    /// `origin` is where the app lives (`SWARM_ORIGIN`); `secret` is shared with its server (`SWARM_ACTION_SECRET`).
    /// Without both, the app is listed and every action says it is off.
    pub fn new(origin: Option<String>, secret: Option<String>) -> Self {
        let clean = |value: Option<String>| value.map(|text| text.trim().trim_end_matches('/').to_owned()).filter(|text| !text.is_empty());
        Self {
            origin: clean(origin),
            secret: clean(secret),
            http: reqwest::Client::builder().timeout(TIMEOUT).build().unwrap_or_else(|_| reqwest::Client::new()),
        }
    }

    pub fn available(&self) -> bool {
        self.origin.is_some() && self.secret.is_some()
    }

    fn parts(&self) -> Result<(&str, &str)> {
        match (self.origin.as_deref(), self.secret.as_deref()) {
            (Some(origin), Some(secret)) => Ok((origin, secret)),
            _ => Err(Error(
                StatusCode::SERVICE_UNAVAILABLE,
                "Swarm is off here: set SWARM_ORIGIN and SWARM_ACTION_SECRET".into(),
            )),
        }
    }

    /// A short-lived code the Swarm app trades for the person's Tara account id, linking the two profiles. The app's
    /// server checks the signature with the shared secret; nobody else can read the account id from it without it.
    pub fn link_code(&self, account: Uuid) -> Result<Value> {
        let (_, secret) = self.parts()?;
        let expires = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs() + LINK_SECONDS;
        let payload = format!("{account}:{expires}");
        let signature = sign(secret, &format!("link:{payload}"));
        Ok(json!({"code": format!("{payload}:{signature}"), "expiresIn": LINK_SECONDS}))
    }

    /// Sends one action to the app's endpoint with the shared secret and the person's Tara account id.
    pub(crate) async fn call(&self, account: Uuid, action: &str, arguments: &Value, once: &str) -> Result<Value> {
        let (origin, secret) = self.parts()?;
        let response = self
            .http
            .post(format!("{origin}/api/orbit/actions/{action}"))
            .header("x-tara-secret", secret)
            .header("x-tara-account", account.to_string())
            .header("x-idempotency-key", once)
            .json(&json!({"account": account, "arguments": arguments, "once": once}))
            .send()
            .await
            .map_err(|error| Error(StatusCode::BAD_GATEWAY, format!("Swarm could not be reached: {error}")))?;
        let status = response.status();
        let body: Value = response.json().await.unwrap_or(Value::Null);
        if status.is_success() {
            return Ok(body);
        }
        let message = body["error"]
            .as_str()
            .or_else(|| body["message"].as_str())
            .unwrap_or("Swarm refused the request")
            .to_owned();
        let code = match status.as_u16() {
            400 | 422 => StatusCode::BAD_REQUEST,
            401 | 403 => StatusCode::FORBIDDEN,
            404 => StatusCode::NOT_FOUND,
            409 => StatusCode::CONFLICT,
            503 => StatusCode::SERVICE_UNAVAILABLE,
            _ => StatusCode::BAD_GATEWAY,
        };
        Err(Error(code, message))
    }

    /// Runs one Swarm tool by its chat name.
    pub async fn run(&self, account: Uuid, tool: &str, arguments: Value, once: &str) -> Result<Value> {
        let action = match tool {
            "swarm_feed" => "feed",
            "swarm_search" => "search",
            "swarm_artifact" => "artifact",
            "swarm_my_profile" => "profile",
            "swarm_my_items" => "mine",
            "swarm_update_persona" => "update_persona",
            "swarm_set_audience" => "set_audience",
            "swarm_link" => return self.link_code(account),
            _ => return Err(bad("There is no such action")),
        };
        self.call(account, action, &arguments, once).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn link_code_is_bound_to_the_account_and_expires() {
        let swarm = Swarm::new(Some("https://swarm.example/".into()), Some("s3cret".into()));
        let account = Uuid::parse_str("11111111-1111-4111-8111-111111111111").unwrap();
        let answer = swarm.link_code(account).unwrap();
        let code = answer["code"].as_str().unwrap();
        let mut parts = code.split(':');
        assert_eq!(parts.next(), Some("11111111-1111-4111-8111-111111111111"));
        let expires: u64 = parts.next().unwrap().parse().unwrap();
        assert!(expires > 0);
        let signature = parts.next().unwrap();
        assert_eq!(signature, sign("s3cret", &format!("link:{account}:{expires}")));
        // A different secret gives a different signature.
        assert_ne!(signature, sign("other", &format!("link:{account}:{expires}")));
    }

    #[test]
    fn off_without_both_values() {
        assert!(!Swarm::new(None, Some("x".into())).available());
        assert!(!Swarm::new(Some("x".into()), None).available());
        assert!(!Swarm::new(Some("  ".into()), Some("x".into())).available());
        assert!(Swarm::new(Some("http://localhost:3001".into()), Some("x".into())).available());
    }
}
