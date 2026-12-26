//! Discovery, registration and the token call against a stand-in authorization server on this machine.
use axum::{
    Form, Json, Router,
    routing::{get, post},
};
use reqwest::Url;
use serde_json::{Value, json};
use std::collections::HashMap;
use tara_mcp::oauth;

async fn serve(app: Router) -> String {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    base
}

async fn token(Form(form): Form<HashMap<String, String>>) -> (axum::http::StatusCode, Json<Value>) {
    let ok = form.get("code").map(String::as_str) == Some("good") && form.get("code_verifier").is_some_and(|v| !v.is_empty());
    if ok || form.get("refresh_token").map(String::as_str) == Some("r1") {
        (
            axum::http::StatusCode::OK,
            Json(json!({"access_token": "a1", "refresh_token": "r2", "expires_in": 3600})),
        )
    } else {
        (
            axum::http::StatusCode::BAD_REQUEST,
            Json(json!({"error": "invalid_grant", "error_description": "bad code"})),
        )
    }
}

#[tokio::test]
async fn finds_registers_and_exchanges() {
    // The base address is known only once the listener is bound, so the metadata is built from a shared cell.
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let b = base.clone();
    let b2 = base.clone();
    let app = Router::new()
        .route("/.well-known/oauth-protected-resource", get(move || { let b = b.clone(); async move { Json(json!({"resource": format!("{b}/mcp"), "authorization_servers": [b], "scopes_supported": ["read"]})) } }))
        .route("/.well-known/oauth-authorization-server", get(move || { let b = b2.clone(); async move { Json(json!({"authorization_endpoint": format!("{b}/authorize"), "token_endpoint": format!("{b}/token"), "registration_endpoint": format!("{b}/register")})) } }))
        .route("/register", post(|Json(body): Json<Value>| async move { Json(json!({"client_id": "client-1", "echo": body["redirect_uris"]})) }))
        .route("/token", post(token));
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });

    let mcp = Url::parse(&format!("{base}/mcp")).unwrap();
    let meta = oauth::discover(&mcp, true).await.unwrap();
    assert_eq!(meta.authorize, format!("{base}/authorize"));
    assert_eq!(meta.scope.as_deref(), Some("read"));
    assert_eq!(meta.resource, format!("{base}/mcp"));

    let client = oauth::register(meta.registration.as_deref().unwrap(), "https://tara.test/cb", meta.method, true)
        .await
        .unwrap();
    assert_eq!((client.id.as_str(), client.secret), ("client-1", None));

    let got = oauth::token_call(
        &meta.token,
        &[("grant_type", "authorization_code"), ("code", "good"), ("code_verifier", "v")],
        true,
    )
    .await
    .unwrap();
    assert_eq!((got.access.as_str(), got.refresh.as_deref()), ("a1", Some("r2")));
    assert!(got.expires_at > 0);
    let refreshed = oauth::token_call(&meta.token, &[("grant_type", "refresh_token"), ("refresh_token", "r1")], true)
        .await
        .unwrap();
    assert_eq!(refreshed.access, "a1");

    let refused = oauth::token_call(&meta.token, &[("code", "bad")], true).await.err().unwrap();
    assert!(matches!(&refused, oauth::TokenError::Refused(why) if why.contains("bad code")), "{refused:?}");
    // Nothing answers there: the sign-in may still be good.
    let away = oauth::token_call(&format!("{base}/nowhere"), &[], true).await.err().unwrap();
    assert!(matches!(away, oauth::TokenError::Later(_)), "{away:?}");
}

#[tokio::test]
async fn private_sign_in_servers_are_refused_without_allow_local() {
    let base = serve(Router::new()).await;
    let mcp = Url::parse(&format!("{base}/mcp")).unwrap();
    assert!(oauth::discover(&mcp, false).await.is_err());
    assert!(
        oauth::register(&format!("{base}/register"), "https://tara.test/cb", "none", false)
            .await
            .is_err()
    );
    assert!(oauth::token_call(&format!("{base}/token"), &[], false).await.is_err());
}
