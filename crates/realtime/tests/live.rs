//! Who may listen, and that a ping reaches only its own account. The ping test needs Redis (`TEST_REDIS_URL`, else
//! the local one) and is skipped when none answers.
use std::time::Duration;

use axum::{
    Router,
    body::Body,
    http::{Request, StatusCode, header},
};
use futures_util::StreamExt;
use serde_json::json;
use sqlx::PgPool;
use tara_auth::{Auth, Jwt};
use tara_realtime::{Realtime, router};
use tower::ServiceExt;
use uuid::Uuid;

fn app(realtime: Realtime) -> Router {
    // These refusals need no database, so none is connected.
    let db = PgPool::connect_lazy("postgres://nobody@127.0.0.1:1/none").unwrap();
    let auth = Auth::new(
        db,
        reqwest::Client::new(),
        Jwt::fixed("test", jsonwebtoken::Algorithm::HS256, jsonwebtoken::DecodingKey::from_secret(b"unused")),
    );
    router(auth, realtime)
}

#[tokio::test]
async fn nobody_and_bad_tokens_may_not_listen() {
    for token in [None, Some("not-a-token")] {
        let mut request = Request::builder().uri("/v1/live");
        if let Some(token) = token {
            request = request.header(header::AUTHORIZATION, format!("Bearer {token}"));
        }
        let response = app(Realtime::off()).oneshot(request.body(Body::empty()).unwrap()).await.unwrap();
        assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
    }
}

#[tokio::test]
async fn off_means_nothing_to_listen_to() {
    let realtime = Realtime::off();
    assert!(!realtime.on());
    assert!(realtime.listen(Uuid::new_v4()).is_none());
    realtime.ping([Uuid::new_v4()], json!({}));
}

#[tokio::test]
async fn a_ping_reaches_only_its_own_account() {
    let url = std::env::var("TEST_REDIS_URL").unwrap_or_else(|_| "redis://127.0.0.1:6379".into());
    let realtime = Realtime::connect(&url).await;
    if !realtime.on() {
        return;
    }
    let (mine, other) = (Uuid::new_v4(), Uuid::new_v4());
    let (mut mine_hears, mut other_hears) = (Box::pin(realtime.listen(mine).unwrap()), Box::pin(realtime.listen(other).unwrap()));
    // The subscription may still be starting: send until it is heard.
    let heard = tokio::time::timeout(Duration::from_secs(5), async {
        loop {
            realtime.ping([mine], json!({"threadId": "t", "kind": "message"}));
            if let Ok(Some(ping)) = tokio::time::timeout(Duration::from_millis(300), mine_hears.next()).await {
                return ping;
            }
        }
    })
    .await
    .unwrap();
    assert_eq!(heard, json!({"threadId": "t", "kind": "message"}));
    assert!(tokio::time::timeout(Duration::from_millis(300), other_hears.next()).await.is_err());
}
