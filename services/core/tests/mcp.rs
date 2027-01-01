//! Tara MCP through its real routes: who may call, both protocol eras, and what a tool call does.
use std::{collections::HashMap, sync::Arc};

use axum::{
    Router,
    body::{Body, to_bytes},
    http::{HeaderMap, Request, StatusCode, header},
};
use serde_json::{Value, json};
use sqlx::PgPool;
use tara_auth::{Algorithm, Auth, DecodingKey, EncodingKey, Header, Jwt, encode};
use tara_cloud::{Config, Servers};
use tara_core::{App, apps, mcp, observe::Observer, tools::Registry};
use tara_gateway::{Gateway, parse_routing};
use tara_platform::Platform;
use tara_realtime::Realtime;
use tara_spaces::{Spaces, Storage};
use tokio::sync::Semaphore;
use tower::ServiceExt;
use uuid::Uuid;

const SECRET: &[u8] = b"test-only-secret-test-only-secret";
const ORIGIN: &str = "http://localhost:3000";

fn app_on(db: PgPool) -> Router {
    let client = reqwest::Client::new();
    let auth = Auth::new(
        db.clone(),
        client.clone(),
        Jwt::fixed("test", Algorithm::HS256, DecodingKey::from_secret(SECRET)),
    );
    let app = Arc::new(App {
        registry: Registry::new(Vec::new()).unwrap(),
        api_key: "development-key-123".into(),
        observer: Observer::default(),
        slots: Semaphore::new(4),
    });
    let routing = parse_routing(r#"{"routes":[]}"#).unwrap();
    let gateway = Arc::new(Gateway::new(db.clone(), auth.clone(), client.clone(), routing, HashMap::new()));
    let connectors = tara_connectors::Connectors::new(db.clone(), auth.clone(), |_| None);
    let secrets = tara_secrets::Secrets::new(db.clone(), auth.clone(), |_| None);
    // No keys, so no server can be bought here.
    let servers = Servers::new(db.clone(), client.clone(), Config::read(|_| None));
    let services = apps::Services {
        gateway: gateway.clone(),
        spaces: Spaces::new(db.clone(), auth.clone(), Storage::Off, b"file addresses"),
        deployments: tara_deployments::Deployments::new(db.clone(), servers.clone(), secrets.clone()),
        servers,
        people: tara_people::People::new(db.clone()),
        messages: tara_messages::Messages::new(db.clone()),
        calendar: tara_calendar::Calendar::new(db.clone()),
        reviews: tara_reviews::Reviews::new(db.clone()),
        gather: tara_gather::Gather::new(db.clone()),
        streams: tara_streams::Streams::new(db.clone(), tara_spaces::Storage::Off),
        leaderboard: tara_leaderboard::Leaderboard::new(db.clone()),
        notes: tara_notes::Notes::new(db.clone()),
        factory: tara_factory::Factory::new(db.clone(), "test", "http://127.0.0.1:1"),
        fellows: tara_fellows::Fellows::new(db.clone(), "test"),
        skills: tara_skills::Skills::new(db.clone()),
        // Off: no keys, so none of these reach an outside service here.
        code: tara_code::Code::new(
            db.clone(),
            tara_sandboxes::Sandboxes::new(db.clone(), auth.clone(), client.clone(), tara_sandboxes::Config::read(|_| None)),
            Storage::Off,
            connectors.clone(),
            secrets.clone(),
        ),
        connectors,
        secrets,
        markets: tara_markets::Markets::new(db.clone(), client.clone(), |_| None),
        tipitaka: tara_tipitaka::Tipitaka::new(|_| None),
        myanmar: tara_myanmar::Myanmar::new(|_| Some("http://127.0.0.1:1".into())),
        projects: tara_projects::Projects::without_looking(db.clone()),
        tarafold: tara_tarafold::Tarafold::new(db.clone(), None),
        design: tara_design::Design::new(db.clone(), None),
        lsi: tara_lsi::Lsi::new(None),
        argus: tara_argus::Argus::new(None, tara_spaces::Storage::Off, gateway.clone(), None),
        interpreter: tara_interpreter::Interpreter::new(db.clone(), gateway.clone(), None),
        unslop: tara_unslop::Unslop::new(
            db.clone(),
            gateway.clone(),
            tara_spaces::Storage::Off,
            Spaces::new(db.clone(), auth.clone(), Storage::Off, b"file addresses"),
            None,
            None,
        ),
        ads: tara_ads::Ads::new(db.clone()),
        audit: tara_audit::Audit::new(db.clone(), "test-salt"),
        nexteditor: tara_nexteditor::Nexteditor::new(None),
        astrology: tara_astrology::Astrology,
        brain: tara_brain::Brain::new(db.clone()),
        distributors: tara_distributors::Distributors::new(db.clone()),
        platform: Platform::new(db, client, auth.clone(), gateway),
        live: Realtime::off(),
    };
    mcp::router(app, auth, services, ORIGIN.into())
}

fn token(typ: &str, claims: Value) -> String {
    let header = Header {
        kid: Some("test".into()),
        typ: Some(typ.into()),
        ..Header::new(Algorithm::HS256)
    };
    encode(&header, &claims, &EncodingKey::from_secret(SECRET)).unwrap()
}

fn access(user: Uuid, client: &str, audience: &str, scope: &str) -> String {
    let claims = json!({"iss": format!("{ORIGIN}/api/auth"), "aud": audience, "sub": user, "azp": client, "scope": scope, "exp": 4_000_000_000_u64});
    token("at+jwt", claims)
}

async fn send(app: &Router, method: &str, path: &str, headers: &[(&str, &str)], body: Option<Value>) -> (StatusCode, HeaderMap, Value) {
    let mut request = Request::builder().method(method).uri(path).header(header::CONTENT_TYPE, "application/json");
    for (name, value) in headers {
        request = request.header(*name, *value);
    }
    let body = body.map(|body| body.to_string()).unwrap_or_default();
    let response = app.clone().oneshot(request.body(Body::from(body)).unwrap()).await.unwrap();
    let (status, headers) = (response.status(), response.headers().clone());
    let bytes = to_bytes(response.into_body(), 1 << 20).await.unwrap();
    (status, headers, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
}

#[tokio::test]
async fn a_caller_is_told_where_to_sign_in() {
    // No refusal here needs the database, so none is connected.
    let app = app_on(PgPool::connect_lazy("postgres://nobody@127.0.0.1:1/none").unwrap());
    let (status, _, body) = send(&app, "GET", "/.well-known/oauth-protected-resource/mcp", &[], None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["resource"], format!("{ORIGIN}/mcp"));
    assert_eq!(body["authorization_servers"][0], format!("{ORIGIN}/api/auth"));

    let ping = json!({"jsonrpc": "2.0", "id": 1, "method": "ping"});
    let (status, headers, _) = send(&app, "POST", "/mcp", &[], Some(ping.clone())).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let challenge = headers[header::WWW_AUTHENTICATE].to_str().unwrap();
    assert!(challenge.contains("/.well-known/oauth-protected-resource/mcp"));
    assert!(!challenge.contains("invalid_token"));

    let user = Uuid::new_v4();
    let audience = format!("{ORIGIN}/mcp");
    for refused in [
        "not-a-token".to_string(),
        "tara_made-up-key".to_string(),
        // The apps' own token, and an access token for somewhere else or without the scope.
        token(
            "JWT",
            json!({"iss": "tara", "aud": "tara-core", "sub": user, "sid": Uuid::new_v4(), "exp": 4_000_000_000_u64}),
        ),
        access(user, "agent", "http://elsewhere/mcp", "tara"),
        access(user, "agent", &audience, "openid"),
    ] {
        let bearer = format!("Bearer {refused}");
        let (status, headers, _) = send(&app, "POST", "/mcp", &[("authorization", &bearer)], Some(ping.clone())).await;
        assert_eq!(status, StatusCode::UNAUTHORIZED, "{refused}");
        assert!(headers[header::WWW_AUTHENTICATE].to_str().unwrap().contains("invalid_token"));
    }

    let (status, _, _) = send(&app, "POST", "/mcp", &[("origin", "https://evil.example")], Some(ping)).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(send(&app, "GET", "/mcp", &[], None).await.0, StatusCode::METHOD_NOT_ALLOWED);
}

#[tokio::test]
async fn an_allowed_agent_uses_the_apps_until_removed() {
    let Some(db) = tara_db::testing::pool().await else { return };
    let app = app_on(db.clone());
    let user = Uuid::new_v4();
    let client = Uuid::new_v4().to_string();
    sqlx::query("INSERT INTO public.\"user\" (id, name, email, email_verified) VALUES ($1, 'Test', $2, true)")
        .bind(user)
        .bind(format!("{user}@test.local"))
        .execute(&db)
        .await
        .unwrap();
    sqlx::query("INSERT INTO public.oauth_client (id, client_id, redirect_uris) VALUES ($1, $1, ARRAY['http://127.0.0.1/callback'])")
        .bind(&client)
        .execute(&db)
        .await
        .unwrap();
    let bearer = format!("Bearer {}", access(user, &client, &format!("{ORIGIN}/mcp"), "openid tara"));
    let call = async |headers: &[(&str, &str)], body: Value| {
        let mut all = vec![("authorization", bearer.as_str())];
        all.extend_from_slice(headers);
        send(&app, "POST", "/mcp", &all, Some(body)).await
    };
    let rpc = |method: &str, params: Value| json!({"jsonrpc": "2.0", "id": 1, "method": method, "params": params});

    // Signed in, but the person never allowed this app.
    assert_eq!(call(&[], rpc("ping", json!({}))).await.0, StatusCode::UNAUTHORIZED);
    sqlx::query("INSERT INTO public.oauth_consent (id, client_id, user_id, scopes, created_at, updated_at) VALUES ($1, $1, $2, ARRAY['tara'], now(), now())")
        .bind(&client)
        .bind(user)
        .execute(&db)
        .await
        .unwrap();

    let (status, _, hello) = call(&[], rpc("initialize", json!({"protocolVersion": "2025-06-18"}))).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(hello["result"]["protocolVersion"], "2025-06-18");
    assert_eq!(hello["result"]["resultType"], Value::Null);
    let initialized = json!({"jsonrpc": "2.0", "method": "notifications/initialized"});
    assert_eq!(call(&[], initialized).await.0, StatusCode::ACCEPTED);

    let (_, _, listed) = call(&[], rpc("tools/list", json!({}))).await;
    let tools = listed["result"]["tools"].as_array().unwrap();
    let mut names: Vec<&str> = tools.iter().map(|tool| tool["name"].as_str().unwrap()).collect();
    let count = names.len();
    assert!(count > 20);
    names.sort_unstable();
    names.dedup();
    assert_eq!(names.len(), count, "two apps share a tool name");
    assert!(tools.iter().all(|tool| tool["inputSchema"]["type"] == "object"));
    assert!(!names.iter().any(|name| name.contains("server")));

    let asks = tools.iter().find(|tool| tool["inputSchema"]["properties"]["confirmed"].is_object()).unwrap();
    let (_, _, held) = call(&[], rpc("tools/call", json!({"name": asks["name"], "arguments": {}}))).await;
    assert_eq!(held["result"]["isError"], true);
    assert!(held["result"]["content"][0]["text"].as_str().unwrap().contains("confirmed"));

    let (_, _, unknown) = call(&[], rpc("tools/call", json!({"name": "no_such_tool"}))).await;
    assert_eq!(unknown["error"]["code"], -32602);

    let meta = json!({"io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": {}});
    let modern = [("mcp-protocol-version", "2026-07-28"), ("mcp-method", "server/discover")];
    let (status, _, found) = call(&modern, rpc("server/discover", json!({"_meta": meta}))).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(found["result"]["resultType"], "complete");
    assert_eq!(found["result"]["supportedVersions"][0], "2026-07-28");
    let (status, _, mismatch) = call(&[], rpc("server/discover", json!({"_meta": meta}))).await;
    assert_eq!((status, mismatch["error"]["code"].as_i64()), (StatusCode::BAD_REQUEST, Some(-32020)));

    // A real tool, through the same path the apps screen uses.
    let (_, _, ran) = call(&[], rpc("tools/call", json!({"name": "list_notes", "arguments": {}}))).await;
    assert_eq!(ran["result"]["isError"], false, "{ran}");

    sqlx::query("DELETE FROM public.oauth_consent WHERE id = $1")
        .bind(&client)
        .execute(&db)
        .await
        .unwrap();
    assert_eq!(call(&[], rpc("ping", json!({}))).await.0, StatusCode::UNAUTHORIZED);
}
