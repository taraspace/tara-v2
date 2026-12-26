//! The one wallet. Nothing else writes `core.wallet`, `core.operation` or `core.ledger`.
//!
//! One balance: credit the person added (and, later, promotions granted as credit). There is no free weekly credit
//! any more: `FREE_WEEKLY` is 0, and its columns stay until a later release drops them. A spend is held
//! before the work starts and settled to the real cost afterwards. All amounts are integer units, 1000 = $1.
#![forbid(unsafe_code)]

use serde::Serialize;
use sqlx::{PgPool, Postgres, Row, Transaction};
use tara_db::{Error, Result, StatusCode, bad};
use uuid::Uuid;

/// Free credit in one 7-day window: none. Kept at 0 so old holds that took free credit still settle; promotions
/// will be grants of ordinary credit.
pub const FREE_WEEKLY: i64 = 0;
/// A one-time welcome gift of ordinary paid credit, granted once when a person's account is first created
/// (`grant_signup_in`). $30, in units of 1000 = $1.
pub const SIGNUP_GIFT: i64 = 30_000;
/// The wallet key of the one-time welcome gift, so it is granted at most once per account.
pub const SIGNUP_KEY: &str = "signup";
/// The largest single movement.
const MAX_AMOUNT: i64 = 1_000_000_000;
/// A hold older than this belongs to a request that died. Provider calls time out well before it.
const STALE_MINUTES: i32 = 30;

#[derive(Debug, Serialize)]
pub struct Balance {
    pub paid: i64,
    pub free: i64,
    pub free_limit: i64,
    /// Seconds until the free window ends. `None` while nothing has been spent.
    pub free_resets_in: Option<i64>,
}

struct Wallet {
    paid: i64,
    free: i64,
    /// The running window, if one is running.
    window: bool,
}

fn insufficient() -> Error {
    Error(StatusCode::PAYMENT_REQUIRED, "Insufficient credit".into())
}

fn check(amount: i64) -> Result<()> {
    if !(1..=MAX_AMOUNT).contains(&amount) {
        return Err(bad("Amount is out of range"));
    }
    Ok(())
}

pub async fn balance(db: &PgPool, account: Uuid) -> Result<Balance> {
    let row = sqlx::query(
        "SELECT paid, CASE WHEN free_since > now() - interval '7 days' THEN free_used ELSE 0 END AS used,
                CASE WHEN free_since > now() - interval '7 days'
                     THEN extract(epoch FROM free_since + interval '7 days' - now())::bigint END AS resets_in
         FROM core.wallet WHERE account_id = $1",
    )
    .bind(account)
    .fetch_optional(db)
    .await?;
    let (paid, used, resets_in) = match row {
        Some(row) => (row.get("paid"), row.get::<i64, _>("used"), row.get("resets_in")),
        None => (0, 0, None),
    };
    Ok(Balance {
        paid,
        free: (FREE_WEEKLY - used).max(0),
        free_limit: FREE_WEEKLY,
        free_resets_in: resets_in,
    })
}

/// Creates the wallet if needed and locks it until the transaction ends, so spends on one account queue up.
async fn lock(tx: &mut Transaction<'_, Postgres>, account: Uuid) -> Result<Wallet> {
    sqlx::query("INSERT INTO core.wallet (account_id) VALUES ($1) ON CONFLICT DO NOTHING")
        .bind(account)
        .execute(&mut **tx)
        .await?;
    let row = sqlx::query(
        "SELECT paid, free_used, coalesce(free_since > now() - interval '7 days', false) AS running
         FROM core.wallet WHERE account_id = $1 FOR UPDATE",
    )
    .bind(account)
    .fetch_one(&mut **tx)
    .await?;
    let window: bool = row.get("running");
    let used: i64 = if window { row.get("free_used") } else { 0 };
    Ok(Wallet {
        paid: row.get("paid"),
        free: (FREE_WEEKLY - used).max(0),
        window,
    })
}

async fn entry(tx: &mut Transaction<'_, Postgres>, operation: Uuid, account: Uuid, pool: &str, delta: i64) -> Result<()> {
    if delta == 0 {
        return Ok(());
    }
    sqlx::query("INSERT INTO core.ledger (operation_id, account_id, pool, delta) VALUES ($1, $2, $3, $4)")
        .bind(operation)
        .bind(account)
        .bind(pool)
        .bind(delta)
        .execute(&mut **tx)
        .await?;
    Ok(())
}

/// Takes `free` and `paid` out of a locked wallet, starting a free window if none is running.
async fn take(tx: &mut Transaction<'_, Postgres>, operation: Uuid, account: Uuid, wallet: &Wallet, free: i64, paid: i64) -> Result<()> {
    if free > 0 && !wallet.window {
        sqlx::query("UPDATE core.wallet SET free_used = 0, free_since = now() WHERE account_id = $1")
            .bind(account)
            .execute(&mut **tx)
            .await?;
    }
    sqlx::query("UPDATE core.wallet SET free_used = free_used + $2, paid = paid - $3 WHERE account_id = $1")
        .bind(account)
        .bind(free)
        .bind(paid)
        .execute(&mut **tx)
        .await?;
    entry(tx, operation, account, "free", -free).await?;
    entry(tx, operation, account, "paid", -paid).await
}

/// Adds paid credit once per key. Returns false when this key had already been granted.
pub async fn grant(db: &PgPool, account: Uuid, amount: i64, key: &str, kind: &str) -> Result<bool> {
    let mut tx = db.begin().await?;
    let fresh = grant_in(&mut tx, account, amount, key, kind).await?;
    tx.commit().await?;
    Ok(fresh)
}

/// Gives the one-time welcome gift (`SIGNUP_GIFT`) inside the transaction that creates the account, so a person
/// gets both or neither. Keyed: false, and nothing added, when this account already had it.
pub async fn grant_signup_in(tx: &mut Transaction<'_, Postgres>, account: Uuid) -> Result<bool> {
    grant_in(tx, account, SIGNUP_GIFT, SIGNUP_KEY, "signup").await
}

/// `grant` inside the caller's transaction, so what records the grant is saved with it or not at all.
pub async fn grant_in(tx: &mut Transaction<'_, Postgres>, account: Uuid, amount: i64, key: &str, kind: &str) -> Result<bool> {
    check(amount)?;
    lock(tx, account).await?;
    let id = Uuid::new_v4();
    let fresh = sqlx::query(
        "INSERT INTO core.operation (id, account_id, idempotency_key, kind, status, charged)
         VALUES ($1, $2, $3, $4, 'granted', $5) ON CONFLICT (account_id, idempotency_key) DO NOTHING",
    )
    .bind(id)
    .bind(account)
    .bind(key)
    .bind(kind)
    .bind(amount)
    .execute(&mut **tx)
    .await?
    .rows_affected()
        == 1;
    if fresh {
        sqlx::query("UPDATE core.wallet SET paid = paid + $2 WHERE account_id = $1")
            .bind(account)
            .bind(amount)
            .execute(&mut **tx)
            .await?;
        entry(tx, id, account, "paid", amount).await?;
    }
    Ok(fresh)
}

/// Takes back what is left of a promotion's credit when it ends, inside the caller's transaction. What was
/// spent after the grant made under `grant_key` counts as spent from the promotion first, so a person's own credit is never
/// taken: left = granted - spent, at most the balance. Grants after it (top-ups, refunds) are not spending.
/// Returns what was taken; a key already used takes nothing.
pub async fn take_back_in(tx: &mut Transaction<'_, Postgres>, account: Uuid, granted: i64, grant_key: &str, key: &str, kind: &str) -> Result<i64> {
    check(granted)?;
    let wallet = lock(tx, account).await?;
    let used: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM core.operation WHERE account_id = $1 AND idempotency_key = $2)")
        .bind(account)
        .bind(key)
        .fetch_one(&mut **tx)
        .await?;
    let granted_here: bool =
        sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM core.operation WHERE account_id = $1 AND idempotency_key = $2 AND status = 'granted')")
            .bind(account)
            .bind(grant_key)
            .fetch_one(&mut **tx)
            .await?;
    if used || !granted_here {
        return Ok(0);
    }
    let net: i64 = sqlx::query_scalar(
        "SELECT coalesce(sum(l.delta), 0)::bigint FROM core.ledger l JOIN core.operation o ON o.id = l.operation_id
         WHERE l.account_id = $1 AND l.pool = 'paid' AND o.status <> 'granted'
           AND l.id > (SELECT coalesce(max(g.id), 0) FROM core.ledger g JOIN core.operation go ON go.id = g.operation_id
                       WHERE go.account_id = $1 AND go.idempotency_key = $2)",
    )
    .bind(account)
    .bind(grant_key)
    .fetch_one(&mut **tx)
    .await?;
    let spent = (-net).max(0);
    let amount = (granted - spent).max(0).min(wallet.paid);
    if amount == 0 {
        return Ok(0);
    }
    let id = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO core.operation (id, account_id, idempotency_key, kind, status, paid_held, charged)
         VALUES ($1, $2, $3, $4, 'charged', $5, $5)",
    )
    .bind(id)
    .bind(account)
    .bind(key)
    .bind(kind)
    .bind(amount)
    .execute(&mut **tx)
    .await?;
    take(tx, id, account, &wallet, 0, amount).await?;
    Ok(amount)
}

/// Takes paid credit at once, for something with a fixed price, inside the caller's transaction: what was
/// bought is saved with the charge or not at all. Never free credit. Returns false when this key had already
/// been used, and then takes nothing. Give money back with `grant_in` under a key of its own.
pub async fn charge_in(tx: &mut Transaction<'_, Postgres>, account: Uuid, amount: i64, key: &str, kind: &str) -> Result<bool> {
    check(amount)?;
    let wallet = lock(tx, account).await?;
    // The wallet is locked, so no other spend can use the key between this look and the insert.
    let used: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM core.operation WHERE account_id = $1 AND idempotency_key = $2)")
        .bind(account)
        .bind(key)
        .fetch_one(&mut **tx)
        .await?;
    if used {
        return Ok(false);
    }
    if amount > wallet.paid {
        return Err(insufficient());
    }
    let id = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO core.operation (id, account_id, idempotency_key, kind, status, paid_held, charged)
         VALUES ($1, $2, $3, $4, 'charged', $5, $5)",
    )
    .bind(id)
    .bind(account)
    .bind(key)
    .bind(kind)
    .bind(amount)
    .execute(&mut **tx)
    .await?;
    take(tx, id, account, &wallet, 0, amount).await?;
    Ok(true)
}

/// Sets `amount` aside before the work starts: free credit first (when `use_free`), then paid. Returns the
/// operation to `settle`. A key that was already used is refused, so one request is never charged twice.
pub async fn hold(db: &PgPool, account: Uuid, key: &str, kind: &str, amount: i64, use_free: bool) -> Result<Uuid> {
    hold_for(db, account, key, kind, amount, use_free, None).await
}

/// `hold` for work meant to run long: `seconds` says when it counts as abandoned, in place of the usual time.
pub async fn hold_for(db: &PgPool, account: Uuid, key: &str, kind: &str, amount: i64, use_free: bool, seconds: Option<i32>) -> Result<Uuid> {
    hold_as(db, account, None, key, kind, amount, use_free, seconds).await
}

/// `hold_for`, on a team's credit, for the member `actor` who caused it. The team's and the member's monthly limits are
/// checked with the wallet locked, so many requests at once cannot pass them. `None` is a person's own credit.
#[allow(clippy::too_many_arguments)]
pub async fn hold_as(
    db: &PgPool,
    account: Uuid,
    actor: Option<Uuid>,
    key: &str,
    kind: &str,
    amount: i64,
    use_free: bool,
    seconds: Option<i32>,
) -> Result<Uuid> {
    check(amount)?;
    let mut tx = db.begin().await?;
    let wallet = lock(&mut tx, account).await?;
    let use_free = use_free && actor.is_none();
    if let Some(actor) = actor {
        within_limits(&mut tx, account, actor, amount, wallet.paid).await?;
    }
    let free = if use_free { wallet.free.min(amount) } else { 0 };
    let paid = amount - free;
    if paid > wallet.paid {
        return Err(insufficient());
    }
    let id = Uuid::new_v4();
    let inserted = sqlx::query(
        "INSERT INTO core.operation (id, account_id, idempotency_key, kind, status, free_held, paid_held, held_until, actor_id)
         VALUES ($1, $2, $3, $4, 'held', $5, $6, now() + make_interval(secs => $7), $8) ON CONFLICT (account_id, idempotency_key) DO NOTHING",
    )
    .bind(id)
    .bind(account)
    .bind(key)
    .bind(kind)
    .bind(free)
    .bind(paid)
    .bind(seconds.map(f64::from))
    .bind(actor)
    .execute(&mut *tx)
    .await?
    .rows_affected();
    if inserted != 1 {
        return Err(Error(StatusCode::CONFLICT, "This request was already charged".into()));
    }
    take(&mut tx, id, account, &wallet, free, paid).await?;
    sqlx::query("UPDATE core.operation SET free_since = (SELECT free_since FROM core.wallet WHERE account_id = $2) WHERE id = $1")
        .bind(id)
        .bind(account)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(id)
}

/// What a team spent this calendar month (UTC), held credit included: by everyone, and by one member.
pub const TEAM_SPENT_SQL: &str = "SELECT coalesce(sum(CASE WHEN status = 'held' THEN paid_held ELSE charged END), 0)::bigint AS everyone,
        coalesce(sum(CASE WHEN status = 'held' THEN paid_held ELSE charged END) FILTER (WHERE actor_id = $2), 0)::bigint AS one
     FROM core.operation WHERE account_id = $1 AND actor_id IS NOT NULL AND status IN ('held', 'charged')
       AND created_at >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'";

/// Refuses a hold by someone not in the team, past a limit, or more than the team has. Each says which it was, and
/// none ever turns to the member's own credit.
///
/// The team as its own actor is its shared Fellow at work, which has a limit of its own.
async fn within_limits(tx: &mut Transaction<'_, Postgres>, team: Uuid, actor: Uuid, amount: i64, left: i64) -> Result<()> {
    let limits = sqlx::query(
        "SELECT t.monthly_limit AS team, CASE WHEN t.id = $2 THEN t.fellow_limit ELSE m.monthly_limit END AS member
         FROM core.team t LEFT JOIN core.team_member m ON m.team_id = t.id AND m.account_id = $2 AND m.removed_at IS NULL
         WHERE t.id = $1 AND (t.id = $2 OR m.account_id IS NOT NULL) AND t.closed_at IS NULL",
    )
    .bind(team)
    .bind(actor)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or_else(|| Error(StatusCode::FORBIDDEN, "You are not in this team any more".into()))?;
    let spent = sqlx::query(TEAM_SPENT_SQL).bind(team).bind(actor).fetch_one(&mut **tx).await?;
    let refuse = |why: &str| Err(Error(StatusCode::PAYMENT_REQUIRED, why.into()));
    if amount > left {
        return refuse("The team is out of credit. Anyone in the team can add some.");
    }
    if limits
        .get::<Option<i64>, _>("member")
        .is_some_and(|most| spent.get::<i64, _>("one") + amount > most)
    {
        return refuse(if actor == team {
            "The team's Fellow reached its monthly limit. The owner or an admin can raise it."
        } else {
            "You reached your monthly limit in this team. The owner or an admin can raise it."
        });
    }
    if limits
        .get::<Option<i64>, _>("team")
        .is_some_and(|most| spent.get::<i64, _>("everyone") + amount > most)
    {
        return refuse("The team reached its monthly limit. The owner or an admin can raise it.");
    }
    Ok(())
}

/// Turns a hold into the real charge and returns what was charged. Less than held: the rest goes back, paid
/// credit first. More than held: the difference is taken as far as the balances cover it. Settling or
/// refunding the same hold again changes nothing.
pub async fn settle(db: &PgPool, operation: Uuid, actual: i64) -> Result<i64> {
    close(db, operation, actual.max(0), "charged").await
}

/// Gives a whole hold back, for work that failed.
pub async fn refund(db: &PgPool, operation: Uuid) -> Result<()> {
    close(db, operation, 0, "refunded").await.map(drop)
}

async fn close(db: &PgPool, operation: Uuid, actual: i64, status: &str) -> Result<i64> {
    let mut tx = db.begin().await?;
    let account: Uuid = sqlx::query_scalar("SELECT account_id FROM core.operation WHERE id = $1")
        .bind(operation)
        .fetch_one(&mut *tx)
        .await?;
    // The wallet is always locked first, as in `hold`, so the two cannot deadlock.
    let wallet = lock(&mut tx, account).await?;
    let row = sqlx::query(
        "SELECT o.status, o.free_held, o.paid_held, o.charged,
                coalesce(o.free_since = w.free_since AND w.free_since > now() - interval '7 days', false) AS same_window
         FROM core.operation o JOIN core.wallet w ON w.account_id = o.account_id WHERE o.id = $1 FOR UPDATE OF o",
    )
    .bind(operation)
    .fetch_one(&mut *tx)
    .await?;
    if row.get::<String, _>("status") != "held" {
        return Ok(row.get("charged"));
    }
    let (free_held, paid_held): (i64, i64) = (row.get("free_held"), row.get("paid_held"));
    let held = free_held + paid_held;
    let charged = if actual <= held {
        let back = held - actual;
        let paid_back = back.min(paid_held);
        // Free credit from a window that has ended is not carried into the new one.
        let free_back = if row.get("same_window") { back - paid_back } else { 0 };
        sqlx::query("UPDATE core.wallet SET paid = paid + $2, free_used = greatest(free_used - $3, 0) WHERE account_id = $1")
            .bind(account)
            .bind(paid_back)
            .bind(free_back)
            .execute(&mut *tx)
            .await?;
        entry(&mut tx, operation, account, "paid", paid_back).await?;
        entry(&mut tx, operation, account, "free", free_back).await?;
        actual
    } else {
        // Only holds that could use free credit reach into it for the difference.
        let free = if free_held > 0 { wallet.free.min(actual - held) } else { 0 };
        let paid = wallet.paid.min(actual - held - free);
        take(&mut tx, operation, account, &wallet, free, paid).await?;
        held + free + paid
    };
    sqlx::query("UPDATE core.operation SET status = $2, charged = $3 WHERE id = $1")
        .bind(operation)
        .bind(status)
        .bind(charged)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(charged)
}

/// Refunds holds whose request died before settling. When it is unclear whether the provider ran, charging
/// nothing is safer than charging for nothing.
pub async fn refund_stale(db: &PgPool) -> Result<usize> {
    let ids: Vec<Uuid> = sqlx::query_scalar(
        "SELECT id FROM core.operation WHERE status = 'held' AND coalesce(held_until, created_at + make_interval(mins => $1)) < now() LIMIT 200",
    )
    .bind(STALE_MINUTES)
    .fetch_all(db)
    .await?;
    for id in &ids {
        refund(db, *id).await?;
    }
    Ok(ids.len())
}

/// A distributor's stock: credit bought to resell, kept apart from their balance. Only `stock_add_in` and
/// `stock_take_in` change it, each holding the wallet's lock.
pub async fn stock(db: &PgPool, account: Uuid) -> Result<i64> {
    Ok(sqlx::query_scalar("SELECT coalesce((SELECT stock FROM core.wallet WHERE account_id = $1), 0)")
        .bind(account)
        .fetch_one(db)
        .await?)
}

/// Adds stock once per key, inside the caller's transaction. Returns false when this key had already been used.
pub async fn stock_add_in(tx: &mut Transaction<'_, Postgres>, account: Uuid, amount: i64, key: &str, kind: &str) -> Result<bool> {
    check(amount)?;
    lock(tx, account).await?;
    let id = Uuid::new_v4();
    let fresh = sqlx::query(
        "INSERT INTO core.operation (id, account_id, idempotency_key, kind, status, charged)
         VALUES ($1, $2, $3, $4, 'granted', $5) ON CONFLICT (account_id, idempotency_key) DO NOTHING",
    )
    .bind(id)
    .bind(account)
    .bind(key)
    .bind(kind)
    .bind(amount)
    .execute(&mut **tx)
    .await?
    .rows_affected()
        == 1;
    if fresh {
        sqlx::query("UPDATE core.wallet SET stock = stock + $2 WHERE account_id = $1")
            .bind(account)
            .bind(amount)
            .execute(&mut **tx)
            .await?;
        entry(tx, id, account, "stock", amount).await?;
    }
    Ok(fresh)
}

/// Takes stock at once, inside the caller's transaction, so what it went to is saved with it or not at all.
/// Returns false when this key had already been used, and then takes nothing. Too little stock is a 402.
pub async fn stock_take_in(tx: &mut Transaction<'_, Postgres>, account: Uuid, amount: i64, key: &str, kind: &str) -> Result<bool> {
    check(amount)?;
    lock(tx, account).await?;
    let have: i64 = sqlx::query_scalar("SELECT stock FROM core.wallet WHERE account_id = $1")
        .bind(account)
        .fetch_one(&mut **tx)
        .await?;
    let used: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM core.operation WHERE account_id = $1 AND idempotency_key = $2)")
        .bind(account)
        .bind(key)
        .fetch_one(&mut **tx)
        .await?;
    if used {
        return Ok(false);
    }
    if amount > have {
        return Err(Error(StatusCode::PAYMENT_REQUIRED, "Not enough stock".into()));
    }
    let id = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO core.operation (id, account_id, idempotency_key, kind, status, charged)
         VALUES ($1, $2, $3, $4, 'charged', $5)",
    )
    .bind(id)
    .bind(account)
    .bind(key)
    .bind(kind)
    .bind(amount)
    .execute(&mut **tx)
    .await?;
    sqlx::query("UPDATE core.wallet SET stock = stock - $2 WHERE account_id = $1")
        .bind(account)
        .bind(amount)
        .execute(&mut **tx)
        .await?;
    entry(tx, id, account, "stock", -amount).await?;
    Ok(true)
}
