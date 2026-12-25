//! Recommendations: customers send items and their end-users' events, and ask for ranked lists.
//!
//! - Items are embedded once (`titan-embed-text-v2`, 256 dimensions) through the normal embeddings route, so
//!   the embedding is billed there at the model price x 1.15. Only the vector and metadata are stored, never
//!   the text.
//! - `for-user` blends content similarity to the user's taste vector (0.6), collaborative co-occurrence
//!   (0.3) and popularity (0.1). Exact search over the account's vectors; no index, hence the caps.
//! - Fees are in hundredths of a millicredit, accumulated per account and charged in whole millicredits
//!   through the ledger (same idea as Email). Prices are in `PRICES`.
//! - Never logged: item text, metadata, events.
use super::*;
use axum::extract::Query;
use std::collections::HashSet;

pub const MODEL: &str = "titan-embed-text-v2";
pub const DIMS: usize = 256;
pub const MAX_ITEMS: i64 = 5_000;
pub const MAX_EVENTS: i64 = 200_000;
const MAX_TEXT: usize = 8_000;
const MAX_BATCH_ITEMS: usize = 50;
const MAX_BATCH_EVENTS: usize = 500;
const MAX_RESULTS: usize = 50;
const MAX_METADATA: usize = 2_000;
const MAX_FILTER: usize = 500;
const HALF_LIFE_DAYS: f64 = 14.0;

/// Fees in hundredths of a millicredit (1 cmc = $0.00001).
pub struct Prices {
    pub item: i64,
    pub event: i64,
    pub query: i64,
}
pub const PRICES: Prices = Prices { item: 5, event: 1, query: 25 };

// ---------- pure parts ----------

fn encode(v: &[f32]) -> Vec<u8> {
    v.iter().flat_map(|f| f.to_le_bytes()).collect()
}
fn decode(b: &[u8]) -> Option<Vec<f32>> {
    if b.len() != DIMS * 4 {
        return None;
    }
    Some(b.chunks_exact(4).map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]])).collect())
}
fn normalize(mut v: Vec<f32>) -> Option<Vec<f32>> {
    let n = v.iter().map(|x| x * x).sum::<f32>().sqrt();
    if !n.is_finite() || n == 0.0 {
        return None;
    }
    v.iter_mut().for_each(|x| *x /= n);
    Some(v)
}
fn dot(a: &[f32], b: &[f32]) -> f32 {
    a.iter().zip(b).map(|(x, y)| x * y).sum()
}
fn kind_weight(kind: &str) -> f32 {
    match kind {
        "purchase" => 5.0,
        "like" => 3.0,
        "click" => 2.0,
        _ => 1.0,
    }
}
/// Fees accumulate in hundredths; whole millicredits are charged, rounded up.
pub fn accumulate(usage: i64, delta: i64) -> (i64, i64) {
    let usage = (usage + delta).max(0);
    (usage, (usage + 99) / 100)
}
fn cmc_text(c: i64) -> String {
    format!("{}.{:02}", c / 100, c % 100)
}

/// The user's recent interactions (kind, age in days, item) averaged into one unit vector.
fn taste_vector(events: &[(String, f64, String)], vectors: &HashMap<&str, &[f32]>) -> Option<Vec<f32>> {
    let mut sum = vec![0f32; DIMS];
    let mut used = false;
    for (kind, age, item) in events {
        if let Some(v) = vectors.get(item.as_str()) {
            let w = kind_weight(kind) * 0.5f64.powf(age / HALF_LIFE_DAYS) as f32;
            sum.iter_mut().zip(*v).for_each(|(s, x)| *s += w * x);
            used = true;
        }
    }
    if used { normalize(sum) } else { None }
}

pub struct Item {
    pub id: String,
    pub vector: Vec<f32>,
    pub metadata: Value,
}
struct Scored<'a> {
    item: &'a Item,
    score: f32,
    content: f32,
    collaborative: f32,
    popularity: f32,
}

fn top<'a>(mut v: Vec<Scored<'a>>, limit: usize) -> Vec<Scored<'a>> {
    v.sort_by(|a, b| {
        b.score
            .partial_cmp(&a.score)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| a.item.id.cmp(&b.item.id))
    });
    v.truncate(limit);
    v
}

/// Items closest to one vector (similar items, or a search query).
fn nearest<'a>(items: &'a [Item], to: &[f32], skip: Option<&str>, limit: usize) -> Vec<Scored<'a>> {
    top(
        items
            .iter()
            .filter(|i| Some(i.id.as_str()) != skip)
            .map(|i| {
                let c = dot(to, &i.vector).max(0.0);
                Scored {
                    item: i,
                    score: c,
                    content: c,
                    collaborative: 0.0,
                    popularity: 0.0,
                }
            })
            .collect(),
        limit,
    )
}

/// `taste` None means no usable history: popularity only.
fn blend<'a>(
    items: &'a [Item],
    taste: Option<&[f32]>,
    collab: &HashMap<String, f64>,
    pop: &HashMap<String, f64>,
    seen: &HashSet<String>,
    limit: usize,
) -> Vec<Scored<'a>> {
    let max_c = collab.values().cloned().fold(0.0, f64::max);
    let max_p = pop.values().cloned().fold(0.0, f64::max);
    let scaled = |n: Option<&f64>, max: f64, log: bool| -> f32 {
        match n {
            Some(n) if max > 0.0 => {
                if log {
                    ((1.0 + n).ln() / (1.0 + max).ln()) as f32
                } else {
                    (n / max) as f32
                }
            }
            _ => 0.0,
        }
    };
    top(
        items
            .iter()
            .filter(|i| !seen.contains(&i.id))
            .map(|i| {
                let popularity = scaled(pop.get(&i.id), max_p, true);
                let (content, collaborative, score) = match taste {
                    Some(t) => {
                        let c = dot(t, &i.vector).max(0.0);
                        let cf = scaled(collab.get(&i.id), max_c, false);
                        (c, cf, 0.6 * c + 0.3 * cf + 0.1 * popularity)
                    }
                    None => (0.0, 0.0, popularity),
                };
                Scored {
                    item: i,
                    score,
                    content,
                    collaborative,
                    popularity,
                }
            })
            .collect(),
        limit,
    )
}

/// Same meaning as Postgres `metadata @> filter`: objects contain recursively, arrays contain each element.
fn contains(meta: &Value, filter: &Value) -> bool {
    match (meta, filter) {
        (Value::Object(m), Value::Object(f)) => f.iter().all(|(k, fv)| m.get(k).is_some_and(|mv| contains(mv, fv))),
        (Value::Array(m), Value::Array(f)) => f.iter().all(|fv| m.iter().any(|mv| contains(mv, fv))),
        (m, f) => m == f,
    }
}

fn round(x: f32) -> f64 {
    (f64::from(x) * 10_000.0).round() / 10_000.0
}
fn result_json(v: &[Scored]) -> Vec<Value> {
    v.iter()
        .map(|s| {
            json!({
                "id": s.item.id, "score": round(s.score), "metadata": s.item.metadata,
                "signals": {"content": round(s.content), "collaborative": round(s.collaborative), "popularity": round(s.popularity)},
            })
        })
        .collect()
}

// ---------- gating, errors, billing ----------

async fn enabled(a: &App) -> bool {
    sqlx::query_scalar::<_, bool>("SELECT enabled FROM core.akm_feature_flags WHERE name='recs'")
        .fetch_optional(&a.db)
        .await
        .ok()
        .flatten()
        .unwrap_or(false)
}
async fn allowed(a: &App, u: &User) -> Result<()> {
    if a.prices.contains_key(MODEL) && (u.role == "admin" || enabled(a).await) {
        Ok(())
    } else {
        Err(Error(StatusCode::SERVICE_UNAVAILABLE, "Recommendations are not available right now".into()))
    }
}
fn unprocessable(m: impl Into<String>) -> Error {
    Error(StatusCode::UNPROCESSABLE_ENTITY, m.into())
}
fn balance_column(role: &str) -> &'static str {
    if role == "distributor" || role == "admin" {
        "personal_available"
    } else {
        "available"
    }
}
async fn has_balance(a: &App, u: &User) -> Result<()> {
    let left: Option<i64> = sqlx::query_scalar(&format!("SELECT {} FROM core.akm_wallets WHERE user_id=$1", balance_column(&u.role)))
        .bind(u.id)
        .fetch_optional(&a.db)
        .await?;
    if left.unwrap_or(0) >= 1 {
        Ok(())
    } else {
        Err(Error(StatusCode::PAYMENT_REQUIRED, "Not enough credits".into()))
    }
}
/// Adds `delta` hundredths of a millicredit to the account and charges the whole millicredits it adds up to.
async fn bill(tx: &mut Transaction<'_, Postgres>, u: &User, delta: i64) -> Result<()> {
    sqlx::query("INSERT INTO core.akm_recs_accounts(user_id) VALUES($1) ON CONFLICT (user_id) DO NOTHING")
        .bind(u.id)
        .execute(&mut **tx)
        .await?;
    let (usage, billed): (i64, i64) = sqlx::query_as("SELECT usage_cmc, billed_millicredits FROM core.akm_recs_accounts WHERE user_id=$1 FOR UPDATE")
        .bind(u.id)
        .fetch_one(&mut **tx)
        .await?;
    let (usage, target) = accumulate(usage, delta);
    let diff = target - billed;
    if diff != 0 {
        credits::spend(tx, u.id, &u.role, &format!("recs:{}", Uuid::new_v4()), "recs", -diff).await?;
    }
    sqlx::query("UPDATE core.akm_recs_accounts SET usage_cmc=$2, billed_millicredits=$3, updated_at=now() WHERE user_id=$1")
        .bind(u.id)
        .bind(usage)
        .bind(target)
        .execute(&mut **tx)
        .await?;
    Ok(())
}
async fn charge(a: &App, u: &User, delta: i64) -> Result<()> {
    let mut tx = a.db.begin().await?;
    bill(&mut tx, u, delta).await?;
    tx.commit().await?;
    Ok(())
}

/// Embeds texts through the normal embeddings route (billed there) and returns unit vectors.
async fn embed(a: &App, u: &User, texts: &[String], input_type: &str) -> Result<Vec<Vec<f32>>> {
    let body = json!({"model": MODEL, "input": texts, "dimensions": DIMS, "input_type": input_type});
    let gateway = a
        .gateway
        .clone()
        .ok_or_else(|| Error(StatusCode::SERVICE_UNAVAILABLE, "Embeddings are not set up".into()))?;
    let caller = tara_auth::User {
        id: u.id,
        role: u.role.clone(),
        via: tara_auth::Via::Session,
        key_kind: None,
        key_id: None,
        actor: None,
        scopes: Vec::new(),
    };
    let resp = tara_gateway::embed::embeddings(gateway, caller, body).await?;
    let bytes = axum::body::to_bytes(resp.into_body(), 64 << 20)
        .await
        .map_err(|_| Error(StatusCode::BAD_GATEWAY, "Embedding failed".into()))?;
    let v: Value = serde_json::from_slice(&bytes).map_err(|_| Error(StatusCode::BAD_GATEWAY, "Embedding failed".into()))?;
    let out: Option<Vec<Vec<f32>>> = v.get("data").and_then(Value::as_array).and_then(|d| {
        d.iter()
            .map(|e| {
                let raw: Vec<f32> = e
                    .get("embedding")?
                    .as_array()?
                    .iter()
                    .map(|x| x.as_f64().map(|f| f as f32))
                    .collect::<Option<_>>()?;
                if raw.len() == DIMS { normalize(raw) } else { None }
            })
            .collect()
    });
    match out {
        Some(o) if o.len() == texts.len() => Ok(o),
        _ => Err(Error(StatusCode::BAD_GATEWAY, "Unexpected embedding response".into())),
    }
}

// ---------- storage ----------

fn check_id(s: &str, what: &str) -> Result<()> {
    if s.is_empty() || s.chars().count() > 128 || s.chars().any(char::is_control) {
        return Err(unprocessable(format!("{what} must be 1-128 characters without control characters")));
    }
    Ok(())
}
fn check_object(v: &Value, max: usize, what: &str) -> Result<()> {
    if !v.is_object() || v.to_string().len() > max {
        return Err(unprocessable(format!("{what} must be a JSON object of at most {max} bytes")));
    }
    Ok(())
}

/// Stores items whose vectors are already computed, and bills the ingest fee. Upserts by id.
async fn store_items(a: &App, u: &User, items: Vec<(String, Vec<f32>, Value)>) -> Result<i64> {
    let mut tx = a.db.begin().await?;
    for (id, v, meta) in &items {
        sqlx::query("INSERT INTO core.akm_recs_items(user_id,item_id,vector,metadata) VALUES($1,$2,$3,$4) ON CONFLICT (user_id,item_id) DO UPDATE SET vector=EXCLUDED.vector, metadata=EXCLUDED.metadata, updated_at=now()")
            .bind(u.id).bind(id).bind(encode(v)).bind(meta)
            .execute(&mut *tx).await?;
    }
    bill(&mut tx, u, PRICES.item * items.len() as i64).await?;
    let total: i64 = sqlx::query_scalar("SELECT count(*) FROM core.akm_recs_items WHERE user_id=$1")
        .bind(u.id)
        .fetch_one(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(total)
}

async fn item_count(a: &App, u: &User) -> Result<i64> {
    Ok(sqlx::query_scalar("SELECT count(*) FROM core.akm_recs_items WHERE user_id=$1")
        .bind(u.id)
        .fetch_one(&a.db)
        .await?)
}

async fn load_items(a: &App, u: &User, filter: &Option<Value>) -> Result<Vec<Item>> {
    let rows = sqlx::query("SELECT item_id, vector, metadata FROM core.akm_recs_items WHERE user_id=$1 AND ($2::jsonb IS NULL OR metadata @> $2::jsonb)")
        .bind(u.id)
        .bind(filter.as_ref())
        .fetch_all(&a.db)
        .await?;
    Ok(rows
        .iter()
        .filter_map(|r| {
            Some(Item {
                id: r.get("item_id"),
                vector: decode(&r.get::<Vec<u8>, _>("vector"))?,
                metadata: r.get("metadata"),
            })
        })
        .collect())
}

fn limit_of(n: Option<usize>) -> Result<usize> {
    let n = n.unwrap_or(10);
    if (1..=MAX_RESULTS).contains(&n) {
        Ok(n)
    } else {
        Err(unprocessable(format!("limit must be 1-{MAX_RESULTS}")))
    }
}
fn filter_of(f: Option<Value>) -> Result<Option<Value>> {
    match f {
        None | Some(Value::Null) => Ok(None),
        Some(v) => {
            check_object(&v, MAX_FILTER, "filter")?;
            Ok(Some(v))
        }
    }
}

// ---------- handlers ----------

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ItemIn {
    id: String,
    text: String,
    metadata: Option<Value>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ItemsBody {
    items: Vec<ItemIn>,
}
pub async fn items_add<const API: bool>(State(a): State<App>, h: HeaderMap, Json(b): Json<ItemsBody>) -> Result<Json<Value>> {
    let u = auth(&a, &h, API).await?;
    allowed(&a, &u).await?;
    if b.items.is_empty() || b.items.len() > MAX_BATCH_ITEMS {
        return Err(unprocessable(format!("Send 1-{MAX_BATCH_ITEMS} items per request")));
    }
    let mut seen = HashSet::new();
    for i in &b.items {
        check_id(&i.id, "Item id")?;
        if !seen.insert(i.id.as_str()) {
            return Err(unprocessable("Item ids in one request must be unique"));
        }
        if i.text.trim().is_empty() || i.text.len() > MAX_TEXT {
            return Err(unprocessable(format!("Item text must be 1-{MAX_TEXT} bytes")));
        }
        if let Some(m) = &i.metadata {
            check_object(m, MAX_METADATA, "metadata")?;
        }
    }
    let ids: Vec<&str> = b.items.iter().map(|i| i.id.as_str()).collect();
    let fresh: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM unnest($2::text[]) AS n(id) WHERE NOT EXISTS (SELECT 1 FROM core.akm_recs_items WHERE user_id=$1 AND item_id=n.id)",
    )
    .bind(u.id)
    .bind(&ids)
    .fetch_one(&a.db)
    .await?;
    if item_count(&a, &u).await? + fresh > MAX_ITEMS {
        return Err(Error(
            StatusCode::CONFLICT,
            format!("An account holds at most {MAX_ITEMS} items while Recommendations is in beta"),
        ));
    }
    has_balance(&a, &u).await?;
    let texts: Vec<String> = b.items.iter().map(|i| i.text.clone()).collect();
    let vectors = embed(&a, &u, &texts, "search_document").await?;
    let n = b.items.len();
    let rows = b
        .items
        .into_iter()
        .zip(vectors)
        .map(|(i, v)| (i.id, v, i.metadata.unwrap_or_else(|| json!({}))))
        .collect();
    let total = store_items(&a, &u, rows).await?;
    Ok(Json(json!({"added": n, "total_items": total})))
}

#[derive(Deserialize)]
pub struct ListQuery {
    limit: Option<i64>,
}
pub async fn items_list<const API: bool>(State(a): State<App>, h: HeaderMap, Query(q): Query<ListQuery>) -> Result<Json<Value>> {
    let u = auth(&a, &h, API).await?;
    let rows = sqlx::query("SELECT item_id, metadata, (updated_at at time zone 'utc')::text AS updated_at FROM core.akm_recs_items WHERE user_id=$1 ORDER BY updated_at DESC, item_id LIMIT $2")
        .bind(u.id)
        .bind(q.limit.unwrap_or(50).clamp(1, 200))
        .fetch_all(&a.db)
        .await?;
    let data: Vec<Value> = rows
        .iter()
        .map(|r| {
            json!({"id": r.get::<String, _>("item_id"), "metadata": r.get::<Value, _>("metadata"),
                "updated_at": r.get::<String, _>("updated_at")})
        })
        .collect();
    Ok(Json(json!({
        "object": "list", "data": data,
        "total_items": item_count(&a, &u).await?, "limit": MAX_ITEMS,
    })))
}

pub async fn item_delete<const API: bool>(State(a): State<App>, h: HeaderMap, Path(id): Path<String>) -> Result<Json<Value>> {
    let u = auth(&a, &h, API).await?;
    let n = sqlx::query("DELETE FROM core.akm_recs_items WHERE user_id=$1 AND item_id=$2")
        .bind(u.id)
        .bind(&id)
        .execute(&a.db)
        .await?
        .rows_affected();
    sqlx::query("DELETE FROM core.akm_recs_events WHERE user_id=$1 AND item_id=$2")
        .bind(u.id)
        .bind(&id)
        .execute(&a.db)
        .await?;
    if n == 0 {
        return Err(Error(StatusCode::NOT_FOUND, "Item not found".into()));
    }
    Ok(Json(json!({"deleted": true})))
}

pub async fn user_delete<const API: bool>(State(a): State<App>, h: HeaderMap, Path(user): Path<String>) -> Result<Json<Value>> {
    let u = auth(&a, &h, API).await?;
    let n = sqlx::query("DELETE FROM core.akm_recs_events WHERE user_id=$1 AND end_user=$2")
        .bind(u.id)
        .bind(&user)
        .execute(&a.db)
        .await?
        .rows_affected();
    Ok(Json(json!({"deleted_events": n})))
}

pub async fn delete_all<const API: bool>(State(a): State<App>, h: HeaderMap) -> Result<Json<Value>> {
    let u = auth(&a, &h, API).await?;
    let e = sqlx::query("DELETE FROM core.akm_recs_events WHERE user_id=$1")
        .bind(u.id)
        .execute(&a.db)
        .await?
        .rows_affected();
    let i = sqlx::query("DELETE FROM core.akm_recs_items WHERE user_id=$1")
        .bind(u.id)
        .execute(&a.db)
        .await?
        .rows_affected();
    Ok(Json(json!({"deleted_items": i, "deleted_events": e})))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct EventIn {
    user: String,
    item: String,
    #[serde(rename = "type")]
    kind: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct EventsBody {
    events: Vec<EventIn>,
}
pub async fn events_add<const API: bool>(State(a): State<App>, h: HeaderMap, Json(b): Json<EventsBody>) -> Result<Json<Value>> {
    let u = auth(&a, &h, API).await?;
    allowed(&a, &u).await?;
    if b.events.is_empty() || b.events.len() > MAX_BATCH_EVENTS {
        return Err(unprocessable(format!("Send 1-{MAX_BATCH_EVENTS} events per request")));
    }
    for e in &b.events {
        check_id(&e.user, "user")?;
        check_id(&e.item, "item")?;
        if !["view", "click", "like", "purchase"].contains(&e.kind.as_str()) {
            return Err(unprocessable("type must be view, click, like or purchase"));
        }
    }
    has_balance(&a, &u).await?;
    let users: Vec<&str> = b.events.iter().map(|e| e.user.as_str()).collect();
    let items: Vec<&str> = b.events.iter().map(|e| e.item.as_str()).collect();
    let kinds: Vec<&str> = b.events.iter().map(|e| e.kind.as_str()).collect();
    let mut tx = a.db.begin().await?;
    sqlx::query(
        "INSERT INTO core.akm_recs_events(user_id,end_user,item_id,kind) SELECT $1, e.u, e.i, e.k FROM unnest($2::text[],$3::text[],$4::text[]) AS e(u,i,k)",
    )
    .bind(u.id)
    .bind(&users)
    .bind(&items)
    .bind(&kinds)
    .execute(&mut *tx)
    .await?;
    sqlx::query("DELETE FROM core.akm_recs_events WHERE id IN (SELECT id FROM core.akm_recs_events WHERE user_id=$1 ORDER BY id DESC OFFSET $2)")
        .bind(u.id)
        .bind(MAX_EVENTS)
        .execute(&mut *tx)
        .await?;
    bill(&mut tx, &u, PRICES.event * b.events.len() as i64).await?;
    tx.commit().await?;
    Ok(Json(json!({"recorded": b.events.len()})))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SimilarBody {
    item_id: String,
    limit: Option<usize>,
    filter: Option<Value>,
}
pub async fn similar<const API: bool>(State(a): State<App>, h: HeaderMap, Json(b): Json<SimilarBody>) -> Result<Json<Value>> {
    let u = auth(&a, &h, API).await?;
    allowed(&a, &u).await?;
    let limit = limit_of(b.limit)?;
    let filter = filter_of(b.filter)?;
    has_balance(&a, &u).await?;
    let own: Option<Vec<u8>> = sqlx::query_scalar("SELECT vector FROM core.akm_recs_items WHERE user_id=$1 AND item_id=$2")
        .bind(u.id)
        .bind(&b.item_id)
        .fetch_optional(&a.db)
        .await?;
    let to = own
        .as_deref()
        .and_then(decode)
        .ok_or_else(|| Error(StatusCode::NOT_FOUND, "Item not found".into()))?;
    let items = load_items(&a, &u, &filter).await?;
    let data = result_json(&nearest(&items, &to, Some(&b.item_id), limit));
    charge(&a, &u, PRICES.query).await?;
    Ok(Json(json!({"object": "list", "strategy": "similar", "data": data})))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SearchBody {
    query: String,
    limit: Option<usize>,
    filter: Option<Value>,
}
pub async fn search<const API: bool>(State(a): State<App>, h: HeaderMap, Json(b): Json<SearchBody>) -> Result<Json<Value>> {
    let u = auth(&a, &h, API).await?;
    allowed(&a, &u).await?;
    let limit = limit_of(b.limit)?;
    let filter = filter_of(b.filter)?;
    if b.query.trim().is_empty() || b.query.len() > 2_000 {
        return Err(unprocessable("query must be 1-2000 bytes"));
    }
    has_balance(&a, &u).await?;
    let to = embed(&a, &u, std::slice::from_ref(&b.query), "search_query").await?.remove(0);
    let items = load_items(&a, &u, &filter).await?;
    let data = result_json(&nearest(&items, &to, None, limit));
    charge(&a, &u, PRICES.query).await?;
    Ok(Json(json!({"object": "list", "strategy": "search", "data": data})))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ForUserBody {
    user: String,
    limit: Option<usize>,
    filter: Option<Value>,
    exclude_seen: Option<bool>,
}
pub async fn for_user<const API: bool>(State(a): State<App>, h: HeaderMap, Json(b): Json<ForUserBody>) -> Result<Json<Value>> {
    let u = auth(&a, &h, API).await?;
    allowed(&a, &u).await?;
    check_id(&b.user, "user")?;
    let limit = limit_of(b.limit)?;
    let filter = filter_of(b.filter)?;
    has_balance(&a, &u).await?;
    let all = load_items(&a, &u, &None).await?;
    let filtered;
    let items: &[Item] = match &filter {
        None => &all,
        Some(f) => {
            filtered = all
                .iter()
                .filter(|i| contains(&i.metadata, f))
                .map(|i| Item {
                    id: i.id.clone(),
                    vector: i.vector.clone(),
                    metadata: i.metadata.clone(),
                })
                .collect::<Vec<_>>();
            &filtered
        }
    };
    let recent: Vec<(String, f64, String)> = sqlx::query("SELECT kind, item_id, (EXTRACT(EPOCH FROM now()-created_at)/86400)::float8 AS age FROM core.akm_recs_events WHERE user_id=$1 AND end_user=$2 ORDER BY id DESC LIMIT 100")
        .bind(u.id).bind(&b.user).fetch_all(&a.db).await?
        .iter().map(|r| (r.get("kind"), r.get("age"), r.get("item_id"))).collect();
    let seen: HashSet<String> = if b.exclude_seen.unwrap_or(true) {
        sqlx::query_scalar::<_, String>("SELECT DISTINCT item_id FROM core.akm_recs_events WHERE user_id=$1 AND end_user=$2")
            .bind(u.id)
            .bind(&b.user)
            .fetch_all(&a.db)
            .await?
            .into_iter()
            .collect()
    } else {
        HashSet::new()
    };
    let collab: HashMap<String, f64> = sqlx::query("WITH mine AS (SELECT DISTINCT item_id FROM core.akm_recs_events WHERE user_id=$1 AND end_user=$2), peers AS (SELECT DISTINCT end_user FROM core.akm_recs_events WHERE user_id=$1 AND end_user<>$2 AND item_id IN (SELECT item_id FROM mine) LIMIT 500) SELECT item_id, count(DISTINCT end_user)::float8 AS n FROM core.akm_recs_events WHERE user_id=$1 AND end_user IN (SELECT end_user FROM peers) AND item_id NOT IN (SELECT item_id FROM mine) GROUP BY item_id")
        .bind(u.id).bind(&b.user).fetch_all(&a.db).await?
        .iter().map(|r| (r.get("item_id"), r.get("n"))).collect();
    let pop: HashMap<String, f64> = sqlx::query("SELECT item_id, count(DISTINCT end_user)::float8 AS n FROM core.akm_recs_events WHERE user_id=$1 AND created_at > now()-interval '30 days' GROUP BY item_id")
        .bind(u.id).fetch_all(&a.db).await?
        .iter().map(|r| (r.get("item_id"), r.get("n"))).collect();
    let vectors: HashMap<&str, &[f32]> = all.iter().map(|i| (i.id.as_str(), i.vector.as_slice())).collect();
    let taste = taste_vector(&recent, &vectors);
    let strategy = if taste.is_some() { "hybrid" } else { "popular" };
    let data = result_json(&blend(&items, taste.as_deref(), &collab, &pop, &seen, limit));
    charge(&a, &u, PRICES.query).await?;
    Ok(Json(json!({"object": "list", "strategy": strategy, "data": data})))
}

pub async fn info(State(a): State<App>, h: HeaderMap) -> Result<Json<Value>> {
    let u = auth(&a, &h, false).await?;
    let events: i64 = sqlx::query_scalar("SELECT count(*) FROM core.akm_recs_events WHERE user_id=$1")
        .bind(u.id)
        .fetch_one(&a.db)
        .await?;
    Ok(Json(json!({
        "available": a.prices.contains_key(MODEL),
        "enabled": enabled(&a).await,
        "is_admin": u.role == "admin",
        "model": MODEL, "dimensions": DIMS,
        "limits": {"items": MAX_ITEMS, "events": MAX_EVENTS, "items_per_request": MAX_BATCH_ITEMS,
            "events_per_request": MAX_BATCH_EVENTS, "results": MAX_RESULTS, "text_bytes": MAX_TEXT},
        "prices_millicredits": {
            "item": cmc_text(PRICES.item), "event": cmc_text(PRICES.event), "query": cmc_text(PRICES.query),
        },
        "items": item_count(&a, &u).await?, "events": events,
    })))
}

#[derive(Deserialize)]
pub struct Toggle {
    enabled: bool,
}
pub async fn toggle(State(a): State<App>, h: HeaderMap, Json(t): Json<Toggle>) -> Result<Json<Value>> {
    let u = admin(&a, &h).await?;
    sqlx::query("INSERT INTO core.akm_feature_flags(name,enabled,updated_by) VALUES('recs',$1,$2) ON CONFLICT (name) DO UPDATE SET enabled=EXCLUDED.enabled, updated_by=EXCLUDED.updated_by, updated_at=now()")
        .bind(t.enabled)
        .bind(u.id)
        .execute(&a.db)
        .await?;
    audit::record(
        &a,
        Some(&u),
        "recs.toggle",
        "POST",
        "/api/admin/recs",
        StatusCode::OK,
        &json!({"enabled": t.enabled}),
    )
    .await;
    Ok(Json(json!({"enabled": t.enabled})))
}
