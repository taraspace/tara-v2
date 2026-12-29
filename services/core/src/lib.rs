//! Tara core: the one API every client uses. The crates in `crates/` do the work; this plugs them together.
//! Handlers keep no per-user state in memory, so any copy can serve any request.

#![forbid(unsafe_code)]

pub mod account;
pub mod apps;
pub mod chat_tools;
pub mod code_env_routes;
pub mod crowd_routes;
pub mod deployment_routes;
mod drafts;
pub mod factory_routes;
mod guides;
pub mod image_routes;
mod image_tools;
mod kits;
mod makers;
pub mod mcp;
pub mod meet;
pub mod narrate;
pub mod observe;
pub mod public_audit;
pub mod public_reviews;
pub mod stream_routes;
mod team_tools;
pub mod tools;
pub mod video_app;
mod voice;

use std::{
    sync::Arc,
    time::{Duration, Instant},
};

use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, Path, Request, State},
    http::{HeaderMap, HeaderValue, StatusCode, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use serde_json::{Value, json};
use tokio::sync::Semaphore;
use tower_http::{
    request_id::{MakeRequestUuid, PropagateRequestIdLayer, SetRequestIdLayer},
    trace::TraceLayer,
};

use observe::{Observer, Outcome};
use tools::{CallError, Registry};

const MAX_BODY_BYTES: usize = 256 * 1024;

pub struct App {
    pub registry: Registry,
    /// Development key. Real accounts and per-user keys replace it (docs/plan.md, step 2).
    pub api_key: String,
    pub observer: Observer,
    /// Calls this copy runs at once. Past it, callers are told to retry instead of queueing without end.
    pub slots: Semaphore,
}

/// The tool routes on their own: no database, no accounts.
pub fn router(app: Arc<App>) -> Router {
    layered(tool_routes(app))
}

/// Everything the public port serves: tools, accounts, wallet and the model gateway. HQ is not here.
#[allow(clippy::too_many_arguments)]
pub fn full_router(
    app: Arc<App>,
    account: account::Account,
    gateway: Arc<tara_gateway::Gateway>,
    chat: tara_chat::Chat,
    sandboxes: tara_sandboxes::Sandboxes,
    services: apps::Services,
    storage: tara_spaces::Storage,
    web_origin: String,
) -> Router {
    let artifacts = tara_artifacts::router(account.db.clone(), account.auth.clone());
    let promotions = tara_promotions::router(tara_promotions::Promotions {
        db: account.db.clone(),
        auth: account.auth.clone(),
    });
    let polar = tara_polar::router(tara_polar::Polar::new(account.db.clone(), account.auth.clone(), web_origin.clone()));
    let buddy = tara_buddy::router(tara_buddy::Buddy {
        db: account.db.clone(),
        auth: account.auth.clone(),
        messages: services.messages.clone(),
        live: services.live.clone(),
        open: tara_buddy::Open::from_env(),
    });
    let teams = tara_teams::Teams {
        db: account.db.clone(),
        auth: account.auth.clone(),
        realtime: services.live.clone(),
        notes: services.notes.clone(),
        people: services.people.clone(),
        open: tara_teams::Open::from_env(),
    };
    let teams = tara_fellows::team_router(teams.clone(), services.fellows.clone()).merge(tara_teams::router(teams));
    let actions = apps::router(app.clone(), account.auth.clone(), services.clone());
    let factory_routes = factory_routes::router(services.factory.clone());
    let agents = mcp::router(app.clone(), account.auth.clone(), services.clone(), web_origin);
    let meet = meet::router(account.auth.clone(), services.gather.clone());
    let public_reviews = public_reviews::router(services.reviews.clone());
    let public_audit = public_audit::router(services.audit.clone()).merge(tara_audit::router(services.audit.clone(), account.auth.clone()));
    let argus = tara_argus::router(services.argus.clone());
    let interpreter = tara_interpreter::router(services.interpreter.clone());
    let unslop = tara_unslop::router(services.unslop.clone());
    let ads = tara_ads::router(services.ads.clone());
    let code_env = code_env_routes::router(account.auth.clone(), services.code.clone());
    let deployment_env = deployment_routes::router(account.auth.clone(), services.deployments.clone());
    let live = stream_routes::router(account.auth.clone(), services.streams.clone());
    let crowd = crowd_routes::router(account.auth.clone(), gateway.clone(), services.streams.clone());
    let attachments = tara_attachments::router(tara_attachments::Attachments::new(account.db.clone(), account.auth.clone(), storage.clone()));
    let orbit = tara_orbit::Orbit::new(
        account.db.clone(),
        account.auth.clone(),
        storage,
        services.calendar.clone(),
        services.reviews.clone(),
        services.gather.clone(),
        services.leaderboard.clone(),
        services.messages.clone(),
        services.code.clone(),
    );
    layered(
        tool_routes(app)
            .merge(actions)
            .merge(teams)
            .merge(buddy)
            .merge(factory_routes)
            .merge(meet)
            .merge(public_reviews)
            .merge(public_audit)
            .merge(argus)
            .merge(interpreter)
            .merge(unslop)
            .merge(ads)
            .merge(live)
            .merge(crowd)
            .merge(image_routes::router(
                account.auth.clone(),
                gateway.clone(),
                services.spaces.clone(),
                account.db.clone(),
            ))
            .merge(agents)
            .merge(code_env)
            .merge(deployment_env)
            .merge(services.platform.router())
            .merge(tara_connectors::router(services.connectors.clone()))
            .merge(tara_secrets::router(services.secrets.clone()))
            .merge(tara_markets::router(services.markets.clone(), account.auth.clone()))
            .merge(artifacts)
            .merge(promotions)
            .merge(polar)
            .merge(tara_sandboxes::router(sandboxes))
            .merge(tara_spaces::router(services.spaces))
            .merge(attachments)
            .merge(tara_mcp::router(tara_mcp::Mcp::new(account.db.clone(), account.auth.clone(), |name| {
                std::env::var(name).ok()
            })))
            .merge(tara_realtime::router(account.auth.clone(), services.live))
            .merge(tara_orbit::router(orbit))
            .merge(account::router(account))
            .merge(tara_gateway::router(gateway))
            .merge(tara_chat::router(chat)),
    )
}

fn tool_routes(app: Arc<App>) -> Router {
    let v1 = Router::new()
        .route("/v1/tools", get(list_tools))
        .route("/v1/tools/{name}/call", post(call_tool))
        .route_layer(middleware::from_fn_with_state(app.clone(), require_key));
    Router::new()
        .route("/health", get(|| async { Json(json!({ "ok": true })) }))
        .merge(v1)
        .layer(DefaultBodyLimit::max(MAX_BODY_BYTES))
        .with_state(app)
}

/// Applied to every route: no caching, a request id and a trace line.
fn layered(router: Router) -> Router {
    router
        .layer(middleware::from_fn(no_store))
        .layer(PropagateRequestIdLayer::x_request_id())
        .layer(TraceLayer::new_for_http().make_span_with(|request: &Request| {
            tracing::info_span!("request", method = %request.method(), path = %request.uri().path(), request_id = %request_id(request.headers()))
        }))
        .layer(SetRequestIdLayer::x_request_id(MakeRequestUuid))
}

fn error(status: StatusCode, message: &str) -> Response {
    (status, Json(json!({ "error": message }))).into_response()
}

fn same(a: &str, b: &str) -> bool {
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0, |diff, (x, y)| diff | (x ^ y)) == 0
}

fn request_id(headers: &HeaderMap) -> &str {
    headers
        .get("x-request-id")
        .and_then(|value| value.to_str().ok())
        .filter(|value| value.len() <= 128)
        .unwrap_or("-")
}

fn bearer(headers: &HeaderMap) -> Option<&str> {
    headers
        .get(header::AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.strip_prefix("Bearer "))
}

async fn require_key(State(app): State<Arc<App>>, request: Request, next: Next) -> Response {
    match bearer(request.headers()) {
        Some(key) if same(key, &app.api_key) => next.run(request).await,
        _ => {
            app.observer.unauthorized();
            error(StatusCode::UNAUTHORIZED, "a valid API key is required")
        }
    }
}

async fn no_store(request: Request, next: Next) -> Response {
    let mut response = next.run(request).await;
    response.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
        .headers_mut()
        .insert(header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
    response
}

async fn list_tools(State(app): State<Arc<App>>) -> Response {
    Json(json!({ "tools": app.registry.list() })).into_response()
}

async fn call_tool(State(app): State<Arc<App>>, Path(name): Path<String>, headers: HeaderMap, Json(arguments): Json<Value>) -> Response {
    if !arguments.is_object() {
        return error(StatusCode::BAD_REQUEST, "arguments must be a JSON object");
    }
    let id = request_id(&headers);
    let Ok(_slot) = app.slots.try_acquire() else {
        app.observer.call(id, &name, Outcome::Busy, Duration::ZERO);
        return error(StatusCode::TOO_MANY_REQUESTS, "busy, try again shortly");
    };
    let started = Instant::now();
    let result = app.registry.call(&name, arguments, None).await;
    let outcome = match &result {
        Ok(_) => Outcome::Ok,
        Err(CallError::Unknown) => Outcome::Unknown,
        Err(CallError::Failed(_)) => Outcome::Failed,
    };
    app.observer.call(id, &name, outcome, started.elapsed());
    match result {
        Ok(result) => Json(json!({ "result": result })).into_response(),
        Err(CallError::Unknown) => error(StatusCode::NOT_FOUND, "no such tool"),
        Err(CallError::Failed(message)) => error(StatusCode::BAD_GATEWAY, message),
    }
}
