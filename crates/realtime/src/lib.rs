//! Live pings between members, on our own Redis. A ping says only that something changed; the screen then reads
//! it through the core, so nothing private travels this way. Every core copy publishes to one Redis channel and
//! holds one subscription, fans pings out in memory, and `GET /v1/live` hands each signed-in account only its own
//! as server-sent events. No outside service.
#![forbid(unsafe_code)]

use std::{convert::Infallible, time::Duration};

use axum::{
    Router,
    extract::State,
    http::{HeaderMap, header::CACHE_CONTROL},
    response::{
        IntoResponse,
        sse::{Event, KeepAlive, Sse},
    },
    routing::get,
};
use futures_util::StreamExt;
use redis::aio::ConnectionManager;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tara_auth::Auth;
use tara_db::{Error, Result, StatusCode};
use tokio::sync::broadcast;
use uuid::Uuid;

const CHANNEL: &str = "tara:live";
const RETRY: Duration = Duration::from_secs(5);

#[derive(Serialize, Deserialize)]
struct Ping {
    account: Uuid,
    payload: Value,
}

#[derive(Clone)]
pub struct Realtime(Option<Inner>);

#[derive(Clone)]
struct Inner {
    publish: ConnectionManager,
    heard: broadcast::Sender<(Uuid, Value)>,
}

impl Realtime {
    /// Nothing is sent and screens are told there is nothing to listen to.
    pub fn off() -> Self {
        Self(None)
    }

    /// On with a Redis address. A Redis that cannot be reached leaves live updates off (screens still reload when
    /// looked at).
    pub async fn connect(url: &str) -> Self {
        let client = match redis::Client::open(url) {
            Ok(client) => client,
            Err(error) => return Self::failed(error),
        };
        let publish = match ConnectionManager::new(client.clone()).await {
            Ok(connection) => connection,
            Err(error) => return Self::failed(error),
        };
        let (heard, _) = broadcast::channel(1024);
        tokio::spawn(subscribe(client, heard.clone()));
        Self(Some(Inner { publish, heard }))
    }

    fn failed(error: redis::RedisError) -> Self {
        tracing::error!(%error, "live updates are off: Redis is not reachable");
        Self::off()
    }

    pub fn on(&self) -> bool {
        self.0.is_some()
    }

    /// Tells these accounts' open screens that something changed. It returns at once, and a ping that cannot be
    /// sent is only logged: what happened has happened, and screens also reload when looked at again.
    pub fn ping(&self, accounts: impl IntoIterator<Item = Uuid>, payload: Value) {
        let Some(inner) = &self.0 else { return };
        for account in accounts {
            let Ok(text) = serde_json::to_string(&Ping {
                account,
                payload: payload.clone(),
            }) else {
                continue;
            };
            let mut connection = inner.publish.clone();
            tokio::spawn(async move {
                if let Err(error) = redis::cmd("PUBLISH").arg(CHANNEL).arg(text).query_async::<i64>(&mut connection).await {
                    tracing::warn!(%error, "a live ping was not sent");
                }
            });
        }
    }

    /// Pings for one account, from now on. None while live updates are off.
    pub fn listen(&self, account: Uuid) -> Option<impl futures_util::Stream<Item = Value> + use<>> {
        let inner = self.0.as_ref()?;
        Some(futures_util::stream::unfold(
            (inner.heard.subscribe(), account),
            |(mut rx, account)| async move {
                loop {
                    match rx.recv().await {
                        Ok((who, payload)) if who == account => return Some((payload, (rx, account))),
                        Ok(_) => {}
                        // Missed some: say so, the screen reads the latest.
                        Err(broadcast::error::RecvError::Lagged(_)) => return Some((json!({"kind": "lagged"}), (rx, account))),
                        Err(_) => return None,
                    }
                }
            },
        ))
    }
}

/// One subscription per core copy; reconnects when the connection drops.
async fn subscribe(client: redis::Client, heard: broadcast::Sender<(Uuid, Value)>) {
    loop {
        match client.get_async_pubsub().await {
            Ok(mut pubsub) => {
                if pubsub.subscribe(CHANNEL).await.is_ok() {
                    let mut messages = pubsub.on_message();
                    while let Some(message) = messages.next().await {
                        if let Ok(text) = message.get_payload::<String>()
                            && let Ok(ping) = serde_json::from_str::<Ping>(&text)
                        {
                            let _ = heard.send((ping.account, ping.payload));
                        }
                    }
                }
            }
            Err(error) => tracing::warn!(%error, "cannot listen for live pings"),
        }
        tokio::time::sleep(RETRY).await;
    }
}

#[derive(Clone)]
struct Routes {
    auth: Auth,
    realtime: Realtime,
}

/// `GET /v1/live`: sessions, Taraspace keys or Gateway keys (`orbits.live`), and only ever their own pings, as
/// server-sent `ping` events. It is not an app action. 503 while live updates are off.
pub fn router(auth: Auth, realtime: Realtime) -> Router {
    Router::new().route("/v1/live", get(live)).with_state(Routes { auth, realtime })
}

async fn live(State(routes): State<Routes>, headers: HeaderMap) -> Result<impl IntoResponse> {
    let user = routes.auth.gateway_scoped(&headers, Some(tara_auth::SCOPE_ORBITS_LIVE)).await?;
    let Some(pings) = routes.realtime.listen(user.id) else {
        return Err(Error(StatusCode::SERVICE_UNAVAILABLE, "Live updates are off".into()));
    };
    let events = pings.map(|payload| Ok::<_, Infallible>(Event::default().event("ping").data(payload.to_string())));
    Ok((
        [(CACHE_CONTROL, "no-cache, no-transform")],
        Sse::new(events).keep_alive(KeepAlive::new().interval(Duration::from_secs(15))),
    ))
}
