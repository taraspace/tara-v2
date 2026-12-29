//! Where a reply's model calls go. By default Tara Gateway, called over HTTP with the person's built-in key, the
//! same way any program calls it: the gateway holds and settles the credit. A person may instead send chat to
//! another OpenAI-compatible gateway with their own key; that gateway bills them, and Tara charges nothing for it.
use std::{
    collections::HashMap,
    sync::{Mutex, OnceLock},
    time::{Duration, Instant},
};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::Row;
use tara_auth::User;
use tara_db::{Error, Result, StatusCode, bad};
use uuid::Uuid;

use crate::Chat;

/// Gateways a person can pick by name. `custom` takes any https address.
pub const PRESETS: &[(&str, &str, &str)] = &[
    ("openai", "OpenAI", "https://api.openai.com/v1"),
    ("anthropic", "Anthropic", "https://api.anthropic.com/v1"),
    ("openrouter", "OpenRouter", "https://openrouter.ai/api/v1"),
    ("groq", "Groq", "https://api.groq.com/openai/v1"),
    ("together", "Together", "https://api.together.xyz/v1"),
];

#[derive(Clone)]
pub struct Target {
    /// Ends in `/v1`.
    pub base: String,
    pub key: String,
    /// The other gateway's model name, used in place of the chat's.
    pub model: Option<String>,
    /// Tara Gateway: send the service header that lets the built-in key in.
    pub ours: bool,
    /// The member who caused a call on their team's key.
    pub actor: Option<Uuid>,
}

fn client() -> &'static reqwest::Client {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    CLIENT.get_or_init(|| reqwest::Client::builder().user_agent("Taraspace").build().expect("client"))
}

/// Tara Gateway's address: `GATEWAY_URL`, else this core.
fn tara_gateway() -> String {
    std::env::var("GATEWAY_URL")
        .ok()
        .filter(|value| !value.is_empty())
        .or_else(|| std::env::var("CORE_BIND").ok().map(|bind| format!("http://{bind}")))
        .unwrap_or_else(|| "http://127.0.0.1:4870".into())
        .trim_end_matches('/')
        .to_owned()
}

/// Google data stays in an account's chats, so once used it may go only where we know it is not trained on.
const GOOGLE_DATA: &str = "You have used Google apps in Tara, so your chats can go only through Tara's own gateway. Choose Tara in Models, Gateway.";

/// Each model call needs its target; looking it up is a database round trip, so a copy keeps it this long. A change
/// made on this copy applies at once, one made on another copy within this time.
const TARGET_TTL: Duration = Duration::from_secs(30);

fn targets() -> &'static Mutex<HashMap<Uuid, (Target, Instant)>> {
    static TARGETS: OnceLock<Mutex<HashMap<Uuid, (Target, Instant)>>> = OnceLock::new();
    TARGETS.get_or_init(Mutex::default)
}

fn forget(account: Uuid) {
    targets().lock().unwrap_or_else(|poisoned| poisoned.into_inner()).remove(&account);
}

/// Where `payer`'s calls go. A team (`payer.actor` is set) always uses Tara Gateway with its own built-in key,
/// never anyone's own gateway.
pub async fn target(chat: &Chat, payer: &User) -> Result<Target> {
    let (account, actor) = (payer.id, payer.actor);
    let known = targets()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .get(&account)
        .filter(|(_, at)| at.elapsed() < TARGET_TTL)
        .map(|(target, _)| target.clone());
    if let Some(target) = known {
        return allowed(chat, account, Target { actor, ..target }).await;
    }
    // One round trip for both: the other gateway if set, else the built-in key.
    let row = sqlx::query(
        "SELECT g.base_url, g.api_key, g.model, k.sealed FROM core.account a
         LEFT JOIN core.model_gateway g ON g.account_id = a.id AND a.account_kind = 'person'
         LEFT JOIN core.api_key k ON k.account_id = a.id AND k.kind IN ('internal','taraspace') AND k.name = 'Taraspace (built in)' AND k.revoked_at IS NULL
         WHERE a.id = $1",
    )
    .bind(account)
    .fetch_optional(&chat.db)
    .await?;
    let target = match row {
        Some(row) if row.get::<Option<String>, _>("base_url").is_some() => Target {
            base: row.get("base_url"),
            key: tara_auth::open(&row.get::<Vec<u8>, _>("api_key"))?,
            model: row.get("model"),
            ours: false,
            actor: None,
        },
        row => {
            let sealed = row.and_then(|row| row.get::<Option<Vec<u8>>, _>("sealed"));
            let key = match sealed.and_then(|sealed| tara_auth::open(&sealed).ok()) {
                Some(key) => key,
                None => tara_auth::builtin_key(&chat.auth, account).await?,
            };
            Target {
                base: format!("{}/v1", chat.gateway_url.clone().unwrap_or_else(tara_gateway)),
                key,
                model: None,
                ours: true,
                actor: None,
            }
        }
    };
    {
        let mut cached = targets().lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        if cached.len() >= 10_000 {
            cached.clear();
        }
        cached.insert(account, (target.clone(), Instant::now()));
    }
    allowed(chat, account, Target { actor, ..target }).await
}

/// Refuses another gateway to an account with Google data. Never cached: the data may have come a moment ago.
async fn allowed(chat: &Chat, account: Uuid, target: Target) -> Result<Target> {
    if !target.ours && tara_db::google_data::used(&chat.db, &[account]).await? {
        return Err(Error(StatusCode::FORBIDDEN, GOOGLE_DATA.into()));
    }
    Ok(target)
}

/// Sends a chat completion and returns the streaming answer, or the gateway's refusal as an error.
pub async fn complete(target: &Target, mut body: Value) -> Result<reqwest::Response> {
    if let Some(model) = &target.model {
        body["model"] = json!(model);
    }
    let client = if target.ours { client().clone() } else { pinned(&target.base).await? };
    let mut request = client.post(format!("{}/chat/completions", target.base)).bearer_auth(&target.key).json(&body);
    if target.ours {
        request = request.header(tara_auth::SERVICE_HEADER, tara_auth::service_secret().unwrap_or_default());
        if let Some(actor) = target.actor {
            request = request.header(tara_auth::ACTOR_HEADER, actor.to_string());
        }
    }
    let response = request
        .send()
        .await
        .map_err(|_| Error(StatusCode::BAD_GATEWAY, "Could not reach the model gateway.".into()))?;
    if response.status().is_success() {
        return Ok(response);
    }
    let status = StatusCode::from_u16(response.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
    let text = response.text().await.unwrap_or_default();
    let parsed: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
    let why = parsed["error"]["message"]
        .as_str()
        .or(parsed["error"].as_str())
        .map(str::to_owned)
        .unwrap_or_else(|| text.chars().take(300).collect());
    let why = if target.ours { why } else { format!("Your gateway refused: {why}") };
    Err(Error(status, why))
}

/// A client for a person's own gateway that connects only to the public address its name had when checked, so a
/// name that points (or later points) at an internal address cannot reach one.
async fn pinned(base: &str) -> Result<reqwest::Client> {
    let refused = || Error(StatusCode::BAD_REQUEST, "Your gateway's address does not lead to a public server.".into());
    let url = reqwest::Url::parse(base).map_err(|_| refused())?;
    let host = url.host_str().ok_or_else(refused)?.to_owned();
    let port = url.port_or_known_default().unwrap_or(443);
    let addrs: Vec<std::net::SocketAddr> = tokio::net::lookup_host((host.as_str(), port)).await.map_err(|_| refused())?.collect();
    let public = |ip: std::net::IpAddr| match ip {
        std::net::IpAddr::V4(ip) => {
            !(ip.is_private()
                || ip.is_loopback()
                || ip.is_link_local()
                || ip.is_unspecified()
                || ip.is_broadcast()
                || ip.is_documentation()
                || ip.octets()[0] == 100 && (64..128).contains(&ip.octets()[1])
                || ip.octets()[0] == 0)
        }
        std::net::IpAddr::V6(ip) => {
            !(ip.is_loopback()
                || ip.is_unspecified()
                || (ip.segments()[0] & 0xfe00) == 0xfc00
                || (ip.segments()[0] & 0xffc0) == 0xfe80
                || ip.to_ipv4_mapped().is_some())
        }
    };
    let addr = *addrs.first().ok_or_else(refused)?;
    if addrs.iter().any(|addr| !public(addr.ip())) {
        return Err(refused());
    }
    // No redirects: one could lead to an internal address.
    reqwest::Client::builder()
        .user_agent("Taraspace")
        .redirect(reqwest::redirect::Policy::none())
        .resolve(&host, addr)
        .build()
        .map_err(|_| refused())
}

// ---------- the person's choice ----------

#[derive(Serialize)]
pub struct Choice {
    /// `tara`, a preset, or `custom`.
    pub preset: String,
    pub base_url: Option<String>,
    pub model: Option<String>,
    pub presets: Vec<Value>,
}

fn presets() -> Vec<Value> {
    PRESETS
        .iter()
        .map(|(id, name, base)| json!({"id": id, "name": name, "baseUrl": base}))
        .collect()
}

pub async fn read(chat: &Chat, account: Uuid) -> Result<Choice> {
    let row = sqlx::query("SELECT preset, base_url, model FROM core.model_gateway WHERE account_id = $1")
        .bind(account)
        .fetch_optional(&chat.db)
        .await?;
    Ok(match row {
        Some(row) => Choice {
            preset: row.get("preset"),
            base_url: Some(row.get("base_url")),
            model: Some(row.get("model")),
            presets: presets(),
        },
        None => Choice {
            preset: "tara".into(),
            base_url: None,
            model: None,
            presets: presets(),
        },
    })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewChoice {
    pub preset: String,
    pub base_url: Option<String>,
    pub api_key: String,
    pub model: String,
}

/// An https address on a named host: never a bare IP, localhost or an internal name.
fn checked_base(base: &str) -> Result<String> {
    let url = reqwest::Url::parse(base.trim()).map_err(|_| bad("That is not a web address"))?;
    let host = url.host_str().unwrap_or_default().to_lowercase();
    let internal = host == "localhost" || host.ends_with(".local") || host.ends_with(".internal") || host.ends_with(".localhost");
    if url.scheme() != "https" || host.parse::<std::net::IpAddr>().is_ok() || host.starts_with('[') || internal || !host.contains('.') {
        return Err(bad("Use an https address on a public name"));
    }
    Ok(url.as_str().trim_end_matches('/').to_owned())
}

pub async fn save(chat: &Chat, account: Uuid, choice: NewChoice) -> Result<()> {
    let base = match PRESETS.iter().find(|(id, ..)| *id == choice.preset) {
        Some((_, _, base)) => (*base).to_owned(),
        None if choice.preset == "custom" => checked_base(choice.base_url.as_deref().unwrap_or_default())?,
        None => return Err(bad("Pick a gateway from the list, or custom")),
    };
    let key = choice.api_key.trim();
    let model = choice.model.trim();
    if key.is_empty() || key.len() > 4000 || key.chars().any(char::is_whitespace) {
        return Err(bad("Paste the gateway's API key alone"));
    }
    if model.is_empty() || model.len() > 200 {
        return Err(bad("Name the model to use there"));
    }
    if tara_db::google_data::used(&chat.db, &[account]).await? {
        return Err(Error(StatusCode::FORBIDDEN, GOOGLE_DATA.into()));
    }
    sqlx::query(
        "INSERT INTO core.model_gateway (account_id, preset, base_url, api_key, model) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (account_id) DO UPDATE SET preset = EXCLUDED.preset, base_url = EXCLUDED.base_url, api_key = EXCLUDED.api_key,
           model = EXCLUDED.model, updated_at = now()",
    )
    .bind(account)
    .bind(&choice.preset)
    .bind(&base)
    .bind(tara_auth::seal(key)?)
    .bind(model)
    .execute(&chat.db)
    .await?;
    forget(account);
    tracing::info!(%account, preset = choice.preset, "chat gateway changed");
    Ok(())
}

pub async fn reset(chat: &Chat, account: Uuid) -> Result<()> {
    sqlx::query("DELETE FROM core.model_gateway WHERE account_id = $1")
        .bind(account)
        .execute(&chat.db)
        .await?;
    forget(account);
    tracing::info!(%account, "chat gateway back to Tara");
    Ok(())
}
