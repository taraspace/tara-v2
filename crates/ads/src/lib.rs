//! Tara Ads. Businesses fund campaigns from paid credit and pay per click (CPC), per thousand views (CPM) or per
//! action they report (CPA); creators earn a share of what each event costs, add a payment profile that staff
//! check, ask for payouts, and staff pay them off-site. This crate owns `core.ad_*`.
//!
//! Money: a campaign's budget is charged up front with `tara_wallet::charge_in` (paid credit only) and what is
//! left is given back with `grant_in` when it ends. Spend is counted in micro-units (see `rules`), so every event
//! is exact. Creator earnings are kept here, never as wallet credit: they leave only as a payout staff pay. Someone
//! else's campaign or payout does not exist for a caller. Ad words and payment details are never logged; the
//! payment details never reach Tara or a chat.
#![forbid(unsafe_code)]

mod routes;
pub mod rules;
pub mod staff;
mod tools;

use serde_json::{Value, json};
use sqlx::{PgPool, Row};
use tara_db::{Error, Result, StatusCode, bad};
use uuid::Uuid;

pub use routes::router;
pub use tools::Spec;

use rules::{Event, MICRO, Model};

pub(crate) const AT: &str = "'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"'";

#[derive(Clone)]
pub struct Ads {
    db: PgPool,
    auth: Option<tara_auth::Auth>,
}

pub struct Campaign<'a> {
    pub name: &'a str,
    pub title: &'a str,
    pub body: &'a str,
    pub url: &'a str,
    pub model: &'a str,
    /// Units per click, per thousand views or per action.
    pub bid: i64,
    /// Units taken from paid credit now.
    pub budget: i64,
}

pub(crate) fn missing(what: &str) -> Error {
    Error(StatusCode::NOT_FOUND, format!("There is no such {what}"))
}

pub(crate) fn duplicate(error: sqlx::Error) -> Error {
    if error.as_database_error().and_then(|d| d.code()).as_deref() == Some("23505") {
        return Error(StatusCode::CONFLICT, "That payment reference was already used".into());
    }
    error.into()
}

fn campaign_json(r: &sqlx::postgres::PgRow) -> Value {
    let budget: i64 = r.get("budget");
    let spent: i64 = r.get("spent_micro");
    let impressions: i64 = r.get("impressions");
    let clicks: i64 = r.get("clicks");
    json!({
        "id": r.get::<Uuid, _>("id"), "name": r.get::<String, _>("name"), "title": r.get::<String, _>("title"),
        "body": r.get::<String, _>("body"), "url": r.get::<String, _>("url"), "model": r.get::<String, _>("model"),
        "bid": r.get::<i64, _>("bid_micro") / MICRO, "budget": budget, "spent": spent / MICRO, "remaining": rules::remaining_units(budget, spent),
        "refunded": r.get::<i64, _>("refunded"), "impressions": impressions, "clicks": clicks, "actions": r.get::<i64, _>("actions"),
        "ctrBps": if impressions > 0 { clicks * 10_000 / impressions } else { 0 },
        "status": r.get::<String, _>("status"), "created": r.get::<String, _>("created"),
    })
}

const CAMPAIGN: &str = "id, name, title, body, url, model, bid_micro, budget, spent_micro, refunded, impressions, clicks, actions, status";

impl Ads {
    pub fn new(db: PgPool) -> Self {
        Self { db, auth: None }
    }

    pub fn with_auth(mut self, auth: tara_auth::Auth) -> Self {
        self.auth = Some(auth);
        self
    }

    // ---- Businesses ----

    pub async fn create_campaign(&self, account: Uuid, input: Campaign<'_>, once: &str) -> Result<Value> {
        let model = Model::parse(input.model)?;
        let bid = rules::bid_micro(model, input.bid)?;
        if !(rules::MIN_BUDGET..=rules::MAX_BUDGET).contains(&input.budget) {
            return Err(bad("A budget is 5,000 to 1,000,000 units ($5 to $1,000)"));
        }
        if input.budget * MICRO < bid {
            return Err(bad("The budget must cover at least one paid event"));
        }
        let name = rules::line(input.name, "Name", 1, 100)?;
        let title = rules::line(input.title, "Headline", 1, 60)?;
        let body = rules::line(input.body, "Text", 1, 200)?;
        let url = rules::address(input.url)?;
        let key = format!("ads:fund:{once}");
        if let Some(row) = sqlx::query(&format!(
            "SELECT {CAMPAIGN}, to_char(created_at AT TIME ZONE 'UTC', {AT}) AS created FROM core.ad_campaign WHERE account_id = $1 AND once = $2"
        ))
        .bind(account)
        .bind(&key)
        .fetch_optional(&self.db)
        .await?
        {
            return Ok(campaign_json(&row));
        }
        let mut tx = self.db.begin().await?;
        // The wallet is locked from here, so two campaigns made at once are counted one after the other.
        tara_wallet::charge_in(&mut tx, account, input.budget, &key, "ads_campaign").await?;
        let today: i64 = sqlx::query_scalar("SELECT count(*) FROM core.ad_campaign WHERE account_id = $1 AND created_at > now() - interval '1 day'")
            .bind(account)
            .fetch_one(&mut *tx)
            .await?;
        let open: i64 = sqlx::query_scalar("SELECT count(*) FROM core.ad_campaign WHERE account_id = $1 AND status <> 'ended'")
            .bind(account)
            .fetch_one(&mut *tx)
            .await?;
        if today >= rules::CAMPAIGNS_PER_DAY || open >= rules::OPEN_CAMPAIGNS {
            return Err(Error(StatusCode::TOO_MANY_REQUESTS, "Too many campaigns; end one or try tomorrow".into()));
        }
        let id = Uuid::new_v4();
        sqlx::query(
            "INSERT INTO core.ad_campaign (id, account_id, name, title, body, url, model, bid_micro, budget, once)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)",
        )
        .bind(id)
        .bind(account)
        .bind(&name)
        .bind(&title)
        .bind(&body)
        .bind(&url)
        .bind(model.key())
        .bind(bid)
        .bind(input.budget)
        .bind(&key)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        self.campaign(account, id).await
    }

    pub async fn campaigns(&self, account: Uuid) -> Result<Value> {
        let rows = sqlx::query(&format!(
            "SELECT {CAMPAIGN}, to_char(created_at AT TIME ZONE 'UTC', {AT}) AS created FROM core.ad_campaign
             WHERE account_id = $1 ORDER BY created_at DESC LIMIT 100"
        ))
        .bind(account)
        .fetch_all(&self.db)
        .await?;
        Ok(json!({"campaigns": rows.iter().map(campaign_json).collect::<Vec<_>>()}))
    }

    pub async fn campaign(&self, account: Uuid, id: Uuid) -> Result<Value> {
        sqlx::query(&format!(
            "SELECT {CAMPAIGN}, to_char(created_at AT TIME ZONE 'UTC', {AT}) AS created FROM core.ad_campaign WHERE id = $1 AND account_id = $2"
        ))
        .bind(id)
        .bind(account)
        .fetch_optional(&self.db)
        .await?
        .map(|r| campaign_json(&r))
        .ok_or_else(|| missing("campaign"))
    }

    /// Pauses or resumes. An ended or hidden campaign stays as it is.
    pub async fn set_paused(&self, account: Uuid, id: Uuid, paused: bool) -> Result<Value> {
        let (from, to) = if paused { ("active", "paused") } else { ("paused", "active") };
        let done = sqlx::query("UPDATE core.ad_campaign SET status = $4 WHERE id = $1 AND account_id = $2 AND status = $3")
            .bind(id)
            .bind(account)
            .bind(from)
            .bind(to)
            .execute(&self.db)
            .await?;
        if done.rows_affected() == 0 {
            self.campaign(account, id).await?;
            return Err(bad(if paused {
                "Only a running campaign can be paused"
            } else {
                "Only a paused campaign can be resumed"
            }));
        }
        self.campaign(account, id).await
    }

    /// Ends a campaign and gives back the budget not spent, as paid credit, once.
    pub async fn end_campaign(&self, account: Uuid, id: Uuid) -> Result<Value> {
        let mut tx = self.db.begin().await?;
        let row = sqlx::query("SELECT budget, spent_micro, status, refunded FROM core.ad_campaign WHERE id = $1 AND account_id = $2 FOR UPDATE")
            .bind(id)
            .bind(account)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or_else(|| missing("campaign"))?;
        if row.get::<String, _>("status") == "ended" {
            return Err(bad("That campaign has already ended"));
        }
        let left = rules::remaining_units(row.get("budget"), row.get("spent_micro"));
        if left > 0 {
            tara_wallet::grant_in(&mut tx, account, left, &format!("ads:refund:{id}"), "ads_refund").await?;
        }
        sqlx::query("UPDATE core.ad_campaign SET status = 'ended', ended_at = now(), refunded = $2 WHERE id = $1")
            .bind(id)
            .bind(left)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        self.campaign(account, id).await
    }

    /// The advertiser says a click turned into something (CPA). Counts once per click, and only for their own campaign.
    pub async fn report_action(&self, account: Uuid, impression: Uuid) -> Result<Value> {
        let mut tx = self.db.begin().await?;
        let row = sqlx::query(
            "SELECT i.creator_id, i.clicked_at IS NOT NULL AS clicked, i.action_at IS NOT NULL AS acted, c.id AS campaign, c.model, c.bid_micro
             FROM core.ad_impression i JOIN core.ad_campaign c ON c.id = i.campaign_id
             WHERE i.id = $1 AND c.account_id = $2 FOR UPDATE OF i",
        )
        .bind(impression)
        .bind(account)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| missing("click"))?;
        if !row.get::<bool, _>("clicked") {
            return Err(bad("That ad was never clicked"));
        }
        if row.get::<bool, _>("acted") {
            return Ok(json!({"counted": false, "reason": "already reported"}));
        }
        let model = Model::parse(&row.get::<String, _>("model"))?;
        let campaign: Uuid = row.get("campaign");
        let cost = rules::cost(model, row.get("bid_micro"), Event::Action);
        let billed = bill(&mut tx, campaign, cost, Event::Action).await?;
        let share = if billed { rules::creator_share(cost) } else { 0 };
        if let Some(creator) = row.get::<Option<Uuid>, _>("creator_id") {
            credit(&mut tx, creator, share).await?;
        }
        sqlx::query("UPDATE core.ad_impression SET action_at = now(), cost_micro = cost_micro + $2, creator_micro = creator_micro + $3 WHERE id = $1")
            .bind(impression)
            .bind(if billed { cost } else { 0 })
            .bind(share)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(json!({"counted": billed || cost == 0, "chargedMicro": if billed { cost } else { 0 }}))
    }

    // ---- Showing ads ----

    /// The ad to show `viewer` now, on `creator`'s placement if that creator exists. Showing is an impression and
    /// is billed here for CPM; nothing is shown to the advertiser's own account, twice in an hour, or past the
    /// viewer's daily limit. Returns `{"ad": null}` when there is nothing to show.
    pub async fn serve(&self, viewer: Uuid, creator: Option<Uuid>) -> Result<Value> {
        let seen: i64 = sqlx::query_scalar("SELECT count(*) FROM core.ad_impression WHERE viewer_id = $1 AND created_at > now() - interval '1 day'")
            .bind(viewer)
            .fetch_one(&self.db)
            .await?;
        if seen >= rules::VIEWS_PER_DAY {
            return Ok(json!({"ad": null}));
        }
        let creator = match creator {
            Some(c) if c != viewer => {
                sqlx::query_scalar::<_, Uuid>("SELECT account_id FROM core.ad_creator WHERE account_id = $1")
                    .bind(c)
                    .fetch_optional(&self.db)
                    .await?
            }
            _ => None,
        };
        let mut tx = self.db.begin().await?;
        let row = sqlx::query(
            "SELECT c.id, c.title, c.body, c.url, c.model, c.bid_micro FROM core.ad_campaign c
             WHERE c.status = 'active' AND c.account_id <> $1
               AND c.budget * 1000000 - c.spent_micro >= CASE c.model WHEN 'cpm' THEN c.bid_micro / 1000 ELSE c.bid_micro END
               AND NOT EXISTS (SELECT 1 FROM core.ad_impression i WHERE i.campaign_id = c.id AND i.viewer_id = $1
                               AND i.created_at > now() - make_interval(hours => $2))
             ORDER BY CASE c.model WHEN 'cpc' THEN c.bid_micro * 20 ELSE c.bid_micro END DESC, random()
             LIMIT 1",
        )
        .bind(viewer)
        .bind(rules::REPEAT_HOURS)
        .fetch_optional(&mut *tx)
        .await?;
        let Some(row) = row else {
            return Ok(json!({"ad": null}));
        };
        let id: Uuid = row.get("id");
        let model = Model::parse(&row.get::<String, _>("model"))?;
        let cost = rules::cost(model, row.get("bid_micro"), Event::Impression);
        let billed = bill(&mut tx, id, cost, Event::Impression).await?;
        if !billed {
            return Ok(json!({"ad": null}));
        }
        let share = rules::creator_share(cost);
        if let Some(creator) = creator {
            credit(&mut tx, creator, share).await?;
        }
        let impression = Uuid::new_v4();
        sqlx::query("INSERT INTO core.ad_impression (id, campaign_id, creator_id, viewer_id, cost_micro, creator_micro) VALUES ($1, $2, $3, $4, $5, $6)")
            .bind(impression)
            .bind(id)
            .bind(creator)
            .bind(viewer)
            .bind(cost)
            .bind(if creator.is_some() { share } else { 0 })
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        let url: String = row.get("url");
        let host = url.trim_start_matches("https://").split(['/', '?', '#']).next().unwrap_or("").to_string();
        Ok(json!({"ad": {
            "label": "Ad", "id": impression, "title": row.get::<String, _>("title"), "body": row.get::<String, _>("body"),
            "host": host, "click": format!("/v1/ads/c/{impression}"),
        }}))
    }

    /// A click on a shown ad: counted once, within a day, and billed for CPC. Returns the advertiser's address. The
    /// id is the capability, so no sign-in is asked.
    pub async fn click(&self, impression: Uuid) -> Result<String> {
        let mut tx = self.db.begin().await?;
        let row = sqlx::query(
            "SELECT i.creator_id, i.clicked_at IS NOT NULL AS clicked, i.created_at > now() - make_interval(hours => $2) AS fresh,
                    c.id AS campaign, c.model, c.bid_micro, c.url
             FROM core.ad_impression i JOIN core.ad_campaign c ON c.id = i.campaign_id WHERE i.id = $1 FOR UPDATE OF i",
        )
        .bind(impression)
        .bind(rules::CLICK_HOURS)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| missing("ad"))?;
        let url: String = row.get("url");
        if row.get::<bool, _>("clicked") || !row.get::<bool, _>("fresh") {
            return Ok(url);
        }
        let model = Model::parse(&row.get::<String, _>("model"))?;
        let cost = rules::cost(model, row.get("bid_micro"), Event::Click);
        let billed = bill(&mut tx, row.get("campaign"), cost, Event::Click).await?;
        let share = if billed { rules::creator_share(cost) } else { 0 };
        if let Some(creator) = row.get::<Option<Uuid>, _>("creator_id") {
            credit(&mut tx, creator, share).await?;
        }
        sqlx::query("UPDATE core.ad_impression SET clicked_at = now(), cost_micro = cost_micro + $2, creator_micro = creator_micro + $3 WHERE id = $1")
            .bind(impression)
            .bind(if billed { cost } else { 0 })
            .bind(share)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(url)
    }

    // ---- Creators ----

    pub async fn creator(&self, account: Uuid) -> Result<Value> {
        let row = sqlx::query("SELECT method, holder, details, status, note, earned_micro, held_micro, paid_micro FROM core.ad_creator WHERE account_id = $1")
            .bind(account)
            .fetch_optional(&self.db)
            .await?;
        let payouts = sqlx::query(&format!(
            "SELECT id, amount, status, reference, note, to_char(created_at AT TIME ZONE 'UTC', {AT}) AS created
             FROM core.ad_payout WHERE account_id = $1 ORDER BY created_at DESC LIMIT 50"
        ))
        .bind(account)
        .fetch_all(&self.db)
        .await?;
        let payouts: Vec<Value> = payouts
            .iter()
            .map(|p| {
                json!({"id": p.get::<Uuid, _>("id"), "amount": p.get::<i64, _>("amount"), "status": p.get::<String, _>("status"),
                       "reference": p.get::<String, _>("reference"), "note": p.get::<String, _>("note"), "created": p.get::<String, _>("created")})
            })
            .collect();
        let placement = account;
        let Some(r) = row else {
            return Ok(
                json!({"profile": "none", "placement": placement, "earned": 0, "available": 0, "held": 0, "paid": 0, "minPayout": rules::MIN_PAYOUT, "payouts": payouts, "creatorBps": rules::CREATOR_BPS}),
            );
        };
        let (earned, held, paid): (i64, i64, i64) = (r.get("earned_micro"), r.get("held_micro"), r.get("paid_micro"));
        let details: String = r.get("details");
        let hint: String = details.chars().rev().take(4).collect::<Vec<_>>().into_iter().rev().collect();
        Ok(json!({
            "profile": r.get::<String, _>("status"), "note": r.get::<String, _>("note"), "placement": placement,
            "method": r.get::<String, _>("method"), "holder": r.get::<String, _>("holder"), "detailsEnd": hint,
            "earned": earned / MICRO, "available": rules::available_units(earned, held, paid), "held": held / MICRO, "paid": paid / MICRO,
            "minPayout": rules::MIN_PAYOUT, "creatorBps": rules::CREATOR_BPS, "payouts": payouts,
        }))
    }

    /// Saves where to pay. Staff check it again each time it changes; a payout waiting blocks a change.
    pub async fn set_profile(&self, account: Uuid, method: &str, holder: &str, details: &str) -> Result<Value> {
        let (method, holder, details) = rules::profile(method, holder, details)?;
        let mut tx = self.db.begin().await?;
        sqlx::query("INSERT INTO core.ad_creator (account_id) VALUES ($1) ON CONFLICT DO NOTHING")
            .bind(account)
            .execute(&mut *tx)
            .await?;
        let waiting: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM core.ad_payout WHERE account_id = $1 AND status = 'pending')")
            .bind(account)
            .fetch_one(&mut *tx)
            .await?;
        if waiting {
            return Err(bad("A payout is waiting; change your payment details after it is paid"));
        }
        sqlx::query(
            "UPDATE core.ad_creator SET method = $2, holder = $3, details = $4, status = 'pending', note = '', reviewed_by = NULL,
                    reviewed_at = NULL, updated_at = now() WHERE account_id = $1",
        )
        .bind(account)
        .bind(&method)
        .bind(&holder)
        .bind(&details)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        self.creator(account).await
    }

    /// Asks staff to pay `amount` units (the details are copied as they are now). One waiting at a time.
    pub async fn request_payout(&self, account: Uuid, amount: i64, once: &str) -> Result<Value> {
        if !(rules::MIN_PAYOUT..=rules::MAX_PAYOUT).contains(&amount) {
            return Err(bad("A payout is 10,000 to 500,000 units ($10 to $500)"));
        }
        let key = format!("payout:{once}");
        let mut tx = self.db.begin().await?;
        let row =
            sqlx::query("SELECT method, holder, details, status, earned_micro, held_micro, paid_micro FROM core.ad_creator WHERE account_id = $1 FOR UPDATE")
                .bind(account)
                .fetch_optional(&mut *tx)
                .await?
                .ok_or_else(|| bad("Add your payment details first"))?;
        let again: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM core.ad_payout WHERE account_id = $1 AND once = $2)")
            .bind(account)
            .bind(&key)
            .fetch_one(&mut *tx)
            .await?;
        if again {
            drop(tx);
            return self.creator(account).await;
        }
        if row.get::<String, _>("status") != "approved" {
            return Err(bad("Your payment details have not been approved yet"));
        }
        let waiting: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM core.ad_payout WHERE account_id = $1 AND status = 'pending')")
            .bind(account)
            .fetch_one(&mut *tx)
            .await?;
        if waiting {
            return Err(bad("You already have a payout waiting"));
        }
        if amount > rules::available_units(row.get("earned_micro"), row.get("held_micro"), row.get("paid_micro")) {
            return Err(bad("That is more than you have earned and not yet asked for"));
        }
        sqlx::query("UPDATE core.ad_creator SET held_micro = held_micro + $2, updated_at = now() WHERE account_id = $1")
            .bind(account)
            .bind(amount * MICRO)
            .execute(&mut *tx)
            .await?;
        sqlx::query("INSERT INTO core.ad_payout (id, account_id, amount, method, holder, details, once) VALUES ($1, $2, $3, $4, $5, $6, $7)")
            .bind(Uuid::new_v4())
            .bind(account)
            .bind(amount)
            .bind(row.get::<String, _>("method"))
            .bind(row.get::<String, _>("holder"))
            .bind(row.get::<String, _>("details"))
            .bind(&key)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        self.creator(account).await
    }
}

/// Counts an event against a campaign's budget, once, atomically: false if it would pass the budget or the
/// campaign is ended or hidden. A free event (no cost) is always counted.
async fn bill(tx: &mut sqlx::Transaction<'_, sqlx::Postgres>, campaign: Uuid, cost: i64, event: Event) -> Result<bool> {
    let (i, c, a): (i64, i64, i64) = match event {
        Event::Impression => (1, 0, 0),
        Event::Click => (0, 1, 0),
        Event::Action => (0, 0, 1),
    };
    let done = sqlx::query(
        "UPDATE core.ad_campaign SET spent_micro = spent_micro + $2, impressions = impressions + $3, clicks = clicks + $4, actions = actions + $5
         WHERE id = $1 AND status IN ('active', 'paused') AND spent_micro + $2 <= budget * 1000000",
    )
    .bind(campaign)
    .bind(cost)
    .bind(i)
    .bind(c)
    .bind(a)
    .execute(&mut **tx)
    .await?;
    Ok(done.rows_affected() == 1)
}

async fn credit(tx: &mut sqlx::Transaction<'_, sqlx::Postgres>, creator: Uuid, micro: i64) -> Result<()> {
    if micro > 0 {
        sqlx::query("UPDATE core.ad_creator SET earned_micro = earned_micro + $2 WHERE account_id = $1")
            .bind(creator)
            .bind(micro)
            .execute(&mut **tx)
            .await?;
    }
    Ok(())
}
