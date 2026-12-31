//! The model gateway: one OpenAI-compatible endpoint in front of every provider, billed through the wallet.
#![forbid(unsafe_code)]

mod bedrock;
mod bulk;
mod call;
mod chat;
mod config;
pub mod embed;
mod gemini;
mod health;
mod image;
mod indic;
mod meta;
mod nexus;
mod nvidia;
mod opencode;
mod record;
mod request;
mod route;
mod search;
mod segment;
mod speech;
mod table;

use std::{
    collections::HashMap,
    sync::{Arc, Mutex, RwLock},
};

use axum::{
    Json, Router,
    body::Body,
    extract::{DefaultBodyLimit, Query, State},
    http::HeaderMap,
    response::Response,
    routing::{get, post},
};
use serde_json::{Value, json};
use sqlx::PgPool;
use tara_auth::Auth;
use tara_db::{Error, Result, StatusCode, bad};
use uuid::Uuid;

pub use bulk::{BULK_MODEL, BULK_TEXT_TOKENS, BULK_WAVE, BulkAnswer, BulkMeter, bulk};
pub use chat::REQUEST_ID;
pub use config::{Api, KINDS, Provider, RoutingConfig, build_providers, parse_routing};
pub use image::images as generate_image;
pub use search::search;

pub use indic::{MAX_DOCUMENT_PAGES, read_document, translate};
pub use segment::transcribe as hear;

/// A billed chat request from inside the core: the same holds, charges and logs as `/v1/chat/completions`. The
/// caller limits how many it runs for one account.
pub async fn chat(gateway: Arc<Gateway>, user: tara_auth::User, body: Value) -> Result<Response> {
    chat::complete(gateway, user, body, false).await
}

/// Text to speech from inside the core: the same holds, charges and refusals as `/v1/audio/speech`. The answer is the sound.
pub async fn speech(gateway: Arc<Gateway>, user: tara_auth::User, body: Value) -> Result<Response> {
    speech::speech(gateway, user, body).await
}

/// The chat model a person starts on until they choose another.
const DEFAULT_CHAT_MODEL: &str = "nexus-auto";

/// What a whole (not streamed) answer of `chat` was charged, from its `usage`: the sum the bill used. For work sold at one
/// price with the model inside it.
pub fn chat_cost(gateway: &Gateway, model: &str, answer: &Value) -> Option<i64> {
    let (input, output) = gateway.table().price(model)?.rates()?;
    let count = |name: &str| answer["usage"][name].as_i64();
    request::token_cost(count("prompt_tokens")?, count("completion_tokens")?, input, output)
}

/// Images arrive as base64 inside the JSON.
const MAX_IMAGE_BODY_BYTES: usize = 24 * 1024 * 1024;
/// Long histories and a few images fit well under this.
const MAX_BODY_BYTES: usize = 4 * 1024 * 1024;
/// A chat request carries its pictures inside it.
const MAX_CHAT_BODY_BYTES: usize = 16 * 1024 * 1024;
/// Chat requests one account may have running at once. Spend is bounded by the balance; this keeps one account
/// from using up the shared provider rate limits.
const MAX_INFLIGHT_PER_ACCOUNT: usize = 8;

pub struct Gateway {
    db: PgPool,
    auth: Auth,
    client: reqwest::Client,
    /// What `config/routes.json` says. It serves only until `sync_routes` has loaded the database.
    file: Arc<table::Table>,
    disabled_providers: Vec<String>,
    table: RwLock<Arc<table::Table>>,
    providers: HashMap<String, Provider>,
    health: health::Health,
    inflight: Arc<Mutex<HashMap<Uuid, usize>>>,
    /// When each provider address was last opened ahead of a call (`warm`).
    warmed: Mutex<HashMap<String, std::time::Instant>>,
}

/// Whether this route's maker trains on what it is sent.
fn trains(route: &config::Route) -> bool {
    route.provider == opencode::PROVIDER && opencode::trains(&route.upstream_model)
}

/// A connection opened this recently is taken to be still open and is not opened again.
const WARM_FOR: std::time::Duration = std::time::Duration::from_secs(20);

/// One running request of an account; dropping it frees the place.
struct Slot {
    inflight: Arc<Mutex<HashMap<Uuid, usize>>>,
    account: Uuid,
}

impl Drop for Slot {
    fn drop(&mut self) {
        let mut inflight = self.inflight.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        if let Some(count) = inflight.get_mut(&self.account) {
            *count -= 1;
            if *count == 0 {
                inflight.remove(&self.account);
            }
        }
    }
}

impl Gateway {
    pub fn new(db: PgPool, auth: Auth, client: reqwest::Client, config: RoutingConfig, providers: HashMap<String, Provider>) -> Self {
        let file = Arc::new(table::Table {
            routes: config.routes,
            prices: config.prices,
        });
        Self {
            db,
            auth,
            client,
            table: RwLock::new(file.clone()),
            file,
            disabled_providers: config.disabled_providers,
            providers,
            health: Default::default(),
            inflight: Default::default(),
            warmed: Default::default(),
        }
    }

    /// Opens a connection to the provider `model` would go to first, so the call that follows finds it open
    /// instead of paying for TCP and TLS before its first byte. Returns at once; carries no key and spends nothing.
    pub fn warm(&self, model: &str) {
        let table = self.table();
        let Some(base) = table
            .routes_for(model, "chat")
            .into_iter()
            .find_map(|route| self.provider_for(route))
            .map(|provider| provider.base.clone())
        else {
            return;
        };
        {
            let mut warmed = self.warmed.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
            let now = std::time::Instant::now();
            if warmed.get(&base).is_some_and(|at| now.duration_since(*at) < WARM_FOR) {
                return;
            }
            warmed.insert(base.clone(), now);
        }
        let client = self.client.clone();
        tokio::spawn(async move {
            // Any answer will do: the provider refuses an unsigned HEAD, and the connection stays in the pool.
            let _ = client.head(base).timeout(std::time::Duration::from_secs(5)).send().await;
        });
    }

    /// Adds what the file has to the database, then serves from the database. Run when the core starts.
    pub async fn sync_routes(&self) -> std::result::Result<(), sqlx::Error> {
        table::seed(&self.db, &self.file).await?;
        self.reload_routes().await
    }

    /// Takes up changes made to the routes and prices since the last load.
    pub async fn reload_routes(&self) -> std::result::Result<(), sqlx::Error> {
        let loaded = Arc::new(table::load(&self.db, &self.disabled_providers).await?);
        *self.table.write().unwrap_or_else(|poisoned| poisoned.into_inner()) = loaded;
        Ok(())
    }

    fn table(&self) -> Arc<table::Table> {
        self.table.read().unwrap_or_else(|poisoned| poisoned.into_inner()).clone()
    }

    /// The route's provider, when it has a key and can do that kind of work.
    fn provider_for(&self, route: &config::Route) -> Option<&Provider> {
        self.providers
            .get(&route.provider)
            .filter(|provider| !provider.key.is_empty() && provider.api.serves(&route.kind))
    }

    fn slot(&self, account: Uuid) -> Result<Slot> {
        let mut inflight = self.inflight.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        let count = inflight.entry(account).or_insert(0);
        if *count >= MAX_INFLIGHT_PER_ACCOUNT {
            return Err(Error(
                StatusCode::TOO_MANY_REQUESTS,
                "Too many requests in progress; wait for one to finish".into(),
            ));
        }
        *count += 1;
        Ok(Slot {
            inflight: self.inflight.clone(),
            account,
        })
    }

    /// Everything that can be used right now: priced, and with a provider that has a key.
    /// The `search` provider to name: Tara search, or Exa where that is the one set up. `None` when neither is.
    /// This is decided by what is set up, never by a failure.
    /// The search providers chat uses, when set up: Exa only. Tara's own search (SearXNG) is off for now, so it is
    /// not offered or tried; `/v1/search?provider=tara` still works where someone runs one. Add `"tara"` back to turn it on.
    pub fn search_providers(&self) -> Vec<&'static str> {
        let table = self.table();
        ["exa"]
            .into_iter()
            .filter(|name| {
                table
                    .routes_for(&format!("{name}-search"), "search")
                    .iter()
                    .any(|r| self.provider_for(r).is_some())
            })
            .collect()
    }

    pub fn search_provider(&self) -> Option<&'static str> {
        self.search_providers().first().copied()
    }

    pub fn catalog(&self) -> Vec<Value> {
        let table = self.table();
        let mut seen = Vec::<&str>::new();
        let mut models = Vec::new();
        for route in &table.routes {
            let alias = route.alias.as_str();
            if !route.enabled || seen.contains(&alias) {
                continue;
            }
            let Some(provider) = self.provider_for(route) else { continue };
            let Some(price) = table.price(alias) else { continue };
            let Some(pricing) = pricing(&route.kind, price) else { continue };
            seen.push(alias);
            let maker = match provider.api {
                Api::Aws => "Amazon",
                Api::Exa => "Exa",
                Api::Meta => "Meta",
                Api::Searxng => "Tara",
                _ if route.provider == nexus::PROVIDER => nexus::MAKER,
                _ if route.provider == opencode::PROVIDER => opencode::maker(&route.upstream_model),
                // These name a model without saying whose it is.
                _ if matches!(route.provider.as_str(), "gemini" | "google") => "Google",
                _ if route.provider == "sarvam" => "Sarvam AI",
                _ => config::maker(&route.upstream_model),
            };
            let mut model = json!({"id": alias, "object": "model", "created": 0, "owned_by": maker,
                "kind": route.kind, "pricing": pricing});
            if trains(route) {
                model["trains"] = json!(true);
            }
            if route.kind == "speech" {
                model["voices"] = json!(speech::voices(&route.upstream_model));
            }
            models.push(model);
        }
        for model in &mut models {
            if model["kind"] == "chat" {
                let id = model["id"].as_str().unwrap_or_default().to_owned();
                model["efforts"] = json!(self.efforts(&id));
            }
        }
        default_first(&mut models);
        models
    }

    /// The thinking levels a chat may ask of this model: only those every route it may go to honours, so a
    /// fallback never drops the choice quietly. Empty when the model has no control.
    pub fn efforts(&self, model: &str) -> Vec<&'static str> {
        let table = self.table();
        let routes: Vec<&'static [&'static str]> = table
            .routes_for(model, "chat")
            .into_iter()
            .filter_map(|route| {
                let provider = self.provider_for(route)?;
                Some(if provider.api == Api::Bedrock {
                    bedrock::efforts(&route.upstream_model)
                } else if route.provider == nvidia::PROVIDER {
                    nvidia::efforts(&route.upstream_model)
                } else if route.provider == nexus::PROVIDER {
                    nexus::efforts(&route.upstream_model)
                } else if route.provider == opencode::PROVIDER {
                    opencode::efforts(&route.upstream_model)
                } else if route.provider == meta::PROVIDER {
                    meta::efforts(&route.upstream_model)
                } else {
                    &[]
                })
            })
            .collect();
        shared_levels(&routes)
    }

    /// The thinking level a chat asks of this model when the person chose none; `None` leaves it to the model.
    pub fn usual_effort(&self, model: &str) -> Option<&'static str> {
        let table = self.table();
        let level = table
            .routes_for(model, "chat")
            .into_iter()
            .filter(|route| route.provider == meta::PROVIDER)
            .find_map(|route| meta::usual_effort(&route.upstream_model))?;
        // Only where every route the model may go to takes it.
        self.efforts(model).contains(&level).then_some(level)
    }

    /// The models a chat can name.
    pub fn models(&self) -> Vec<Value> {
        self.catalog().into_iter().filter(|model| model["kind"] == "chat").collect()
    }
}

/// Every app starts a new chat on the first chat model of the list, so the default leads it; the rest stay by name.
fn default_first(models: &mut [Value]) {
    models.sort_by_key(|model| model["id"] != DEFAULT_CHAT_MODEL);
}

/// How a model of this kind is priced, or `None` when its price does not fit: it is then not offered.
fn pricing(kind: &str, price: &config::Price) -> Option<Value> {
    match kind {
        // Not a model anyone picks or calls: only Tara's bulk tools use it.
        "bulk" => None,
        "chat" | "embedding" | "speech" | "translate" => {
            price.rates()?;
            let unit = if matches!(kind, "speech" | "translate") { "characters" } else { "tokens" };
            Some(json!({"per": "million", "unit": unit,
                "input_usd": price.input_usd_per_million, "output_usd": price.output_usd_per_million}))
        }
        _ => {
            let units = price.request_units?;
            let unit = match kind {
                "image" => "image",
                "segment" => "picture and one thing to find",
                "transcribe" => "recording",
                "document" => "page",
                "rerank" => "search of up to 100 documents",
                _ => "search",
            };
            Some(json!({"per": "request", "unit": unit, "usd": format!("{}.{:03}", units / 1000, units % 1000)}))
        }
    }
}

async fn list_models(State(gateway): State<Arc<Gateway>>, headers: HeaderMap) -> Result<Json<Value>> {
    gateway.auth.gateway_scoped(&headers, Some(tara_auth::SCOPE_MODELS_LIST)).await?;
    Ok(Json(json!({"object": "list", "data": gateway.catalog()})))
}

async fn chat_completions(State(gateway): State<Arc<Gateway>>, headers: HeaderMap, body: Body) -> Result<Response> {
    let (user, body) = admit(&gateway, &headers, body, MAX_CHAT_BODY_BYTES, tara_auth::SCOPE_CHAT_CREATE).await?;
    // Taraspace's chat limits its own replies (CHAT_PER_ACCOUNT); the per-account limit is for keys and apps.
    let limit = user.via != tara_auth::Via::Service;
    chat::complete(gateway, user, body, limit).await
}

/// A JSON body, read only once the caller is known, so a stranger cannot make the core hold a large one.
async fn admit(gateway: &Gateway, headers: &HeaderMap, body: Body, limit: usize, scope: &'static str) -> Result<(tara_auth::User, Value)> {
    let user = gateway.auth.gateway_scoped(headers, Some(scope)).await?;
    let bytes = axum::body::to_bytes(body, limit)
        .await
        .map_err(|_| Error(StatusCode::PAYLOAD_TOO_LARGE, "The body is too large".into()))?;
    let body = serde_json::from_slice(&bytes).map_err(|_| bad("The body must be JSON"))?;
    Ok((user, body))
}

async fn embeddings(State(gateway): State<Arc<Gateway>>, headers: HeaderMap, body: Body) -> Result<Response> {
    let (user, body) = admit(&gateway, &headers, body, MAX_BODY_BYTES, tara_auth::SCOPE_EMBEDDINGS_CREATE).await?;
    embed::embeddings(gateway, user, body).await
}

async fn rerank(State(gateway): State<Arc<Gateway>>, headers: HeaderMap, body: Body) -> Result<Response> {
    let (user, body) = admit(&gateway, &headers, body, MAX_BODY_BYTES, tara_auth::SCOPE_RERANK_CREATE).await?;
    embed::rerank(gateway, user, body).await
}

async fn images(State(gateway): State<Arc<Gateway>>, headers: HeaderMap, body: Body) -> Result<Response> {
    let (user, body) = admit(&gateway, &headers, body, MAX_IMAGE_BODY_BYTES, tara_auth::SCOPE_IMAGES_CREATE).await?;
    image::images(gateway, user, body).await
}

async fn speak(State(gateway): State<Arc<Gateway>>, headers: HeaderMap, body: Body) -> Result<Response> {
    let (user, body) = admit(&gateway, &headers, body, MAX_BODY_BYTES, tara_auth::SCOPE_SPEECH_CREATE).await?;
    speech::speech(gateway, user, body).await
}

async fn segment(State(gateway): State<Arc<Gateway>>, headers: HeaderMap, body: Body) -> Result<Response> {
    let (user, body) = admit(&gateway, &headers, body, MAX_IMAGE_BODY_BYTES, tara_auth::SCOPE_IMAGES_CREATE).await?;
    segment::segment(gateway, user, body).await
}

async fn transcribe(State(gateway): State<Arc<Gateway>>, headers: HeaderMap, body: Body) -> Result<Response> {
    let (user, body) = admit(&gateway, &headers, body, MAX_IMAGE_BODY_BYTES, tara_auth::SCOPE_SPEECH_CREATE).await?;
    segment::transcribe(gateway, user, body).await
}

async fn web_search(State(gateway): State<Arc<Gateway>>, headers: HeaderMap, Query(query): Query<HashMap<String, String>>) -> Result<Json<Value>> {
    let user = gateway.auth.gateway_scoped(&headers, Some(tara_auth::SCOPE_SEARCH_QUERY)).await?;
    search::search(gateway, user, query).await.map(Json)
}

/// Every route here takes a session, a Gateway key or a Taraspace key, and every one that does work is billed to that account.
/// Mounted twice: at `/v1/*` for OpenAI-compatible clients, and at `/gateway/v1/*` as the distinct
/// Gateway base shown in Settings. Both enforce the same `gateway_caller()` check.
pub fn router(gateway: Arc<Gateway>) -> Router {
    let openai = Router::new()
        .route("/v1/models", get(list_models))
        .route("/v1/chat/completions", post(chat_completions))
        .route("/v1/embeddings", post(embeddings))
        .route("/v1/rerank", post(rerank))
        .route("/v1/images", post(images))
        .route("/v1/audio/speech", post(speak))
        .route("/v1/images/segment", post(segment))
        .route("/v1/audio/transcriptions", post(transcribe))
        .route("/v1/search", get(web_search));
    let distinct = Router::new()
        .route("/gateway/v1/models", get(list_models))
        .route("/gateway/v1/chat/completions", post(chat_completions))
        .route("/gateway/v1/embeddings", post(embeddings))
        .route("/gateway/v1/rerank", post(rerank))
        .route("/gateway/v1/images", post(images))
        .route("/gateway/v1/audio/speech", post(speak))
        .route("/gateway/v1/images/segment", post(segment))
        .route("/gateway/v1/audio/transcriptions", post(transcribe))
        .route("/gateway/v1/search", get(web_search));
    openai.merge(distinct).layer(DefaultBodyLimit::max(MAX_BODY_BYTES)).with_state(gateway)
}

/// The thinking levels every one of a model's routes takes, in the first route's order.
fn shared_levels(routes: &[&'static [&'static str]]) -> Vec<&'static str> {
    let Some(first) = routes.first() else { return Vec::new() };
    first
        .iter()
        .copied()
        .filter(|level| routes.iter().all(|levels| levels.contains(level)))
        .collect()
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};

    use super::{DEFAULT_CHAT_MODEL, default_first, shared_levels};

    #[test]
    fn the_default_chat_model_leads_the_list_and_the_rest_keep_their_order() {
        let mut models = vec![
            json!({"id": "kimi-k3.1"}),
            json!({"id": "muse"}),
            json!({"id": DEFAULT_CHAT_MODEL}),
            json!({"id": "titan"}),
        ];
        default_first(&mut models);
        let ids: Vec<_> = models.iter().map(|model| model["id"].as_str().unwrap()).collect();
        assert_eq!(ids, [DEFAULT_CHAT_MODEL, "kimi-k3.1", "muse", "titan"]);
    }

    /// Retiring the default must come with choosing the next one, or new chats start on whichever name sorts first.
    #[test]
    fn the_default_chat_model_is_on_in_the_routes() {
        let file: Value = serde_json::from_str(include_str!("../../../config/routes.json")).unwrap();
        let on = |route: &Value| route["alias"] == DEFAULT_CHAT_MODEL && route["enabled"] == true;
        assert!(file["routes"].as_array().unwrap().iter().any(on), "{DEFAULT_CHAT_MODEL} is off or gone");
    }

    #[test]
    fn a_level_is_offered_only_when_every_route_takes_it() {
        assert!(shared_levels(&[]).is_empty());
        assert_eq!(shared_levels(&[&["none", "low", "high"]]), ["none", "low", "high"]);
        // A fallback without the control would drop the choice quietly, so nothing is offered.
        assert!(shared_levels(&[&["low", "high"], &[]]).is_empty());
        assert_eq!(shared_levels(&[&["none", "low", "high"], &["low", "medium", "high"]]), ["low", "high"]);
    }
}
