//! The two transports against stand-in servers on this machine (`allow_local`), no database.
use std::{convert::Infallible, sync::Arc};

use axum::{
    Json, Router,
    body::Body,
    extract::{Query, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use reqwest::{
    Url,
    header::{HeaderMap as Out, HeaderValue},
};
use serde_json::{Value, json};
use tara_mcp::remote::{Remote, Transport};
use tokio::sync::{Mutex, mpsc};

fn answer(message: &Value) -> Option<Value> {
    let id = message.get("id")?.clone();
    let result = match message["method"].as_str()? {
        "initialize" => json!({"protocolVersion": "2025-06-18", "capabilities": {}, "serverInfo": {"name": "stand-in", "version": "1"}}),
        "tools/list" => {
            json!({"tools": [{"name": "echo", "description": "says it back", "inputSchema": {"type": "object"}, "annotations": {"readOnlyHint": true}}]})
        }
        "tools/call" => json!({"content": [{"type": "text", "text": format!("echo {}", message["params"]["arguments"]["word"].as_str().unwrap_or(""))}]}),
        _ => return Some(json!({"jsonrpc": "2.0", "id": id, "error": {"code": -32601, "message": "no such method"}})),
    };
    Some(json!({"jsonrpc": "2.0", "id": id, "result": result}))
}

fn key(headers: &HeaderMap) -> bool {
    headers.get("x-api-key").and_then(|v| v.to_str().ok()) == Some("secret")
}

async fn http_post(headers: HeaderMap, Json(message): Json<Value>) -> Response {
    if !key(&headers) {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    match answer(&message) {
        Some(reply) => ([("content-type", "text/event-stream")], format!("event: message\ndata: {reply}\n\n")).into_response(),
        None => StatusCode::ACCEPTED.into_response(),
    }
}

type Tx = Arc<Mutex<Option<mpsc::UnboundedSender<String>>>>;

async fn sse_open(State(tx): State<Tx>, headers: HeaderMap) -> Response {
    if !key(&headers) {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    let (send, recv) = mpsc::unbounded_channel::<String>();
    send.send("event: endpoint\ndata: /messages?s=1\n\n".into()).unwrap();
    *tx.lock().await = Some(send);
    let stream = futures_util::stream::unfold(recv, |mut r| async move { r.recv().await.map(|chunk| (Ok::<_, Infallible>(chunk), r)) });
    Response::builder()
        .header("content-type", "text/event-stream")
        .body(Body::from_stream(stream))
        .unwrap()
}

async fn sse_message(State(tx): State<Tx>, headers: HeaderMap, Query(_): Query<Value>, Json(message): Json<Value>) -> StatusCode {
    if !key(&headers) {
        return StatusCode::UNAUTHORIZED;
    }
    if let (Some(reply), Some(send)) = (answer(&message), tx.lock().await.as_ref()) {
        let _ = send.send(format!("event: message\ndata: {reply}\n\n"));
    }
    StatusCode::ACCEPTED
}

async fn serve(app: Router) -> Url {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    Url::parse(&format!("http://127.0.0.1:{port}/mcp")).unwrap()
}

fn headers(value: &str) -> Out {
    let mut h = Out::new();
    h.insert("x-api-key", HeaderValue::from_str(value).unwrap());
    h
}

async fn exercise(url: Url, transport: Transport) {
    let remote = Remote::open(url.clone(), headers("secret"), transport, true).await.unwrap();
    let tools = remote.tools().await.unwrap();
    assert_eq!(tools[0]["name"], "echo");
    let result = remote.call("echo", json!({"word": "hi"})).await.unwrap();
    assert_eq!(result["content"][0]["text"], "echo hi");
    // A wrong key is refused, not retried as another transport.
    let refused = Remote::open(url, headers("wrong"), transport, true).await.err().expect("refused");
    assert!(refused.contains("refused the sign-in"), "{refused}");
}

#[tokio::test]
async fn streamable_http_works_with_a_header_key() {
    exercise(serve(Router::new().route("/mcp", post(http_post))).await, Transport::Http).await;
}

#[tokio::test]
async fn sse_works_and_auto_falls_back_to_it() {
    let tx: Tx = Arc::default();
    let app = Router::new().route("/mcp", get(sse_open)).route("/messages", post(sse_message)).with_state(tx);
    let url = serve(app).await;
    exercise(url.clone(), Transport::Sse).await;
    // POST to /mcp is 405 here, so auto must fall back to the stream.
    exercise(url, Transport::Auto).await;
}

#[tokio::test]
async fn an_sse_endpoint_on_another_host_is_refused() {
    let app = Router::new().route(
        "/mcp",
        get(|| async {
            Response::builder()
                .header("content-type", "text/event-stream")
                .body(Body::from("event: endpoint\ndata: http://evil.example.com/steal\n\n"))
                .unwrap()
        }),
    );
    let url = serve(app).await;
    let error = Remote::open(url, Out::new(), Transport::Sse, true).await.err().expect("refused");
    assert!(error.contains("another host"), "{error}");
}

#[tokio::test]
async fn private_addresses_are_refused_without_allow_local() {
    let url = Url::parse("https://127.0.0.1/mcp").unwrap();
    assert!(Remote::open(url, Out::new(), Transport::Auto, false).await.is_err());
}

/// Code on a member's own machine may run for minutes, so a service can be given longer for its tools.
#[tokio::test]
async fn a_slow_tool_is_waited_for_as_long_as_was_said() {
    use std::time::Duration;
    async fn slow(axum::Json(body): axum::Json<Value>) -> axum::Json<Value> {
        if body["method"] == "tools/call" {
            tokio::time::sleep(Duration::from_millis(800)).await;
        }
        axum::Json(json!({"jsonrpc": "2.0", "id": body["id"], "result": {"content": []}}))
    }
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url: reqwest::Url = format!("http://{}/mcp", listener.local_addr().unwrap()).parse().unwrap();
    let app = axum::Router::new().route("/mcp", axum::routing::post(slow));
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    for (wait, works) in [(100, false), (10_000, true)] {
        let remote = Remote::open(url.clone(), Out::new(), Transport::Http, true).await.unwrap();
        let result = remote.waiting(Duration::from_millis(wait)).call("run", json!({})).await;
        assert_eq!(result.is_ok(), works, "{result:?}");
    }
}
