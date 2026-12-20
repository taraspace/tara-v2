//! The public audit takes a public https site and nothing else; a link that is not one is refused before anything is
//! counted or fetched (so these need no database). The limits are in `rules.rs` and the guest path in `tara-audit`.
use axum::{
    body::Body,
    http::{Request, StatusCode},
};
use tara_audit::Audit;
use tara_core::public_audit;
use tower::ServiceExt;

async fn post(method: &str, body: &str) -> StatusCode {
    let audit = Audit::new(sqlx::PgPool::connect_lazy("postgres://nobody@127.0.0.1:1/none").unwrap(), "test-salt");
    let request = Request::builder()
        .method(method)
        .uri("/v1/public/audit")
        .header("content-type", "application/json")
        .body(Body::from(body.to_owned()))
        .unwrap();
    public_audit::router(audit).oneshot(request).await.unwrap().status()
}

#[tokio::test]
async fn a_link_that_is_not_a_public_https_site_is_refused() {
    for url in [
        "http://example.com",
        "https://127.0.0.1",
        "https://localhost",
        "https://10.0.0.5/x",
        "https://user:pw@example.com",
        "https://example.com:8080",
        "ftp://example.com",
        "",
    ] {
        let body = serde_json::json!({ "url": url }).to_string();
        assert_eq!(post("POST", &body).await, StatusCode::BAD_REQUEST, "{url}");
    }
}

#[tokio::test]
async fn a_bad_body_or_method_is_refused() {
    assert!(post("POST", "{}").await.is_client_error());
    assert!(post("POST", r#"{"url":"https://example.com","extra":1}"#).await.is_client_error());
    assert!(post("POST", "not json").await.is_client_error());
    assert_eq!(post("GET", "").await, StatusCode::METHOD_NOT_ALLOWED);
}
