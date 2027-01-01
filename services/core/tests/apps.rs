//! Orbit's app contract through its real routes: who may call, the person's yes, and what comes back.
use std::sync::Arc;

use axum::{
    Router,
    body::{Body, to_bytes},
    http::{Request, StatusCode, header},
};
use serde_json::{Value, json};
use sqlx::PgPool;
use tara_auth::{Algorithm, Auth, DecodingKey, EncodingKey, Header, Jwt, encode};
use tara_cloud::{Config, Servers};
use tara_core::{App, apps, observe::Observer, tools::Registry};
use tara_messages::Messages;
use tara_people::People;
use tara_realtime::Realtime;
use tara_spaces::{Spaces, Storage};
use tokio::sync::Semaphore;
use tower::ServiceExt;
use uuid::Uuid;

const SECRET: &[u8] = b"test-only-secret-test-only-secret";

fn app_on(db: PgPool) -> Router {
    let auth = Auth::new(
        db.clone(),
        reqwest::Client::new(),
        Jwt::fixed("test", Algorithm::HS256, DecodingKey::from_secret(SECRET)),
    );
    let spaces = Spaces::new(db.clone(), auth.clone(), Storage::Off, b"file addresses");
    // No keys, so no server can be bought here.
    let servers = Servers::new(db.clone(), reqwest::Client::new(), Config::read(|_| None));
    let app = Arc::new(App {
        registry: Registry::new(Vec::new()).unwrap(),
        api_key: "development-key-123".into(),
        observer: Observer::default(),
        slots: Semaphore::new(4),
    });
    let calendar = tara_calendar::Calendar::new(db.clone());
    let reviews = tara_reviews::Reviews::new(db.clone());
    let gather = tara_gather::Gather::new(db.clone());
    let leaderboard = tara_leaderboard::Leaderboard::new(db.clone());
    let notes = tara_notes::Notes::new(db.clone());
    let factory = tara_factory::Factory::new(db.clone(), "test", "http://127.0.0.1:1");
    let fellows = tara_fellows::Fellows::new(db.clone(), "test");
    let skills = tara_skills::Skills::new(db.clone());
    let (people, messages) = (People::new(db.clone()), Messages::new(db.clone()));
    let client = reqwest::Client::new();
    let routing = tara_gateway::parse_routing(r#"{"routes":[]}"#).unwrap();
    let gateway = Arc::new(tara_gateway::Gateway::new(
        db.clone(),
        auth.clone(),
        client.clone(),
        routing,
        Default::default(),
    ));
    let connectors = tara_connectors::Connectors::new(db.clone(), auth.clone(), |_| None);
    let secrets = tara_secrets::Secrets::new(db.clone(), auth.clone(), |_| None);
    // ARGUS's own database is not connected here; refusals come before it is needed.
    let interpreter = tara_interpreter::Interpreter::new(db.clone(), gateway.clone(), None).with_auth(auth.clone());
    let unslop = tara_unslop::Unslop::new(db.clone(), gateway.clone(), Storage::Off, spaces.clone(), None, None).with_auth(auth.clone());
    let unslop_routes = tara_unslop::router(unslop.clone());
    let ads = tara_ads::Ads::new(db.clone()).with_auth(auth.clone());
    let ads_routes = tara_ads::router(ads.clone());
    let argus = tara_argus::Argus::new(None, Storage::Off, gateway.clone(), None).with_auth(auth.clone());
    let pictures = tara_argus::router(argus.clone());
    let audit = tara_audit::Audit::new(db.clone(), "test-salt");
    let audit_pictures = tara_audit::router(audit.clone(), auth.clone());
    apps::router(
        app,
        auth.clone(),
        apps::Services {
            gateway: gateway.clone(),
            spaces,
            deployments: tara_deployments::Deployments::new(db.clone(), servers.clone(), secrets.clone()),
            servers,
            people,
            messages,
            calendar,
            reviews,
            gather,
            streams: tara_streams::Streams::new(db.clone(), Storage::Off),
            leaderboard,
            notes,
            factory,
            fellows,
            skills,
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
            argus,
            interpreter,
            unslop,
            ads,
            audit,
            nexteditor: tara_nexteditor::Nexteditor::new(None),
            astrology: tara_astrology::Astrology,
            brain: tara_brain::Brain::new(db.clone()),
            distributors: tara_distributors::Distributors::new(db.clone()),
            platform: tara_platform::Platform::new(db, client, auth.clone(), gateway),
            live: Realtime::off(),
        },
    )
    .merge(pictures)
    .merge(audit_pictures)
    .merge(unslop_routes)
    .merge(ads_routes)
}

async fn call(app: &Router, token: Option<&str>, method: &str, path: &str, headers: &[(&str, &str)], body: Option<Value>) -> (StatusCode, Value) {
    let mut request = Request::builder().method(method).uri(path).header(header::CONTENT_TYPE, "application/json");
    if let Some(token) = token {
        request = request.header(header::AUTHORIZATION, format!("Bearer {token}"));
    }
    for (name, value) in headers {
        request = request.header(*name, *value);
    }
    let body = body.map(|body| body.to_string()).unwrap_or_default();
    let response = app.clone().oneshot(request.body(Body::from(body)).unwrap()).await.unwrap();
    let status = response.status();
    let bytes = to_bytes(response.into_body(), 1 << 20).await.unwrap();
    (status, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
}

async fn sign_in(db: &PgPool) -> String {
    sign_in_as(db).await.1
}

async fn sign_in_as(db: &PgPool) -> (Uuid, String) {
    let (user, session) = (Uuid::new_v4(), Uuid::new_v4());
    sqlx::query("INSERT INTO public.\"user\" (id, name, email, email_verified) VALUES ($1, 'Test', $2, true)")
        .bind(user)
        .bind(format!("{user}@test.local"))
        .execute(db)
        .await
        .unwrap();
    sqlx::query("INSERT INTO public.\"session\" (id, user_id, token, expires_at) VALUES ($1, $2, $3, now() + interval '1 day')")
        .bind(session)
        .bind(user)
        .bind(session.to_string())
        .execute(db)
        .await
        .unwrap();
    let claims = json!({"iss": "tara", "aud": "tara-core", "sub": user, "sid": session, "exp": 4_000_000_000_u64});
    let header = Header {
        kid: Some("test".into()),
        ..Header::new(Algorithm::HS256)
    };
    (user, encode(&header, &claims, &EncodingKey::from_secret(SECRET)).unwrap())
}

#[tokio::test]
async fn nobody_and_bad_tokens_are_refused() {
    // These refusals need no database, so none is connected.
    let app = app_on(PgPool::connect_lazy("postgres://nobody@127.0.0.1:1/none").unwrap());
    for (method, path) in [
        ("GET", "/v1/apps"),
        ("GET", "/v1/apps/spaces"),
        ("POST", "/v1/apps/spaces/list"),
        ("POST", "/v1/apps/servers/list"),
        ("POST", "/v1/apps/servers/create"),
        ("POST", "/v1/apps/servers/delete"),
        ("POST", "/v1/apps/people/find"),
        ("POST", "/v1/apps/messages/list"),
        ("POST", "/v1/apps/messages/read"),
        ("POST", "/v1/apps/messages/send"),
        ("POST", "/v1/apps/leaderboard/read"),
        ("POST", "/v1/apps/leaderboard/name"),
        ("POST", "/v1/apps/notes/write"),
        ("POST", "/v1/apps/fellows/create"),
        ("POST", "/v1/apps/fellows/list"),
        ("POST", "/v1/apps/fellows/add_task"),
        ("POST", "/v1/apps/fellows/stop_task"),
        ("POST", "/v1/apps/skills/install"),
        ("POST", "/v1/apps/notes/read"),
        ("POST", "/v1/apps/gather/start"),
        ("POST", "/v1/apps/gather/meet"),
        ("POST", "/v1/apps/audit/run"),
        ("GET", "/v1/apps/myanmar"),
        ("POST", "/v1/apps/myanmar/route"),
        ("POST", "/v1/apps/myanmar/stops"),
        ("POST", "/v1/apps/myanmar/line"),
        ("POST", "/v1/apps/myanmar/library"),
        ("POST", "/v1/apps/audit/deep"),
        ("POST", "/v1/apps/audit/list"),
        ("GET", "/v1/audits/00000000-0000-0000-0000-000000000000/pictures/0"),
        ("POST", "/v1/apps/audit/read"),
        ("POST", "/v1/apps/video/edit_video"),
        ("POST", "/v1/apps/video/narrate"),
        ("POST", "/v1/apps/video/write_words"),
        ("POST", "/v1/apps/interpreter/projects"),
        ("POST", "/v1/apps/interpreter/create"),
        ("POST", "/v1/apps/ads/campaigns"),
        ("POST", "/v1/apps/ads/create_campaign"),
        ("POST", "/v1/apps/ads/request_payout"),
        ("POST", "/v1/ads/serve"),
        ("GET", "/v1/ads/creator"),
        ("PUT", "/v1/ads/profile"),
        ("POST", "/v1/apps/unslop/feed"),
        ("POST", "/v1/apps/unslop/upload"),
        ("POST", "/v1/unslop/videos?once=a&title=a"),
        ("GET", "/v1/unslop/videos/00000000-0000-0000-0000-000000000000/video"),
        ("GET", "/v1/unslop/videos/00000000-0000-0000-0000-000000000000/poster"),
        ("POST", "/v1/apps/argus/projects"),
        ("POST", "/v1/apps/argus/create"),
        ("POST", "/v1/apps/argus/review"),
        ("POST", "/v1/argus/projects/00000000-0000-0000-0000-000000000000/pictures?name=a.png"),
        ("GET", "/v1/argus/pictures/00000000-0000-0000-0000-000000000000"),
    ] {
        assert_eq!(call(&app, None, method, path, &[], Some(json!({}))).await.0, StatusCode::UNAUTHORIZED);
        assert_eq!(
            call(&app, Some("not-a-token"), method, path, &[], Some(json!({}))).await.0,
            StatusCode::UNAUTHORIZED
        );
    }
}

/// The signed address answers without a sign-in, so only a good signature opens it: anything else is a 404 and
/// never says whether the video exists.
#[tokio::test]
async fn an_unsigned_or_forged_unslop_address_is_not_found() {
    let Some(db) = tara_db::testing::pool().await else { return };
    let app = app_on(db);
    let id = "00000000-0000-0000-0000-000000000000";
    for path in [
        format!("/v1/unslop/f/{id}/video"),
        format!("/v1/unslop/f/{id}/video?expires=1&signature=00"),
        format!("/v1/unslop/f/{id}/video?expires=99999999999&signature=00"),
        format!("/v1/unslop/f/{id}/poster?expires=99999999999&signature=00"),
        format!("/v1/unslop/f/{id}/other?expires=99999999999&signature=00"),
    ] {
        let status = call(&app, None, "GET", &path, &[], None).await.0;
        assert!(status == StatusCode::NOT_FOUND || status == StatusCode::BAD_REQUEST, "{path}: {status}");
    }
}

#[tokio::test]
async fn a_person_acts_through_the_contract() {
    let Some(db) = tara_db::testing::pool().await else { return };
    let app = app_on(db.clone());
    let (owner, other) = (sign_in(&db).await, sign_in(&db).await);
    let run = |token: &str, action: &str, headers: &'static [(&str, &str)], body: Value| {
        let (app, token, path) = (app.clone(), token.to_owned(), format!("/v1/apps/spaces/{action}"));
        async move { call(&app, Some(&token), "POST", &path, headers, Some(body)).await }
    };

    let (status, list) = call(&app, Some(&owner), "GET", "/v1/apps", &[], None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(list["apps"][0]["app"], "spaces");
    // A summary only: the actions are asked for by app.
    assert_eq!(list["apps"][0]["actions"], Value::Null);
    let (_, none) = call(&app, Some(&owner), "GET", "/v1/apps?q=rockets", &[], None).await;
    assert_eq!(none["apps"], json!([]));
    assert_eq!(call(&app, Some(&owner), "GET", "/v1/apps/paint", &[], None).await.0, StatusCode::NOT_FOUND);
    // Tarafold has no program here, so it is off: not listed, not described, not run.
    let (_, off) = call(&app, Some(&owner), "GET", "/v1/apps?q=tarafold", &[], None).await;
    assert_eq!(off["apps"], json!([]));
    assert_eq!(call(&app, Some(&owner), "GET", "/v1/apps/tarafold", &[], None).await.0, StatusCode::NOT_FOUND);
    let refused = call(&app, Some(&owner), "POST", "/v1/apps/tarafold/datasets", &[], Some(json!({}))).await.0;
    assert_eq!(refused, StatusCode::NOT_FOUND);
    let (status, spaces) = call(&app, Some(&owner), "GET", "/v1/apps/spaces", &[], None).await;
    assert_eq!(status, StatusCode::OK);
    let actions: Vec<&str> = spaces["actions"].as_array().unwrap().iter().filter_map(|a| a["name"].as_str()).collect();
    // No storage here, so there is no page to write.
    assert_eq!(actions, ["list", "create", "read", "update", "access"]);

    const KEY: &[(&str, &str)] = &[("idempotency-key", "one")];
    let (status, made) = run(&owner, "create", KEY, json!({"name": "Contract wall"})).await;
    assert_eq!(status, StatusCode::OK, "{made}");
    let slug = made["result"]["space"]["slug"].as_str().unwrap().to_owned();
    assert_eq!(made["show"], json!({"app": "spaces", "id": slug}));
    // The same key again makes nothing new.
    let (_, again) = run(&owner, "create", KEY, json!({"name": "Contract wall"})).await;
    assert_eq!(again["result"]["space"]["slug"], made["result"]["space"]["slug"]);

    let (status, read) = run(&owner, "read", &[], json!({"space": slug})).await;
    assert_eq!((status, &read["show"]), (StatusCode::OK, &Value::Null));

    // Opening the door needs the person's yes.
    let open = json!({"space": slug, "door": "public"});
    assert_eq!(run(&owner, "access", &[], open.clone()).await.0, StatusCode::PRECONDITION_REQUIRED);
    assert_eq!(run(&owner, "read", &[], json!({"space": slug})).await.1["result"]["door"], "private");
    let (status, opened) = run(&owner, "access", &[("tara-confirm", "yes")], open).await;
    assert_eq!((status, opened["result"]["door"].as_str()), (StatusCode::OK, Some("public")));

    // Someone else's Space is not theirs to read or change, public or not.
    assert_eq!(run(&other, "read", &[], json!({"space": slug})).await.0, StatusCode::NOT_FOUND);
    assert_eq!(
        run(&other, "update", &[], json!({"space": slug, "name": "Mine now"})).await.0,
        StatusCode::NOT_FOUND
    );

    assert_eq!(run(&owner, "demolish", &[], json!({})).await.0, StatusCode::NOT_FOUND);
    assert_eq!(
        call(&app, Some(&owner), "POST", "/v1/apps/paint/list", &[], Some(json!({}))).await.0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(run(&owner, "create", &[], json!([1])).await.0, StatusCode::BAD_REQUEST);
    assert_eq!(run(&owner, "read", &[], json!({"space": slug, "extra": 1})).await.0, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn servers_are_an_app_that_asks_before_it_spends() {
    let Some(db) = tara_db::testing::pool().await else { return };
    let app = app_on(db.clone());
    let owner = sign_in(&db).await;

    let (status, servers) = call(&app, Some(&owner), "GET", "/v1/apps/servers", &[], None).await;
    assert_eq!(status, StatusCode::OK);
    for action in servers["actions"].as_array().unwrap() {
        let reads = ["plans", "list", "firewall", "live", "logs", "metrics", "ssh-keys"].contains(&action["name"].as_str().unwrap());
        assert_eq!(action["ask_first"], !reads, "{}", action["name"]);
    }

    let (status, plans) = call(&app, Some(&owner), "POST", "/v1/apps/servers/plans", &[], Some(json!({}))).await;
    assert_eq!((status, plans["result"]["available"].as_bool()), (StatusCode::OK, Some(false)));
    assert_eq!(plans["result"]["plans"][0]["priceUsd"], 14.0);
    let buy = json!({"name": "Blog", "plan": "micro", "image": "debian_12", "sshKey": "ssh-ed25519 AAAA", "taraAccess": false, "priceUsd": 14.0});
    let path = "/v1/apps/servers/create";
    assert_eq!(
        call(&app, Some(&owner), "POST", path, &[], Some(buy.clone())).await.0,
        StatusCode::PRECONDITION_REQUIRED
    );
    let yes = &[("tara-confirm", "yes")];
    assert_eq!(call(&app, Some(&owner), "POST", path, yes, Some(buy)).await.0, StatusCode::SERVICE_UNAVAILABLE);
}

#[tokio::test]
async fn nothing_is_sent_without_the_persons_yes() {
    let Some(db) = tara_db::testing::pool().await else { return };
    let app = app_on(db.clone());
    let owner = sign_in(&db).await;
    // Nor is anything spoken or written on their credit.
    for (action, words) in [("narrate", json!({"text": "hi"})), ("write_words", json!({"about": "bees"}))] {
        let path = format!("/v1/apps/video/{action}");
        assert_eq!(
            call(&app, Some(&owner), "POST", &path, &[], Some(words)).await.0,
            StatusCode::PRECONDITION_REQUIRED
        );
    }
    let message = json!({"to": ["someone"], "body": "hi"});
    let path = "/v1/apps/messages/send";
    assert_eq!(
        call(&app, Some(&owner), "POST", path, &[], Some(message.clone())).await.0,
        StatusCode::PRECONDITION_REQUIRED
    );
    let yes = &[("tara-confirm", "yes")];
    assert_eq!(call(&app, Some(&owner), "POST", path, yes, Some(message)).await.0, StatusCode::NOT_FOUND);
    let (status, listed) = call(&app, Some(&owner), "POST", "/v1/apps/messages/list", &[], Some(json!({}))).await;
    assert_eq!((status, &listed["result"]["threads"]), (StatusCode::OK, &json!([])));
}

#[tokio::test]
async fn only_a_signed_in_person_gets_into_a_call_or_the_queue() {
    // The refusals need no database, so none is connected.
    let db = PgPool::connect_lazy("postgres://nobody@127.0.0.1:1/none").unwrap();
    let auth = Auth::new(
        db.clone(),
        reqwest::Client::new(),
        Jwt::fixed("test", Algorithm::HS256, DecodingKey::from_secret(SECRET)),
    );
    let app = tara_core::meet::router(auth, tara_gather::Gather::new(db));
    for (method, path) in [
        ("POST", "/v1/meet/abc-def-ghj/join"),
        ("GET", "/v1/gather/queue"),
        ("GET", "/v1/gather/room/abc-def-ghj"),
        ("POST", "/v1/gather/room/abc-def-ghj"),
    ] {
        assert_eq!(call(&app, None, method, path, &[], None).await.0, StatusCode::UNAUTHORIZED);
        assert_eq!(call(&app, Some("not-a-token"), method, path, &[], None).await.0, StatusCode::UNAUTHORIZED);
    }
}

#[tokio::test]
async fn only_a_signed_in_person_gets_a_live_pass_or_replay() {
    let db = PgPool::connect_lazy("postgres://nobody@127.0.0.1:1/none").unwrap();
    let auth = Auth::new(
        db.clone(),
        reqwest::Client::new(),
        Jwt::fixed("test", Algorithm::HS256, DecodingKey::from_secret(SECRET)),
    );
    let app = tara_core::stream_routes::router(auth, tara_streams::Streams::new(db, Storage::Off));
    let id = "00000000-0000-4000-8000-000000000000";
    for (method, path) in [
        ("POST", format!("/v1/live/{id}/publish")),
        ("POST", format!("/v1/live/{id}/watch")),
        ("GET", format!("/v1/live/{id}/replay")),
    ] {
        assert_eq!(call(&app, None, method, &path, &[], None).await.0, StatusCode::UNAUTHORIZED);
        assert_eq!(call(&app, Some("not-a-token"), method, &path, &[], None).await.0, StatusCode::UNAUTHORIZED);
    }
}

#[tokio::test]
async fn only_a_signed_in_person_reaches_a_projects_variables() {
    let db = PgPool::connect_lazy("postgres://nobody@127.0.0.1:1/none").unwrap();
    let auth = Auth::new(
        db.clone(),
        reqwest::Client::new(),
        Jwt::fixed("test", Algorithm::HS256, DecodingKey::from_secret(SECRET)),
    );
    let sandboxes = tara_sandboxes::Sandboxes::new(db.clone(), auth.clone(), reqwest::Client::new(), tara_sandboxes::Config::read(|_| None));
    let connectors = tara_connectors::Connectors::new(db.clone(), auth.clone(), |_| None);
    let secrets = tara_secrets::Secrets::new(db.clone(), auth.clone(), |_| None);
    let code = tara_code::Code::new(db, sandboxes, Storage::Off, connectors, secrets);
    let app = tara_core::code_env_routes::router(auth, code);
    let id = "00000000-0000-4000-8000-000000000000";
    for (method, path) in [
        ("GET", format!("/v1/code/{id}/env")),
        ("PUT", format!("/v1/code/{id}/env")),
        ("DELETE", format!("/v1/code/{id}/env/API_KEY")),
    ] {
        let body = (method == "PUT").then(|| json!({"name": "API_KEY", "value": "x"}));
        assert_eq!(call(&app, None, method, &path, &[], body.clone()).await.0, StatusCode::UNAUTHORIZED);
        assert_eq!(call(&app, Some("not-a-token"), method, &path, &[], body).await.0, StatusCode::UNAUTHORIZED);
    }
}

#[tokio::test]
async fn a_project_goes_only_to_a_server_of_its_owner() {
    let Some(db) = tara_db::testing::pool().await else { return };
    let auth = Auth::new(
        db.clone(),
        reqwest::Client::new(),
        Jwt::fixed("test", Algorithm::HS256, DecodingKey::from_secret(SECRET)),
    );
    let sandboxes = tara_sandboxes::Sandboxes::new(db.clone(), auth.clone(), reqwest::Client::new(), tara_sandboxes::Config::read(|_| None));
    let connectors = tara_connectors::Connectors::new(db.clone(), auth.clone(), |_| None);
    let secrets = tara_secrets::Secrets::new(db.clone(), auth.clone(), |_| None);
    let servers = Servers::new(db.clone(), reqwest::Client::new(), Config::read(|_| None));
    let deployments = tara_deployments::Deployments::new(db.clone(), servers, secrets.clone());
    let code = tara_code::Code::new(db.clone(), sandboxes, Storage::Off, connectors, secrets).with_deployments(deployments);
    let (owner, other) = (Uuid::new_v4(), Uuid::new_v4());
    let (project, server) = (Uuid::new_v4(), Uuid::new_v4());
    for account in [owner, other] {
        sqlx::query("INSERT INTO core.account (id) VALUES ($1)")
            .bind(account)
            .execute(&db)
            .await
            .unwrap();
    }
    sqlx::query("INSERT INTO core.code_project (id, account_id, name, home, size) VALUES ($1, $2, 'Shop', 'snapshot', 'small')")
        .bind(project)
        .bind(owner)
        .execute(&db)
        .await
        .unwrap();
    sqlx::query(
        "INSERT INTO core.server (id, account_id, name, plan, bundle_id, image, region, instance_name, ssh_user, ssh_key_fingerprint, status, price, once, expires_at)
         VALUES ($1, $2, 'Blog', 'micro', 'micro_3_0', 'debian_12', 'ap-southeast-1', $3, 'admin', '', 'active', 14000, $3, now() + interval '1 hour')",
    )
    .bind(server)
    .bind(other)
    .bind(server.to_string())
    .execute(&db)
    .await
    .unwrap();
    // Someone else's server does not exist, named or not; nor does someone else's project.
    let named = code.to_server(owner, project, Some(server), None, None, "a").await.unwrap_err();
    assert_eq!(named.0, StatusCode::NOT_FOUND);
    assert_eq!(
        code.to_server(owner, project, None, None, None, "b").await.unwrap_err().0,
        StatusCode::BAD_REQUEST
    );
    assert_eq!(
        code.to_server(other, project, Some(server), None, None, "c").await.unwrap_err().0,
        StatusCode::NOT_FOUND
    );
}

#[tokio::test]
async fn only_a_signed_in_person_reaches_a_deployments_secrets() {
    let db = PgPool::connect_lazy("postgres://nobody@127.0.0.1:1/none").unwrap();
    let auth = Auth::new(
        db.clone(),
        reqwest::Client::new(),
        Jwt::fixed("test", Algorithm::HS256, DecodingKey::from_secret(SECRET)),
    );
    let servers = Servers::new(db.clone(), reqwest::Client::new(), Config::read(|_| None));
    let secrets = tara_secrets::Secrets::new(db.clone(), auth.clone(), |_| None);
    let app = tara_core::deployment_routes::router(auth, tara_deployments::Deployments::new(db, servers, secrets));
    let id = "00000000-0000-4000-8000-000000000000";
    for (method, path) in [
        ("GET", format!("/v1/deployments/{id}/env")),
        ("PUT", format!("/v1/deployments/{id}/env")),
        ("DELETE", format!("/v1/deployments/{id}/env/API_KEY")),
    ] {
        let body = (method == "PUT").then(|| json!({"name": "API_KEY", "value": "x"}));
        assert_eq!(call(&app, None, method, &path, &[], body.clone()).await.0, StatusCode::UNAUTHORIZED);
        assert_eq!(call(&app, Some("not-a-token"), method, &path, &[], body).await.0, StatusCode::UNAUTHORIZED);
    }
}

#[tokio::test]
async fn each_key_reaches_only_its_part() {
    let Some(db) = tara_db::testing::pool().await else { return };
    let app = app_on(db.clone());
    let (owner, token) = sign_in_as(&db).await;
    // The first signed-in call makes the account the keys hang on.
    assert_eq!(call(&app, Some(&token), "GET", "/v1/apps", &[], None).await.0, StatusCode::OK);
    let auth = Auth::new(
        db.clone(),
        reqwest::Client::new(),
        Jwt::fixed("test", Algorithm::HS256, DecodingKey::from_secret(SECRET)),
    );
    let key = |kind: &'static str, scopes: &'static [&'static str]| {
        let auth = auth.clone();
        async move {
            let scopes: Vec<String> = scopes.iter().map(|s| (*s).to_owned()).collect();
            tara_auth::add_scoped_key(&auth, owner, "k", kind, &scopes, None, None).await.unwrap().key
        }
    };
    let gateway = key("gateway", &[]).await;
    let paid = key("gateway", &["orbits.apps.servers"]).await;
    let models_only = key("gateway", &["gateway.chat.create"]).await;
    let taraspace = key("taraspace", &[]).await;
    let plans = "/v1/apps/servers/plans";
    let body = || Some(json!({}));

    // A paid app needs its scope named on a Gateway key; a Taraspace key reaches it.
    assert_eq!(call(&app, Some(&gateway), "POST", plans, &[], body()).await.0, StatusCode::FORBIDDEN);
    assert_eq!(call(&app, Some(&paid), "POST", plans, &[], body()).await.0, StatusCode::OK);
    let narrate = "/v1/apps/video/narrate";
    for key in [&gateway, &paid] {
        assert_eq!(call(&app, Some(key), "POST", narrate, &[], body()).await.0, StatusCode::FORBIDDEN);
    }
    assert_eq!(call(&app, Some(&taraspace), "POST", plans, &[], body()).await.0, StatusCode::OK);
    // A free app: any unscoped Gateway key; a scoped one only with its scope.
    assert_eq!(call(&app, Some(&gateway), "GET", "/v1/apps", &[], None).await.0, StatusCode::OK);
    assert_eq!(call(&app, Some(&models_only), "GET", "/v1/apps", &[], None).await.0, StatusCode::FORBIDDEN);
    assert_eq!(
        call(&app, Some(&models_only), "POST", "/v1/apps/notes/list", &[], body()).await.0,
        StatusCode::FORBIDDEN
    );
    // No key reaches the vault.
    for key in [&gateway, &taraspace] {
        assert_eq!(
            call(&app, Some(key), "POST", "/v1/apps/secrets/list", &[], body()).await.0,
            StatusCode::FORBIDDEN
        );
    }

    // Unknown scopes, the built-in key's name and past dates are refused when a key is made.
    let typo = ["gateway.chat.creat".to_owned()];
    assert!(tara_auth::add_scoped_key(&auth, owner, "k", "gateway", &typo, None, None).await.is_err());
    assert!(
        tara_auth::add_scoped_key(&auth, owner, tara_auth::BUILTIN_NAME, "taraspace", &[], None, None)
            .await
            .is_err()
    );
    assert!(
        tara_auth::add_scoped_key(&auth, owner, "k", "gateway", &[], Some("2000-01-01T00:00:00Z".into()), None)
            .await
            .is_err()
    );
    assert!(
        tara_auth::add_scoped_key(&auth, owner, "k", "gateway", &[], Some("soon".into()), None)
            .await
            .is_err()
    );
}

#[tokio::test]
async fn a_taraspace_key_hands_out_gateway_keys_only_when_scoped() {
    let Some(db) = tara_db::testing::pool().await else { return };
    let auth = Auth::new(
        db.clone(),
        reqwest::Client::new(),
        Jwt::fixed("test", Algorithm::HS256, DecodingKey::from_secret(SECRET)),
    );
    let app = tara_core::account::router(tara_core::account::Account {
        db: db.clone(),
        auth: auth.clone(),
    });
    let (owner, token) = sign_in_as(&db).await;
    // The first signed-in call makes the account the keys hang on.
    assert_eq!(call(&app, Some(&token), "GET", "/v1/keys", &[], None).await.0, StatusCode::OK);
    let scope = vec![tara_auth::SCOPE_KEYS_GATEWAY.to_owned()];
    let manager = tara_auth::add_scoped_key(&auth, owner, "m", "taraspace", &scope, None, None).await.unwrap().key;
    let plain = tara_auth::add_scoped_key(&auth, owner, "p", "taraspace", &[], None, None).await.unwrap().key;
    let gateway = tara_auth::add_scoped_key(&auth, owner, "g", "gateway", &[], None, None).await.unwrap();
    // A Gateway key cannot hold the scope.
    assert!(tara_auth::add_scoped_key(&auth, owner, "x", "gateway", &scope, None, None).await.is_err());

    let new = json!({"name": "customer"});
    for key in [&plain, &gateway.key] {
        assert_eq!(
            call(&app, Some(key), "POST", "/v1/gateway/keys", &[], Some(new.clone())).await.0,
            StatusCode::FORBIDDEN
        );
        assert_eq!(call(&app, Some(key), "GET", "/v1/keys", &[], None).await.0, StatusCode::FORBIDDEN);
    }
    // No key makes a Taraspace key.
    assert_eq!(
        call(&app, Some(&manager), "POST", "/v1/taraspace/keys", &[], Some(new.clone())).await.0,
        StatusCode::FORBIDDEN
    );
    let taraspace = json!({"name": "c", "kind": "taraspace"});
    assert_eq!(
        call(&app, Some(&manager), "POST", "/v1/keys", &[], Some(taraspace)).await.0,
        StatusCode::BAD_REQUEST
    );

    let (status, made) = call(&app, Some(&manager), "POST", "/v1/gateway/keys", &[], Some(new)).await;
    assert_eq!(status, StatusCode::CREATED);
    let (_, listed) = call(&app, Some(&manager), "GET", "/v1/keys", &[], None).await;
    assert_eq!(listed["keys"].as_array().unwrap().len(), 1, "it sees only what it made");
    // It cannot revoke a key it did not make.
    let other = format!("/v1/keys/{}", gateway.id);
    assert_eq!(call(&app, Some(&manager), "DELETE", &other, &[], None).await.0, StatusCode::NOT_FOUND);

    // Revoking the manager revokes what it made.
    let manager_id: Uuid = sqlx::query_scalar("SELECT id FROM core.api_key WHERE account_id = $1 AND name = 'm'")
        .bind(owner)
        .fetch_one(&db)
        .await
        .unwrap();
    tara_auth::revoke_key(&auth, owner, manager_id).await.unwrap();
    let child = made["key"].as_str().unwrap();
    assert_eq!(call(&app, Some(child), "GET", "/v1/keys", &[], None).await.0, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn a_task_that_acts_without_asking_is_made_by_the_person_and_not_by_a_key() {
    let Some(db) = tara_db::testing::fresh_pool().await else { return };
    let app = app_on(db.clone());
    let (owner, token) = sign_in_as(&db).await;
    let auth = Auth::new(
        db.clone(),
        reqwest::Client::new(),
        Jwt::fixed("test", Algorithm::HS256, DecodingKey::from_secret(SECRET)),
    );
    // The first signed-in call makes the account the key hangs on.
    assert_eq!(
        call(&app, Some(&token), "POST", "/v1/apps/fellows/list", &[], Some(json!({}))).await.0,
        StatusCode::OK
    );
    let key = tara_auth::add_key(&auth, owner, "k", "taraspace").await.unwrap().key;
    let yes = [("tara-confirm", "yes")];
    let task = |may_act: bool| json!({"brief": "Pay", "schedule": {"rule": {"kind": "every", "seconds": 86400}}, "mayAct": may_act});
    let fellow = |may_act: bool| json!({"name": "Ploy", "brief": "Calm", "tasks": [task(may_act)]});
    let create = "/v1/apps/fellows/create";
    assert_eq!(call(&app, Some(&key), "POST", create, &yes, Some(fellow(true))).await.0, StatusCode::FORBIDDEN);
    let (status, made) = call(&app, Some(&key), "POST", create, &yes, Some(fellow(false))).await;
    assert_eq!((status, &made["result"]["tasks"][0]["mayAct"]), (StatusCode::OK, &json!(false)), "{made}");
    let more = json!({"fellowId": made["result"]["id"], "task": task(true)});
    let add = "/v1/apps/fellows/add_task";
    assert_eq!(call(&app, Some(&key), "POST", add, &yes, Some(more.clone())).await.0, StatusCode::FORBIDDEN);
    let (status, added) = call(&app, Some(&token), "POST", add, &yes, Some(more)).await;
    assert_eq!((status, &added["result"]["mayAct"]), (StatusCode::OK, &json!(true)), "{added}");
}

#[tokio::test]
async fn only_a_signed_in_person_watches_a_design_or_uses_the_picture_routes() {
    let db = PgPool::connect_lazy("postgres://nobody@127.0.0.1:1/none").unwrap();
    let auth = Auth::new(
        db.clone(),
        reqwest::Client::new(),
        Jwt::fixed("test", Algorithm::HS256, DecodingKey::from_secret(SECRET)),
    );
    let routing = tara_gateway::parse_routing(r#"{"routes":[]}"#).unwrap();
    let gateway = Arc::new(tara_gateway::Gateway::new(
        db.clone(),
        auth.clone(),
        reqwest::Client::new(),
        routing,
        Default::default(),
    ));
    let spaces = Spaces::new(db.clone(), auth.clone(), Storage::Off, b"file addresses");
    let app = tara_core::image_routes::router(auth, gateway, spaces, db);
    for (method, path, body) in [
        ("GET", "/v1/designs/logo/events", None),
        ("GET", "/v1/images/file?picture=a.png", None),
        ("POST", "/v1/images/make", Some(json!({"prompt": "a red fox"}))),
        ("POST", "/v1/images/pen", Some(json!({"image": "", "steps": []}))),
        ("POST", "/v1/images/edit", Some(json!({"tool": "prompt", "image": ""}))),
    ] {
        assert_eq!(call(&app, None, method, path, &[], body.clone()).await.0, StatusCode::UNAUTHORIZED);
        assert_eq!(call(&app, Some("not-a-token"), method, path, &[], body).await.0, StatusCode::UNAUTHORIZED);
    }
}

#[tokio::test]
async fn only_a_signed_in_person_uses_the_attachment_routes() {
    let db = PgPool::connect_lazy("postgres://nobody@127.0.0.1:1/none").unwrap();
    let auth = Auth::new(
        db.clone(),
        reqwest::Client::new(),
        Jwt::fixed("test", Algorithm::HS256, DecodingKey::from_secret(SECRET)),
    );
    let app = tara_attachments::router(tara_attachments::Attachments::new(db, auth, Storage::Off));
    let id = Uuid::nil();
    for (method, path, body) in [
        ("GET", "/v1/attachments".to_owned(), None),
        ("POST", "/v1/attachments".to_owned(), Some(json!({"name": "book.pdf", "size": 10}))),
        ("POST", format!("/v1/attachments/{id}/done"), None),
        ("PUT", format!("/v1/attachments/{id}/data"), None),
    ] {
        assert_eq!(call(&app, None, method, &path, &[], body.clone()).await.0, StatusCode::UNAUTHORIZED, "{path}");
        assert_eq!(
            call(&app, Some("not-a-token"), method, &path, &[], body).await.0,
            StatusCode::UNAUTHORIZED,
            "{path}"
        );
    }
}

#[tokio::test]
async fn only_a_signed_in_person_uses_the_mcp_server_routes() {
    let db = PgPool::connect_lazy("postgres://nobody@127.0.0.1:1/none").unwrap();
    let auth = Auth::new(
        db.clone(),
        reqwest::Client::new(),
        Jwt::fixed("test", Algorithm::HS256, DecodingKey::from_secret(SECRET)),
    );
    let app = tara_mcp::router(tara_mcp::Mcp::new(db, auth, |_| None));
    let id = Uuid::nil();
    for (method, path, body) in [
        ("GET", "/v1/mcp-servers".to_owned(), None),
        (
            "POST",
            "/v1/mcp-servers".to_owned(),
            Some(json!({"name": "x", "url": "https://mcp.example.com/mcp"})),
        ),
        ("PATCH", format!("/v1/mcp-servers/{id}"), Some(json!({"enabled": false}))),
        ("DELETE", format!("/v1/mcp-servers/{id}"), None),
        ("POST", format!("/v1/mcp-servers/{id}/test"), None),
        ("POST", format!("/v1/mcp-servers/{id}/connect"), Some(json!({}))),
        ("DELETE", format!("/v1/mcp-servers/{id}/connect"), None),
    ] {
        assert_eq!(call(&app, None, method, &path, &[], body.clone()).await.0, StatusCode::UNAUTHORIZED, "{path}");
        assert_eq!(
            call(&app, Some("not-a-token"), method, &path, &[], body).await.0,
            StatusCode::UNAUTHORIZED,
            "{path}"
        );
    }
}
