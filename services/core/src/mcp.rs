//! Tara MCP: the apps' actions for other agents (Model Context Protocol over HTTP, tools only, no sessions).
//! Sign-in is Better Auth's OAuth: a call carries an access token issued for this address and nothing else.
//! Both protocol eras are answered: `initialize` (2025-11-25 and before) and `server/discover` (2026-07-28).
use std::sync::Arc;

use axum::{
    Json, Router,
    body::Bytes,
    extract::{DefaultBodyLimit, State},
    http::{HeaderMap, StatusCode, header},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use serde_json::{Value, json};
use tara_auth::Auth;
use uuid::Uuid;

use crate::{
    App, MAX_BODY_BYTES,
    apps::{Action, Apps, Kind, Services},
};

const SCOPE: &str = "tara";
/// The newest first. `initialize` answers with the first one when it does not know the caller's.
const SESSION_VERSIONS: [&str; 3] = ["2025-11-25", "2025-06-18", "2025-03-26"];
const STATELESS_VERSION: &str = "2026-07-28";
/// Servers cost money to rent, and the platform apps act with the person's own sign-in: neither is offered yet.
const OFFERED: [&str; 9] = [
    "spaces",
    "people",
    "messages",
    "calendar",
    "reviews",
    "gather",
    "leaderboard",
    "notes",
    "inswarmgen",
];
/// The argument an agent adds to an action that needs the person's yes.
const CONFIRMED: &str = "confirmed";

#[derive(Clone)]
struct Mcp {
    apps: Apps,
    origin: String,
}

pub fn router(app: Arc<App>, auth: Auth, services: Services, web_origin: String) -> Router {
    let state = Mcp {
        apps: Apps { app, auth, services },
        origin: web_origin.trim_end_matches('/').to_string(),
    };
    Router::new()
        // No GET stream and no DELETE: nothing is kept between requests.
        .route("/mcp", post(handle))
        .route("/.well-known/oauth-protected-resource", get(metadata))
        .route("/.well-known/oauth-protected-resource/mcp", get(metadata))
        .layer(DefaultBodyLimit::max(MAX_BODY_BYTES))
        .with_state(state)
}

async fn metadata(State(mcp): State<Mcp>) -> Json<Value> {
    Json(json!({
        "resource": format!("{}/mcp", mcp.origin),
        "authorization_servers": [format!("{}/api/auth", mcp.origin)],
        "scopes_supported": [SCOPE],
        "bearer_methods_supported": ["header"],
        "resource_name": "Tara",
    }))
}

fn failure(status: StatusCode, id: &Value, code: i64, message: &str) -> Response {
    (status, Json(json!({"jsonrpc": "2.0", "id": id, "error": {"code": code, "message": message}}))).into_response()
}

/// Tells the caller where to learn how to sign in.
fn sign_in(mcp: &Mcp, sent_token: bool) -> Response {
    let error = if sent_token { "error=\"invalid_token\", " } else { "" };
    let challenge = format!(
        "Bearer {error}resource_metadata=\"{}/.well-known/oauth-protected-resource/mcp\", scope=\"{SCOPE}\"",
        mcp.origin
    );
    let mut response = failure(StatusCode::UNAUTHORIZED, &Value::Null, -32000, "Sign in to Tara");
    if let Ok(value) = challenge.parse() {
        response.headers_mut().insert(header::WWW_AUTHENTICATE, value);
    }
    response
}

async fn handle(State(mcp): State<Mcp>, headers: HeaderMap, body: Bytes) -> Response {
    // A page on another site must not reach this through a visitor's browser.
    if let Some(origin) = headers.get(header::ORIGIN)
        && origin.to_str().ok() != Some(mcp.origin.as_str())
    {
        return failure(StatusCode::FORBIDDEN, &Value::Null, -32000, "This origin is not allowed");
    }
    let issuer = format!("{}/api/auth", mcp.origin);
    let audience = format!("{}/mcp", mcp.origin);
    let user = match mcp.apps.auth.delegated(&headers, &issuer, &audience, SCOPE).await {
        Ok(user) => user,
        Err(error) if error.0 == StatusCode::UNAUTHORIZED => return sign_in(&mcp, headers.contains_key(header::AUTHORIZATION)),
        Err(error) => return error.into_response(),
    };
    let Ok(request) = serde_json::from_slice::<Value>(&body) else {
        return failure(StatusCode::BAD_REQUEST, &Value::Null, -32700, "Not JSON");
    };
    let Some(method) = request["method"].as_str() else {
        return failure(StatusCode::BAD_REQUEST, &Value::Null, -32600, "Not a request");
    };
    let id = request["id"].clone();
    if id.is_null() {
        return StatusCode::ACCEPTED.into_response();
    }
    let params = &request["params"];
    // The stateless revision says on every request which version it speaks, in the body and in a header.
    let version = params["_meta"]["io.modelcontextprotocol/protocolVersion"].as_str();
    if let Some(version) = version {
        if version != STATELESS_VERSION {
            let error = json!({"code": -32022, "message": "Unsupported protocol version", "data": {"supported": [STATELESS_VERSION]}});
            return (StatusCode::BAD_REQUEST, Json(json!({"jsonrpc": "2.0", "id": id, "error": error}))).into_response();
        }
        let sent = |name: &str| headers.get(name).and_then(|value| value.to_str().ok());
        let named = method != "tools/call" || sent("mcp-name") == params["name"].as_str();
        if sent("mcp-protocol-version") != Some(version) || sent("mcp-method") != Some(method) || !named {
            return failure(StatusCode::BAD_REQUEST, &id, -32020, "The headers do not match the request");
        }
    }
    let server = json!({"name": "tara", "title": "Tara", "version": env!("CARGO_PKG_VERSION")});
    let instructions =
        "The signed-in person's Tara apps. Where a tool asks for `confirmed`, show the person what will happen and set it only after they say yes.";
    let mut result = match method {
        "initialize" => {
            let asked = params["protocolVersion"].as_str().unwrap_or_default();
            let agreed = SESSION_VERSIONS.into_iter().find(|known| *known == asked).unwrap_or(SESSION_VERSIONS[0]);
            json!({"protocolVersion": agreed, "capabilities": {"tools": {}}, "serverInfo": server, "instructions": instructions})
        }
        "ping" => json!({}),
        "server/discover" => json!({
            "supportedVersions": [STATELESS_VERSION],
            "capabilities": {"tools": {}},
            "instructions": instructions,
            "ttlMs": 300_000,
            "cacheScope": "private",
        }),
        "tools/list" => json!({"tools": list(&mcp.apps), "ttlMs": 300_000, "cacheScope": "private"}),
        "tools/call" => match call(&mcp.apps, user, params).await {
            Ok(result) => result,
            Err(message) => return failure(StatusCode::OK, &id, -32602, &message),
        },
        _ => {
            let status = if version.is_some() { StatusCode::NOT_FOUND } else { StatusCode::OK };
            return failure(status, &id, -32601, "No such method");
        }
    };
    if version.is_some() {
        result["resultType"] = json!("complete");
        result["_meta"] = json!({"io.modelcontextprotocol/serverInfo": server});
    }
    Json(json!({"jsonrpc": "2.0", "id": id, "result": result})).into_response()
}

fn offered(apps: &Apps) -> impl Iterator<Item = (Kind, Action)> {
    OFFERED
        .into_iter()
        .filter_map(|app| apps.actions(app).ok())
        .flat_map(|(kind, actions)| actions.into_iter().map(move |action| (kind, action)))
}

fn list(apps: &Apps) -> Vec<Value> {
    offered(apps)
        .map(|(_, action)| {
            let mut schema = action.input_schema;
            let mut description = action.description;
            if action.ask_first {
                schema["properties"][CONFIRMED] = json!({"type": "boolean", "description": "True only after the person has said yes to exactly this."});
                match schema["required"].as_array_mut() {
                    Some(required) => required.push(json!(CONFIRMED)),
                    None => schema["required"] = json!([CONFIRMED]),
                }
                description.push_str(" Needs the person's yes first.");
            }
            json!({"name": action.tool, "description": description, "inputSchema": schema})
        })
        .collect()
}

/// A tool that fails is still an answer (`isError`); only a call that names no tool is a protocol error.
async fn call(apps: &Apps, user: Uuid, params: &Value) -> Result<Value, String> {
    let name = params["name"].as_str().ok_or("Name a tool")?;
    let (kind, action) = offered(apps).find(|(_, action)| action.tool == name).ok_or("There is no such tool")?;
    let mut arguments = match &params["arguments"] {
        Value::Null => json!({}),
        Value::Object(map) => Value::Object(map.clone()),
        _ => return Err("Arguments must be a JSON object".into()),
    };
    let text = |text: String, failed: bool| json!({"content": [{"type": "text", "text": text}], "isError": failed});
    if action.ask_first {
        let confirmed = arguments.as_object_mut().and_then(|map| map.remove(CONFIRMED));
        if confirmed != Some(Value::Bool(true)) {
            return Ok(text("Ask the person first, then call again with confirmed set to true.".into(), true));
        }
    }
    let Ok(_slot) = apps.app.slots.try_acquire() else {
        return Ok(text("Tara is busy, try again shortly.".into(), true));
    };
    let once = format!("mcp:{}", Uuid::new_v4());
    if matches!(kind, Kind::Servers | Kind::Deployments | Kind::Platform | Kind::Distributor) {
        return Err("There is no such tool".into());
    }
    let result = apps.perform(kind, &HeaderMap::new(), user, action.tool, arguments, &once).await;
    Ok(match result {
        Ok(value) => text(value.to_string(), false),
        Err(error) => text(error.1, true),
    })
}
