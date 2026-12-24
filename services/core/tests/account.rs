//! Who may read a person's own usage and balance: only a signed-in person or a Taraspace key. These checks stop
//! before any database call, so they run without one.
use axum::{
    body::Body,
    http::{Request, StatusCode},
};
use sqlx::postgres::PgPoolOptions;
use tara_auth::{Auth, Jwt};
use tara_core::account::{Account, router};
use tower::ServiceExt;

fn account() -> Account {
    // Never connected: a request with no credentials is turned away before the database is asked anything.
    let db = PgPoolOptions::new().connect_lazy("postgres://nobody@127.0.0.1:1/none").unwrap();
    let auth = Auth::new(db.clone(), reqwest::Client::new(), Jwt::remote("http://127.0.0.1:1/jwks".into()));
    Account { db, auth }
}

#[tokio::test]
async fn usage_and_wallet_need_a_sign_in() {
    for path in ["/v1/usage", "/v1/usage?days=30", "/v1/usage/requests", "/v1/wallet"] {
        let response = router(account()).oneshot(Request::get(path).body(Body::empty()).unwrap()).await.unwrap();
        assert_eq!(response.status(), StatusCode::UNAUTHORIZED, "{path}");
    }
}
