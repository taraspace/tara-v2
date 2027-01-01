//! The reply as it is being written, fanned out to whoever is watching right now.
//!
//! Durability first: Redis Streams (`tara:turn:{id}`) are the replayable log, Postgres is the record.
//! Losing Redis loses only the typing effect. A failed write is logged and nothing else stops.
//!
//! Scale: one tailer per core copy reads every locally-watched turn in a single `XREAD BLOCK`
//! and forwards each entry to an in-memory `broadcast` channel for that turn. Watchers never open
//! their own Redis connections, so connections stay `O(1)` per copy no matter how many viewers.
//! A watcher that joins late or falls behind (`Lagged`) resyncs from the Redis log with `XRANGE`
//! and from Postgres for the terminal `end`, so no event needs process memory to be durable.
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
    time::Duration,
};

use futures_util::StreamExt;
use redis::{
    AsyncCommands, AsyncConnectionConfig,
    aio::{ConnectionManager, ConnectionManagerConfig, MultiplexedConnection},
    streams::{StreamRangeReply, StreamReadOptions, StreamReadReply},
};
use serde_json::{Value, json};
use tokio::{
    sync::{Notify, broadcast, mpsc},
    task::JoinHandle,
};
use uuid::Uuid;

/// A finished turn's pieces are kept this long for someone reconnecting.
const KEEP_SECONDS: i64 = 3600;
const MAX_EVENTS: usize = 20_000;
/// Most events read or written in one round trip.
const BATCH: usize = 500;
/// A Redis across the network answers well inside this; the default (half a second) is too tight for one.
const ANSWER_WITHIN: Duration = Duration::from_secs(3);
/// In-memory ring per turn. A slow watcher that falls this far behind resyncs from Redis.
const FANOUT: usize = 1024;
/// Short enough that a newly watched turn is picked up fast (TTFT), long enough to avoid a hot loop.
const TAIL_BLOCK_MS: usize = 500;
const TAIL_COUNT: usize = 500;
/// Where a copy says a reply is to stop, so the copy working on it looks at once.
const STOPS: &str = "tara:stop";

/// One turn watched on this copy: its fan-out, how many watch it, and where the tailer starts reading.
struct Watched {
    sender: broadcast::Sender<(String, String)>,
    watchers: usize,
    /// Set once the first watcher has read the log up to here; until then the tailer leaves the turn alone,
    /// so no piece written between that read and the tailer's first look is skipped.
    from: Option<String>,
}

struct Shared {
    turns: Mutex<HashMap<Uuid, Watched>>,
    notify: Notify,
    /// Replies asked to stop, for this copy's workers.
    stops: broadcast::Sender<Uuid>,
}

impl Default for Shared {
    fn default() -> Self {
        Self {
            turns: Mutex::default(),
            notify: Notify::new(),
            stops: broadcast::channel(FANOUT).0,
        }
    }
}

#[derive(Clone)]
pub struct Live {
    client: redis::Client,
    redis: ConnectionManager,
    /// `local` or `remote`, kept with each profile so runs on either can be compared.
    place: &'static str,
    shared: Arc<Shared>,
}

fn key(turn: Uuid) -> String {
    format!("tara:turn:{turn}")
}

fn parse_key(key: &str) -> Option<Uuid> {
    key.strip_prefix("tara:turn:")?.parse().ok()
}

/// When Redis wrote an event, from its id (`<ms>-<n>`).
pub(crate) fn written_at(id: &str) -> Option<u64> {
    id.split('-').next()?.parse().ok()
}

/// True when stream id `id` comes after `after` (`"0"` means the start).
pub(crate) fn is_new(id: &str, after: &str) -> bool {
    if after == "0" || after.is_empty() {
        return true;
    }
    if id == after {
        return false;
    }
    let parse = |s: &str| -> Option<(u64, u64)> {
        let (ms, seq) = s.split_once('-')?;
        Some((ms.parse().ok()?, seq.parse().ok()?))
    };
    match (parse(id), parse(after)) {
        (Some(a), Some(b)) => a > b,
        _ => id > after,
    }
}

fn entries(ids: Vec<redis::streams::StreamId>) -> Vec<(String, String)> {
    ids.into_iter()
        .filter_map(|entry| {
            let event = entry.get::<String>("e")?;
            Some((entry.id, event))
        })
        .collect()
}

impl Live {
    pub async fn connect(url: &str) -> Result<Self, String> {
        let client = redis::Client::open(url).map_err(|error| error.to_string())?;
        let config = ConnectionManagerConfig::new().set_response_timeout(Some(ANSWER_WITHIN));
        let redis = ConnectionManager::new_with_config(client.clone(), config)
            .await
            .map_err(|error| error.to_string())?;
        let host = client.get_connection_info().addr().to_string();
        let place = if host.contains("127.0.0.1") || host.contains("localhost") || host.contains("[::1]") {
            "local"
        } else {
            "remote"
        };
        let live = Self {
            client,
            redis,
            place,
            shared: Arc::new(Shared::default()),
        };
        tokio::spawn(tail_loop(live.clone()));
        tokio::spawn(stop_loop(live.clone()));
        Ok(live)
    }

    /// Replies asked to stop from now on. Only a nudge to look: whether one is stopped is what the database says.
    pub(crate) fn stops(&self) -> broadcast::Receiver<Uuid> {
        self.shared.stops.subscribe()
    }

    /// Tells every copy that `turn` was asked to stop. A copy that misses it learns at its next heartbeat.
    pub(crate) async fn stop(&self, turn: Uuid) {
        let _ = self.shared.stops.send(turn);
        let mut redis = self.redis.clone();
        if let Err(error) = redis.publish::<_, _, ()>(STOPS, turn.to_string()).await {
            tracing::warn!(%error, %turn, "could not pass a stop on");
        }
    }

    pub(crate) fn place(&self) -> &'static str {
        self.place
    }

    fn turns(&self) -> std::sync::MutexGuard<'_, HashMap<Uuid, Watched>> {
        self.shared.turns.lock().unwrap_or_else(|p| p.into_inner())
    }

    /// Joins the live fan-out for a turn. History is not included: read the log, then call `follow_from`.
    /// Every `subscribe` needs one `unsubscribe`.
    pub(crate) fn subscribe(&self, turn: Uuid) -> broadcast::Receiver<(String, String)> {
        let mut turns = self.turns();
        let watched = turns.entry(turn).or_insert_with(|| Watched {
            sender: broadcast::channel(FANOUT).0,
            watchers: 0,
            from: None,
        });
        watched.watchers += 1;
        watched.sender.subscribe()
    }

    /// The log has been read up to `after`: the tailer may start there. Later calls change nothing,
    /// since a tailer already past `after` forwarded nothing this watcher's read did not have.
    pub(crate) fn follow_from(&self, turn: Uuid, after: &str) {
        if let Some(watched) = self.turns().get_mut(&turn).filter(|watched| watched.from.is_none()) {
            watched.from = Some(after.to_owned());
            self.shared.notify.notify_one();
        }
    }

    pub(crate) fn unsubscribe(&self, turn: Uuid) {
        let mut turns = self.turns();
        if let Some(watched) = turns.get_mut(&turn) {
            watched.watchers = watched.watchers.saturating_sub(1);
            if watched.watchers == 0 {
                turns.remove(&turn);
            }
        }
    }

    fn forward(&self, turn: Uuid, id: &str, data: &str) {
        // No receivers or a full ring is fine: late joiners and lagged watchers resync from Redis.
        if let Some(watched) = self.turns().get(&turn) {
            let _ = watched.sender.send((id.to_owned(), data.to_owned()));
        }
    }

    async fn blocking_reader(&self, longest_wait: Duration) -> redis::RedisResult<MultiplexedConnection> {
        let config = AsyncConnectionConfig::new().set_response_timeout(Some(longest_wait + ANSWER_WITHIN));
        self.client.get_multiplexed_async_connection_with_config(&config).await
    }

    /// Starts sending one run's events. [`Publisher::finish`] waits until all of them are written.
    pub(crate) fn publisher(&self, turn: Uuid) -> Publisher {
        let (sender, mut queue) = mpsc::unbounded_channel::<String>();
        let live = self.clone();
        let task = tokio::spawn(async move {
            let mut pushes = Pushes::default();
            let mut batch = Vec::new();
            while queue.recv_many(&mut batch, BATCH).await > 0 {
                let started = std::time::Instant::now();
                live.write(turn, &batch).await;
                pushes.count(batch.len(), started.elapsed());
                batch.clear();
            }
            pushes
        });
        Publisher { sender, task }
    }

    async fn write(&self, turn: Uuid, events: &[String]) {
        let mut redis = self.redis.clone();
        let mut pipe = redis::pipe();
        for event in events {
            pipe.cmd("XADD")
                .arg(key(turn))
                .arg("MAXLEN")
                .arg("~")
                .arg(MAX_EVENTS)
                .arg("*")
                .arg("e")
                .arg(event)
                .ignore();
        }
        pipe.expire(key(turn), KEEP_SECONDS).ignore();
        let result: redis::RedisResult<()> = pipe.query_async(&mut redis).await;
        if let Err(error) = result {
            tracing::warn!(%error, %turn, events = events.len(), "could not publish reply pieces");
        }
    }

    /// Events after the id `after` (`0` for the start), oldest first, as `(id, json)`. Does not wait.
    pub(crate) async fn read(&self, turn: Uuid, after: &str) -> redis::RedisResult<Vec<(String, String)>> {
        let mut redis = self.redis.clone();
        let reply: StreamRangeReply = redis.xrange_count(key(turn), format!("({after}"), "+", BATCH).await?;
        Ok(entries(reply.ids))
    }
}

/// One subscription per copy for stops asked of other copies; reconnects when it drops.
async fn stop_loop(live: Live) {
    loop {
        match live.client.get_async_pubsub().await {
            Ok(mut pubsub) => match pubsub.subscribe(STOPS).await {
                Ok(()) => {
                    let mut messages = pubsub.on_message();
                    while let Some(message) = messages.next().await {
                        if let Some(turn) = message.get_payload::<String>().ok().and_then(|text| text.parse().ok()) {
                            let _ = live.shared.stops.send(turn);
                        }
                    }
                }
                Err(error) => tracing::warn!(%error, "cannot listen for stops"),
            },
            Err(error) => tracing::warn!(%error, "cannot listen for stops"),
        }
        tokio::time::sleep(Duration::from_secs(1)).await;
    }
}

/// One tailer per copy: the only blocking Redis reader. Watchers fan out from memory.
async fn tail_loop(live: Live) {
    let mut cursors: HashMap<Uuid, String> = HashMap::new();
    let mut conn: Option<MultiplexedConnection> = None;
    loop {
        let watched: Vec<(Uuid, String)> = live.turns().iter().filter_map(|(turn, watched)| Some((*turn, watched.from.clone()?))).collect();
        cursors.retain(|turn, _| watched.iter().any(|(other, _)| other == turn));
        for (turn, from) in &watched {
            // XREAD reads after an id; "0" (from the start) is a valid one.
            cursors.entry(*turn).or_insert_with(|| from.clone());
        }
        let watched: Vec<Uuid> = watched.into_iter().map(|(turn, _)| turn).collect();
        if watched.is_empty() {
            tokio::select! {
                _ = live.shared.notify.notified() => continue,
                _ = tokio::time::sleep(Duration::from_millis(500)) => continue,
            }
        }
        if conn.is_none() {
            match live.blocking_reader(Duration::from_millis(TAIL_BLOCK_MS as u64)).await {
                Ok(c) => conn = Some(c),
                Err(error) => {
                    tracing::warn!(%error, "tail reader unavailable; watchers fall back to polling");
                    tokio::time::sleep(Duration::from_millis(500)).await;
                    continue;
                }
            }
        }
        let mut turns: Vec<Uuid> = watched;
        turns.sort();
        let keys: Vec<String> = turns.iter().map(|turn| key(*turn)).collect();
        let ids: Vec<String> = turns.iter().map(|turn| cursors.get(turn).cloned().unwrap_or_else(|| "0".into())).collect();
        let options = StreamReadOptions::default().block(TAIL_BLOCK_MS).count(TAIL_COUNT);
        let reader = conn.as_mut().expect("connected");
        // Never select-cancel a blocking XREAD: dropping it mid-flight corrupts the multiplexed
        // connection. The short block above re-snapshots watched turns fast enough for TTFT,
        // and watchers also XRANGE-poll aggressively for their first seconds.
        let reply: redis::RedisResult<Option<StreamReadReply>> = reader.xread_options(&keys, &ids, &options).await.map(Some);
        match reply {
            Ok(Some(reply)) => {
                for stream in reply.keys {
                    let Some(turn) = parse_key(&stream.key) else { continue };
                    let mut last: Option<String> = None;
                    for entry in stream.ids {
                        if let Some(data) = entry.get::<String>("e") {
                            live.forward(turn, &entry.id, &data);
                            last = Some(entry.id);
                        }
                    }
                    if let Some(id) = last {
                        cursors.insert(turn, id);
                    }
                }
            }
            Ok(None) => {}
            Err(error) => {
                // Redis Cluster rejects multi-key reads across slots; watchers keep polling via XRANGE.
                tracing::warn!(%error, "tail XREAD failed; watchers fall back to polling until it returns");
                conn = None;
                tokio::time::sleep(Duration::from_millis(200)).await;
            }
        }
    }
}

/// One run's events on their way to Redis.
pub(crate) struct Publisher {
    sender: mpsc::UnboundedSender<String>,
    task: JoinHandle<Pushes>,
}

impl Publisher {
    /// Queues an event and returns at once.
    pub(crate) fn say(&self, event: &Value) {
        let _ = self.sender.send(event.to_string());
    }

    /// Waits for every queued event to be written, and says how writing went.
    pub(crate) async fn finish(self) -> Pushes {
        drop(self.sender);
        self.task.await.unwrap_or_default()
    }
}

/// How writing one run's events went.
#[derive(Default, Clone, Copy)]
pub(crate) struct Pushes {
    events: usize,
    batches: usize,
    ms: u64,
    max_ms: u64,
}

impl Pushes {
    fn count(&mut self, events: usize, took: Duration) {
        let ms = took.as_millis() as u64;
        self.events += events;
        self.batches += 1;
        self.ms += ms;
        self.max_ms = self.max_ms.max(ms);
    }

    pub(crate) fn json(&self) -> Value {
        json!({"events": self.events, "batches": self.batches, "ms": self.ms, "max_ms": self.max_ms})
    }
}
