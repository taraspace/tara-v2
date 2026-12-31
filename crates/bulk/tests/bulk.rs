//! A whole job against a made-up machine: who pays what, what is saved, and what a failure costs.
use std::sync::{
    Arc,
    atomic::{AtomicBool, Ordering},
};

use axum::{Json, Router, extract::State, http::StatusCode, response::IntoResponse, routing::post};
use serde_json::{Value, json};
use sqlx::PgPool;
use tara_attachments::Attachments;
use tara_auth::{Algorithm, Auth, DecodingKey, Jwt};
use tara_bulk::{Bulk, RUN, SAMPLE};
use tara_gateway::{Gateway, build_providers, parse_routing};
use tara_spaces::{Spaces, Storage};
use uuid::Uuid;

/// Answers "late" or "other" by the text, 100 tokens in and 10 out for each. `true`: it is down.
async fn machine(down: Arc<AtomicBool>) -> String {
    async fn batch(State(down): State<Arc<AtomicBool>>, Json(body): Json<Value>) -> axum::response::Response {
        if down.load(Ordering::SeqCst) {
            return StatusCode::SERVICE_UNAVAILABLE.into_response();
        }
        let results: Vec<Value> = body["inputs"]
            .as_array()
            .unwrap()
            .iter()
            .map(|text| {
                let said = if text.as_str().unwrap().contains("late") { "Late" } else { "I do not know" };
                json!({"text": said, "finish_reason": "stop", "prompt_tokens": 100, "completion_tokens": 10})
            })
            .collect();
        Json(json!({"results": results})).into_response()
    }
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}/v1", listener.local_addr().unwrap());
    let app = Router::new().route("/v1/batch", post(batch)).with_state(down);
    tokio::spawn(async move { axum::serve(listener, app).await });
    base
}

fn bulk(db: &PgPool, base: &str, key: &str, prices: (&str, &str)) -> (Bulk, Arc<Gateway>, Spaces) {
    let config = json!({
        "providers": {"bulk": {"api": "bulk", "base_url": base}},
        "prices": {"tara-bulk": {"input_usd_per_million": prices.0, "output_usd_per_million": prices.1}},
        "routes": [{"provider": "bulk", "alias": "tara-bulk", "upstream_model": "m", "kind": "bulk"}],
    });
    let routing = parse_routing(&config.to_string()).unwrap();
    // `PROVIDERS` does not name it, and it is on all the same.
    let providers = build_providers(&routing.providers, Some("nexus"), |name| (name == "BULK_API_KEY").then(|| key.to_owned())).unwrap();
    let jwt = Jwt::fixed("test", Algorithm::HS256, DecodingKey::from_secret(b"test-only-secret-test-only-secret"));
    let auth = Auth::new(db.clone(), reqwest::Client::new(), jwt);
    let gateway = Arc::new(Gateway::new(db.clone(), auth.clone(), reqwest::Client::new(), routing, providers));
    let storage = Storage::Folder(std::env::temp_dir().join("tara-bulk-test"));
    let spaces = Spaces::new(db.clone(), auth.clone(), storage.clone(), b"file addresses");
    let attachments = Attachments::new(db.clone(), auth, storage);
    (Bulk::new(gateway.clone(), spaces.clone(), attachments), gateway, spaces)
}

async fn member(db: &PgPool, credit: i64) -> Uuid {
    let user = Uuid::new_v4();
    sqlx::query("INSERT INTO public.\"user\" (id, name, email) VALUES ($1, 'Test', $2)")
        .bind(user)
        .bind(format!("{user}@test.local"))
        .execute(db)
        .await
        .unwrap();
    sqlx::query("INSERT INTO core.account (id) VALUES ($1)").bind(user).execute(db).await.unwrap();
    if credit > 0 {
        tara_wallet::grant(db, user, credit, &format!("test-{user}"), "test").await.unwrap();
    }
    user
}

async fn paid(db: &PgPool, user: Uuid) -> i64 {
    tara_wallet::balance(db, user).await.unwrap().paid
}

#[tokio::test]
async fn good_rows_are_charged_once_and_failures_cost_nothing() {
    let Some(db) = tara_db::testing::pool().await else { return };
    let down = Arc::new(AtomicBool::new(false));
    // $10 a million: 100 tokens in are 1 unit, 10 out are 0.1.
    let (bulk, gateway, spaces) = bulk(&db, &machine(down.clone()).await, "provider-key", ("10", "10"));
    let user = member(&db, 1_000_000).await;
    assert!(gateway.bulk_ready() && gateway.catalog().is_empty(), "it is on, and no model anyone can pick");
    let chat = json!({"model": "tara-bulk", "messages": [{"role": "user", "content": "Who was Napoleon?"}]});
    let caller = tara_auth::User {
        id: user,
        role: "user".into(),
        via: tara_auth::Via::Session,
        key_kind: None,
        key_id: None,
        actor: None,
        scopes: Vec::new(),
    };
    assert_eq!(tara_gateway::chat(gateway.clone(), caller, chat).await.unwrap_err().0, StatusCode::BAD_REQUEST);

    // 3,000 rows are three waves. Every tenth has no answer that is allowed.
    let mut csv = String::from("id,note\n");
    for n in 0..3000 {
        csv.push_str(&format!("{n},{}\n", if n % 10 == 0 { "hello" } else { "it is late" }));
    }
    spaces.save_file(user, None, "rows.csv", csv.as_bytes(), "source").await.unwrap();
    let mut job = json!({"job": "classify", "labels": ["Late", "Other"], "file": "rows.csv", "columns": ["note"]});
    let sample = bulk.run(user, SAMPLE, job.clone(), "s").await.unwrap();
    assert_eq!((sample["rows"].as_i64(), sample["sample"].as_array().unwrap().len()), (Some(3000), 5));
    let before = paid(&db, user).await;

    job["most"] = json!(1);
    assert!(bulk.run(user, RUN, job.clone(), "low").await.unwrap_err().1.contains("bulk_sample"));
    job["most"] = sample["wholeJob"]["most"].clone();
    let done = bulk.run(user, RUN, job.clone(), "turn:call").await.unwrap();
    assert_eq!((done["rows"].as_i64(), done["good"].as_i64()), (Some(3000), Some(2700)));
    // 2,700 good rows at 110 tokens.
    assert_eq!((done["charged"].as_i64(), paid(&db, user).await), (Some(2970), before - 2970));
    let body = String::from_utf8(spaces.read_own_file(user, None, "bulk-result.csv", 1 << 24).await.unwrap()).unwrap();
    assert_eq!(body.lines().count(), 3001);
    assert!(body.starts_with("id,note,label,problem\n0,hello,,no label fits\n1,it is late,Late,\n"));
    // The same call again gives the same file and is not paid for.
    assert_eq!(bulk.run(user, RUN, job.clone(), "turn:call").await.unwrap()["fileId"], done["fileId"]);
    assert_eq!(paid(&db, user).await, before - 2970);

    down.store(true, Ordering::SeqCst);
    assert!(bulk.run(user, RUN, job.clone(), "down").await.is_err());
    assert_eq!(paid(&db, user).await, before - 2970);
    down.store(false, Ordering::SeqCst);

    // Someone else's file is not found, and nobody works without credit.
    let other = member(&db, 0).await;
    assert!(bulk.run(other, RUN, job, "other").await.is_err());
    let own = json!({"job": "classify", "labels": ["Late", "Other"], "texts": ["it is late"]});
    assert_eq!(bulk.run(other, SAMPLE, own, "poor").await.unwrap_err().0, StatusCode::PAYMENT_REQUIRED);
}

/// The real machine: `BULK_LIVE_URL`, `BULK_LIVE_KEY` and `--ignored --nocapture`. It wakes a GPU, which costs money.
#[tokio::test]
#[ignore = "wakes the real GPU"]
async fn live() {
    let Some(db) = tara_db::testing::pool().await else { return };
    let var = |name: &str| std::env::var(name).unwrap();
    let (bulk, _, _) = bulk(&db, &var("BULK_LIVE_URL"), &var("BULK_LIVE_KEY"), ("0.10", "0.40"));
    let user = member(&db, 1_000_000).await;
    let messages = [
        "Hi, this is Aye. Order TS-48213 has not arrived and it is a week late. I paid $42.50. Please hurry!",
        "The lamp from order TS-10077 came with a crack in it. I want my $19 back. Regards, Somchai",
        "Love the backpack, thank you so much! Daniel",
        "Can I change my delivery address before Friday? Order TS-55120. Thanks. Priya",
    ];
    let jobs = [
        json!({"job": "classify", "labels": ["late delivery", "damaged item", "praise", "question", "other"]}),
        json!({"job": "extract", "fields": [{"name": "customer", "type": "text", "about": "who wrote it"}, {"name": "order_id", "type": "text"},
            {"name": "paid", "type": "number", "about": "US dollars"}, {"name": "wants_refund", "type": "yes_no"}, {"name": "phone", "type": "text"}]}),
        json!({"job": "segment", "labels": ["greeting or sign-off", "what happened", "request"]}),
    ];
    for mut job in jobs {
        job["texts"] = json!(messages);
        let sample = bulk.run(user, SAMPLE, job.clone(), "s").await.unwrap();
        println!("{}", serde_json::to_string_pretty(&sample).unwrap());
        job["texts"] = json!((0..200).map(|n| messages[n % 4]).collect::<Vec<_>>());
        job["most"] = json!(100_000);
        let mut done = bulk.run(user, RUN, job, &Uuid::new_v4().to_string()).await.unwrap();
        done["firstRows"].take();
        println!("{done}");
    }
}
