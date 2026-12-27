//! Who may send bytes into an upload. Needs `TEST_DATABASE_URL`.
use axum::{
    Router,
    body::{Body, to_bytes},
    http::{Request, StatusCode, header},
};
use serde_json::{Value, json};
use sqlx::PgPool;
use tara_attachments::{Attachments, router};
use tara_auth::{Algorithm, Auth, DecodingKey, EncodingKey, Header, Jwt, encode};
use tara_spaces::Storage;
use tower::ServiceExt;
use uuid::Uuid;

const SECRET: &[u8] = b"test-only-secret-test-only-secret";

async fn sign_in(db: &PgPool) -> (Uuid, String) {
    let (user, session) = (Uuid::new_v4(), Uuid::new_v4());
    sqlx::query("INSERT INTO public.\"user\" (id, name, email) VALUES ($1, 'Test', $2)")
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
    sqlx::query("INSERT INTO core.account (id) VALUES ($1) ON CONFLICT DO NOTHING")
        .bind(user)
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

async fn send(app: &Router, token: Option<&str>, method: &str, path: &str, body: Vec<u8>) -> (StatusCode, Value) {
    let mut request = Request::builder().method(method).uri(path).header(header::CONTENT_TYPE, "application/json");
    if let Some(token) = token {
        request = request.header(header::AUTHORIZATION, format!("Bearer {token}"));
    }
    let response = app.clone().oneshot(request.body(Body::from(body)).unwrap()).await.unwrap();
    let status = response.status();
    let body = to_bytes(response.into_body(), usize::MAX).await.unwrap();
    (status, serde_json::from_slice(&body).unwrap_or_default())
}

#[tokio::test]
async fn a_file_of_any_kind_is_sent_by_whoever_began_it_and_nobody_else() {
    let Some(db) = tara_db::testing::pool().await else { return };
    let jwt = Jwt::fixed("test", Algorithm::HS256, DecodingKey::from_secret(SECRET));
    let auth = Auth::new(db.clone(), reqwest::Client::new(), jwt);
    let folder = std::env::temp_dir().join(format!("tara-attach-{}", Uuid::new_v4()));
    let app = router(Attachments::new(db.clone(), auth, Storage::Folder(folder.clone())));
    let ((_, owner), (_, stranger)) = (sign_in(&db).await, sign_in(&db).await);
    let begin = json!({"name": "sensor.xyz", "size": 4}).to_string().into_bytes();
    assert_eq!(send(&app, None, "POST", "/v1/attachments", begin.clone()).await.0, StatusCode::UNAUTHORIZED);
    let (status, made) = send(&app, Some(&owner), "POST", "/v1/attachments", begin).await;
    assert_eq!(status, StatusCode::OK, "{made}");
    let path = format!("/v1/attachments/{}", made["id"].as_str().unwrap());
    let (data, done) = (format!("{path}/data"), format!("{path}/done"));
    let bytes = vec![0, 1, 2, 255];
    assert_eq!(send(&app, None, "PUT", &data, bytes.clone()).await.0, StatusCode::UNAUTHORIZED);
    assert_eq!(send(&app, Some(&stranger), "PUT", &data, bytes.clone()).await.0, StatusCode::NOT_FOUND);
    assert_eq!(send(&app, Some(&owner), "PUT", &data, vec![0; 5]).await.0, StatusCode::BAD_REQUEST);
    assert_eq!(send(&app, Some(&owner), "PUT", &data, bytes).await.0, StatusCode::NO_CONTENT);
    assert_eq!(send(&app, Some(&stranger), "POST", &done, Vec::new()).await.0, StatusCode::NOT_FOUND);
    assert_eq!(send(&app, Some(&owner), "POST", &done, Vec::new()).await.0, StatusCode::OK);
    // Its owner reads it back, whole or from the start; nobody else does.
    assert_eq!(send(&app, None, "GET", &data, Vec::new()).await.0, StatusCode::UNAUTHORIZED);
    assert_eq!(send(&app, Some(&stranger), "GET", &data, Vec::new()).await.0, StatusCode::NOT_FOUND);
    for (path, bytes) in [
        (data.clone(), vec![0, 1, 2, 255]),
        (format!("{data}?first=2"), vec![0, 1]),
        (format!("{data}?first=99"), vec![0, 1, 2, 255]),
    ] {
        let request = Request::get(path)
            .header(header::AUTHORIZATION, format!("Bearer {owner}"))
            .body(Body::empty())
            .unwrap();
        let response = app.clone().oneshot(request).await.unwrap();
        assert_eq!(response.headers()[header::CONTENT_DISPOSITION], "attachment");
        assert_eq!(to_bytes(response.into_body(), 100).await.unwrap(), bytes);
    }
    std::fs::remove_dir_all(folder).ok();
}
