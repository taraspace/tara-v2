//! Tara Ads in HQ: check a creator's payment profile, then pay each payout off-site and record the reference.
//! What may change is decided in `tara_ads::staff`; each change has an audit row (category money) saved with it,
//! which holds the outcome and never the payment details.
use axum::{
    Json,
    extract::{Extension, Path, State},
};
use serde::Deserialize;
use serde_json::Value;
use tara_ads::staff::{self, Decided};
use tara_db::{Error, Result, StatusCode};
use uuid::Uuid;

use super::reason;
use crate::{
    Hq,
    access::Staff,
    audit::{self, Change, Origin},
};

pub async fn list(State(hq): State<Hq>, Extension(_by): Extension<Staff>) -> Result<Json<Value>> {
    Ok(Json(staff::overview(&hq.db).await?))
}

#[derive(Deserialize)]
pub struct Decision {
    approve: bool,
    /// Shown to the creator; a rejection needs one.
    #[serde(default)]
    note: String,
    /// For a payout: the bank or wallet reference of the payment made.
    #[serde(default)]
    reference: String,
    reason: String,
}

fn id(raw: &str) -> Result<Uuid> {
    raw.parse().map_err(|_| Error(StatusCode::NOT_FOUND, "There is no such thing".into()))
}

/// Nobody decides their own, except an owner: while there is one person, nobody else could.
fn not_own(by: &Staff, account: Uuid) -> Result<()> {
    if account == by.user_id && !by.owner {
        return Err(Error(StatusCode::FORBIDDEN, "Ask someone else to decide this; it is your own".into()));
    }
    Ok(())
}

async fn finish(
    mut tx: sqlx::Transaction<'_, sqlx::Postgres>,
    by: &Staff,
    origin: &Origin,
    action: &str,
    target: Uuid,
    why: &str,
    decided: Decided,
) -> Result<Json<Value>> {
    not_own(by, decided.account)?;
    audit::write(
        &mut tx,
        Some(by),
        origin,
        Change {
            category: "money",
            action,
            target: &target.to_string(),
            before: decided.before,
            after: decided.after.clone(),
            reason: why,
        },
    )
    .await?;
    tx.commit().await?;
    Ok(Json(decided.after))
}

/// A creator's payment profile (the path names the creator's account).
pub async fn profile(
    State(hq): State<Hq>,
    Extension(by): Extension<Staff>,
    Extension(origin): Extension<Origin>,
    Path(raw): Path<String>,
    Json(input): Json<Decision>,
) -> Result<Json<Value>> {
    let target = id(&raw)?;
    let why = reason(&input.reason)?;
    let action = if input.approve { "ads.profile.approve" } else { "ads.profile.reject" };
    let mut tx = hq.db.begin().await?;
    let decided = staff::review_profile(&mut tx, target, input.approve, &input.note, by.user_id).await?;
    finish(tx, &by, &origin, action, target, why, decided).await
}

/// A payout: approve means "paid", with the payment's reference.
pub async fn payout(
    State(hq): State<Hq>,
    Extension(by): Extension<Staff>,
    Extension(origin): Extension<Origin>,
    Path(raw): Path<String>,
    Json(input): Json<Decision>,
) -> Result<Json<Value>> {
    let target = id(&raw)?;
    let why = reason(&input.reason)?;
    let action = if input.approve { "ads.payout.paid" } else { "ads.payout.reject" };
    let mut tx = hq.db.begin().await?;
    let decided = staff::review_payout(&mut tx, target, input.approve, &input.reference, &input.note, by.user_id).await?;
    finish(tx, &by, &origin, action, target, why, decided).await
}
