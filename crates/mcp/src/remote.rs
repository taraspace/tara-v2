//! An MCP client for a server the member named: streamable HTTP (one POST per message, JSON or event-stream
//! answers) and the older SSE transport (a long GET stream that names an endpoint to POST to, answers on the
//! stream). `Auto` tries HTTP first and falls back to SSE. One session per use, closed by dropping it.
use std::{
    collections::HashMap,
    sync::{
        Arc, Mutex,
        atomic::{AtomicU64, Ordering},
    },
    time::Duration,
};

use reqwest::{Client, Url, header::HeaderMap, redirect::Policy};
use serde_json::{Value, json};
use tokio::{sync::oneshot, task::JoinHandle, time::timeout};

use crate::safe;

const VERSION: &str = "2025-06-18";
/// What a refused sign-in says, so `Auto` knows a different transport will not help.
pub const REFUSED: &str = "the server refused the sign-in";
/// The same for a token that no longer works (401), which renewing may cure. A 403 is a good token that may not do this.
pub const ENDED: &str = "the server refused the sign-in (check the token or headers)";
const MAX_BODY: usize = 4 * 1024 * 1024;
const MAX_TEXT: usize = 40_000;
const STEP: Duration = Duration::from_secs(60);

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Transport {
    Auto,
    Http,
    Sse,
}

impl Transport {
    pub fn parse(text: &str) -> Option<Self> {
        match text {
            "auto" => Some(Self::Auto),
            "http" => Some(Self::Http),
            "sse" => Some(Self::Sse),
            _ => None,
        }
    }
}

type Pending = Arc<Mutex<HashMap<u64, oneshot::Sender<Value>>>>;

struct Sse {
    endpoint: Url,
    pending: Pending,
    reader: JoinHandle<()>,
}

enum Mode {
    Http { session: Option<String> },
    Sse(Sse),
}

pub struct Remote {
    client: Client,
    url: Url,
    headers: HeaderMap,
    next: AtomicU64,
    mode: Mode,
    /// How long a tool may take; every other step has `STEP`.
    wait: Duration,
}

impl Drop for Remote {
    fn drop(&mut self) {
        if let Mode::Sse(sse) = &self.mode {
            sse.reader.abort();
        }
    }
}

impl Remote {
    /// The same server, given this long for each tool call.
    pub fn waiting(mut self, wait: Duration) -> Self {
        self.wait = wait;
        self
    }

    fn limit(&self, method: &Value) -> Duration {
        if method == "tools/call" { self.wait } else { STEP }
    }

    pub async fn open(url: Url, headers: HeaderMap, transport: Transport, allow_local: bool) -> Result<Remote, String> {
        let addr = safe::resolve(&url, allow_local).await.map_err(|e| e.1)?;
        let mut builder = Client::builder()
            .user_agent("Tara")
            .redirect(Policy::none())
            .connect_timeout(Duration::from_secs(15));
        if let Some(host) = url.host_str() {
            builder = builder.resolve(host, addr);
        }
        let client = builder.build().map_err(|e| e.to_string())?;
        match transport {
            Transport::Http => Self::open_http(client, url, headers).await,
            Transport::Sse => Self::open_sse(client, url, headers).await,
            Transport::Auto => match Self::open_http(client.clone(), url.clone(), headers.clone()).await {
                Ok(remote) => Ok(remote),
                Err(first) if first.contains(REFUSED) => Err(first),
                Err(first) => Self::open_sse(client, url, headers)
                    .await
                    .map_err(|second| format!("{first}; the older SSE way also failed: {second}")),
            },
        }
    }

    async fn open_http(client: Client, url: Url, headers: HeaderMap) -> Result<Remote, String> {
        let mut remote = Remote {
            client,
            url,
            headers,
            next: AtomicU64::new(1),
            mode: Mode::Http { session: None },
            wait: STEP,
        };
        let (_, session) = remote.post_http(initialize(0)).await?;
        remote.mode = Mode::Http { session };
        let _ = remote.post_http(json!({"jsonrpc": "2.0", "method": "notifications/initialized"})).await;
        Ok(remote)
    }

    async fn open_sse(client: Client, url: Url, headers: HeaderMap) -> Result<Remote, String> {
        let response = client
            .get(url.clone())
            .headers(headers.clone())
            .header("accept", "text/event-stream")
            .send()
            .await
            .map_err(|e| format!("could not reach the server: {e}"))?;
        check(response.status())?;
        let pending: Pending = Arc::default();
        let (endpoint_tx, endpoint_rx) = oneshot::channel::<String>();
        let reader = tokio::spawn(read_events(response, pending.clone(), endpoint_tx));
        let endpoint = match timeout(Duration::from_secs(15), endpoint_rx).await {
            Ok(Ok(endpoint)) => endpoint,
            _ => {
                reader.abort();
                return Err("the server did not name an endpoint to send to".into());
            }
        };
        let endpoint = url.join(&endpoint).map_err(|_| "the server named a bad endpoint".to_string());
        let endpoint = match endpoint {
            Ok(e) if e.scheme() == url.scheme() && e.host_str() == url.host_str() && e.port_or_known_default() == url.port_or_known_default() => e,
            Ok(_) => {
                reader.abort();
                return Err("the server named an endpoint on another host".into());
            }
            Err(e) => {
                reader.abort();
                return Err(e);
            }
        };
        let remote = Remote {
            client,
            url,
            headers,
            next: AtomicU64::new(1),
            mode: Mode::Sse(Sse { endpoint, pending, reader }),
            wait: STEP,
        };
        remote.rpc_with("initialize", initialize_params(), 0).await?;
        remote.notify("notifications/initialized").await;
        Ok(remote)
    }

    /// One POST of the streamable HTTP transport: the answer for the request's id, and the session the server names.
    async fn post_http(&self, body: Value) -> Result<(Value, Option<String>), String> {
        let mut request = self
            .client
            .post(self.url.clone())
            .headers(self.headers.clone())
            .header("accept", "application/json, text/event-stream")
            .header("mcp-protocol-version", VERSION)
            .timeout(self.limit(&body["method"]))
            .json(&body);
        if let Mode::Http { session: Some(id) } = &self.mode {
            request = request.header("mcp-session-id", id);
        }
        let mut response = request.send().await.map_err(|e| format!("could not reach the server: {e}"))?;
        check(response.status())?;
        let session = response.headers().get("mcp-session-id").and_then(|v| v.to_str().ok()).map(str::to_owned);
        let stream = response
            .headers()
            .get("content-type")
            .and_then(|v| v.to_str().ok())
            .is_some_and(|t| t.contains("event-stream"));
        let mut bytes: Vec<u8> = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(|e| e.to_string())? {
            bytes.extend_from_slice(&chunk);
            if bytes.len() > MAX_BODY {
                return Err("the server's answer was too long".into());
            }
        }
        if body.get("id").is_none() {
            return Ok((Value::Null, session));
        }
        let text = String::from_utf8_lossy(&bytes).into_owned();
        let message = if stream {
            text.lines()
                .filter_map(|line| line.strip_prefix("data:"))
                .filter_map(|data| serde_json::from_str::<Value>(data.trim()).ok())
                .find(|m| m.get("id") == body.get("id"))
                .ok_or("the server sent no answer")?
        } else {
            serde_json::from_str(&text).map_err(|_| "the server sent something that is not JSON")?
        };
        Ok((result_of(message)?, session))
    }

    async fn rpc_with(&self, method: &str, params: Value, id: u64) -> Result<Value, String> {
        let body = json!({"jsonrpc": "2.0", "id": id, "method": method, "params": params});
        match &self.mode {
            Mode::Http { .. } => Ok(self.post_http(body).await?.0),
            Mode::Sse(sse) => {
                let (tx, rx) = oneshot::channel();
                sse.pending.lock().map_err(|_| "internal error")?.insert(id, tx);
                let sent = self
                    .client
                    .post(sse.endpoint.clone())
                    .headers(self.headers.clone())
                    .timeout(Duration::from_secs(30))
                    .json(&body)
                    .send()
                    .await;
                let done = match sent {
                    Ok(response) => check(response.status()),
                    Err(e) => Err(format!("could not reach the server: {e}")),
                };
                if let Err(e) = done {
                    sse.pending.lock().map_err(|_| "internal error")?.remove(&id);
                    return Err(e);
                }
                match timeout(self.limit(&body["method"]), rx).await {
                    Ok(Ok(message)) => result_of(message),
                    _ => {
                        sse.pending.lock().map_err(|_| "internal error")?.remove(&id);
                        Err("the server sent no answer in time".into())
                    }
                }
            }
        }
    }

    async fn notify(&self, method: &str) {
        let body = json!({"jsonrpc": "2.0", "method": method});
        if let Mode::Sse(sse) = &self.mode {
            let _ = self
                .client
                .post(sse.endpoint.clone())
                .headers(self.headers.clone())
                .timeout(Duration::from_secs(15))
                .json(&body)
                .send()
                .await;
        }
    }

    async fn rpc(&self, method: &str, params: Value) -> Result<Value, String> {
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        self.rpc_with(method, params, id).await
    }

    pub async fn tools(&self) -> Result<Vec<Value>, String> {
        let mut all = Vec::new();
        let mut cursor: Option<String> = None;
        for _ in 0..20 {
            let params = cursor.as_ref().map_or(json!({}), |c| json!({"cursor": c}));
            let page = self.rpc("tools/list", params).await?;
            all.extend(page["tools"].as_array().cloned().unwrap_or_default());
            cursor = page["nextCursor"].as_str().map(str::to_owned);
            if cursor.is_none() {
                break;
            }
        }
        Ok(all)
    }

    /// The tool's answer, with long text cut so a chat can hold it.
    pub async fn call(&self, tool: &str, arguments: Value) -> Result<Value, String> {
        let mut result = self.rpc("tools/call", json!({"name": tool, "arguments": arguments})).await?;
        if let Some(content) = result["content"].as_array_mut() {
            for piece in content {
                if let Some(text) = piece["text"].as_str().filter(|t| t.len() > MAX_TEXT) {
                    let cut: String = text.chars().take(MAX_TEXT).collect();
                    piece["text"] = json!(format!("{cut}\n[cut: the answer was longer]"));
                }
            }
        }
        Ok(result)
    }
}

fn initialize_params() -> Value {
    json!({"protocolVersion": VERSION, "capabilities": {}, "clientInfo": {"name": "Tara", "version": "2"}})
}

fn initialize(id: u64) -> Value {
    json!({"jsonrpc": "2.0", "id": id, "method": "initialize", "params": initialize_params()})
}

fn check(status: reqwest::StatusCode) -> Result<(), String> {
    if status == 401 {
        return Err(ENDED.into());
    }
    if status == 403 {
        return Err(format!("{REFUSED}: this account may not do that"));
    }
    if status == 504 || status == 408 {
        return Err(format!(
            "the server stopped waiting ({status}). What it was doing may still be going on there: look before doing it again"
        ));
    }
    if !status.is_success() {
        return Err(format!("the server answered {status}"));
    }
    Ok(())
}

fn result_of(message: Value) -> Result<Value, String> {
    if let Some(error) = message.get("error") {
        return Err(error["message"].as_str().unwrap_or("the server refused").to_owned());
    }
    Ok(message["result"].clone())
}

/// Reads the SSE stream: the `endpoint` event once, then JSON-RPC answers handed to whoever waits for their id.
async fn read_events(mut response: reqwest::Response, pending: Pending, endpoint: oneshot::Sender<String>) {
    let mut endpoint = Some(endpoint);
    let mut buffer: Vec<u8> = Vec::new();
    let (mut event, mut data) = (String::new(), String::new());
    while let Ok(Some(chunk)) = response.chunk().await {
        buffer.extend_from_slice(&chunk);
        if buffer.len() > MAX_BODY {
            return;
        }
        while let Some(end) = buffer.iter().position(|b| *b == b'\n') {
            let line: Vec<u8> = buffer.drain(..=end).collect();
            let line = String::from_utf8_lossy(&line);
            let line = line.trim_end_matches(['\r', '\n']);
            if line.is_empty() {
                if event == "endpoint" {
                    if let Some(tx) = endpoint.take() {
                        let _ = tx.send(data.trim().to_owned());
                    }
                } else if let Ok(message) = serde_json::from_str::<Value>(&data)
                    && let Some(id) = message["id"].as_u64()
                    && let Ok(mut waiting) = pending.lock()
                    && let Some(tx) = waiting.remove(&id)
                {
                    let _ = tx.send(message);
                }
                event.clear();
                data.clear();
            } else if let Some(value) = line.strip_prefix("event:") {
                event = value.trim().to_owned();
            } else if let Some(value) = line.strip_prefix("data:") {
                if !data.is_empty() {
                    data.push('\n');
                }
                data.push_str(value.strip_prefix(' ').unwrap_or(value));
            }
            if data.len() > MAX_BODY {
                return;
            }
        }
    }
}
