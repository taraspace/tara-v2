//! The one-time welcome gift: a new person gets it by signing in, once, and nobody else does.
use axum::http::{HeaderMap, StatusCode, header};
use serde_json::json;
use sqlx::PgPool;
use tara_auth::{Algorithm, Auth, DecodingKey, EncodingKey, Header, Jwt, encode};
use tara_wallet::{SIGNUP_GIFT, SIGNUP_KEY, balance};
use uuid::Uuid;

const SECRET: &[u8] = b"signup-test";

fn auth(db: &PgPool) -> Auth {
    let jwt = Jwt::fixed("test", Algorithm::HS256, DecodingKey::from_secret(SECRET));
    Auth::new(db.clone(), reqwest::Client::new(), jwt)
}

/// Someone who signed up with the auth service and has not called the core yet.
async fn signed_up(db: &PgPool) -> (Uuid, HeaderMap) {
    let (id, session) = (Uuid::new_v4(), Uuid::new_v4());
    sqlx::query("INSERT INTO public.\"user\" (id, name, email) VALUES ($1, 'New', $2)")
        .bind(id)
        .bind(format!("{id}@test"))
        .execute(db)
        .await
        .unwrap();
    sqlx::query("INSERT INTO public.\"session\" (id, user_id, token, expires_at) VALUES ($1, $2, $3, now() + interval '1 day')")
        .bind(session)
        .bind(id)
        .bind(session.to_string())
        .execute(db)
        .await
        .unwrap();
    (id, bearer(id, session))
}

fn bearer(user: Uuid, session: Uuid) -> HeaderMap {
    let exp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_secs() + 600;
    let claims = json!({"iss": "tara", "aud": "tara-core", "sub": user, "sid": session, "exp": exp});
    let head = Header {
        kid: Some("test".into()),
        ..Header::new(Algorithm::HS256)
    };
    let token = encode(&head, &claims, &EncodingKey::from_secret(SECRET)).unwrap();
    HeaderMap::from_iter([(header::AUTHORIZATION, format!("Bearer {token}").parse().unwrap())])
}

async fn gifts(db: &PgPool, id: Uuid) -> i64 {
    sqlx::query_scalar("SELECT count(*) FROM core.operation WHERE account_id = $1 AND idempotency_key = $2 AND status = 'granted'")
        .bind(id)
        .bind(SIGNUP_KEY)
        .fetch_one(db)
        .await
        .unwrap()
}

#[tokio::test]
async fn a_new_person_gets_the_gift_once() {
    let Some(db) = tara_db::testing::pool().await else { return };
    let auth = auth(&db);
    let (id, headers) = signed_up(&db).await;
    // An app opens with several requests at once.
    let (a, b, c) = tokio::join!(auth.session(&headers), auth.session(&headers), auth.session(&headers));
    assert!(a.is_ok() && b.is_ok() && c.is_ok());
    auth.session(&headers).await.unwrap();
    assert_eq!(SIGNUP_GIFT, 30_000, "$30");
    assert_eq!(balance(&db, id).await.unwrap().paid, SIGNUP_GIFT);
    assert_eq!(gifts(&db, id).await, 1);
}

#[tokio::test]
async fn a_member_from_before_gets_nothing() {
    let Some(db) = tara_db::testing::pool().await else { return };
    let (id, headers) = signed_up(&db).await;
    sqlx::query("INSERT INTO core.account (id) VALUES ($1)").bind(id).execute(&db).await.unwrap();
    auth(&db).session(&headers).await.unwrap();
    assert_eq!(balance(&db, id).await.unwrap().paid, 0);
}

#[tokio::test]
async fn a_token_without_a_live_session_gets_nothing() {
    let Some(db) = tara_db::testing::pool().await else { return };
    let (id, _) = signed_up(&db).await;
    let refused = auth(&db).session(&bearer(id, Uuid::new_v4())).await.unwrap_err();
    assert_eq!(refused.0, StatusCode::UNAUTHORIZED);
    assert_eq!(gifts(&db, id).await, 0);
}
