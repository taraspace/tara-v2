//! TaraTeam's scheduler: whether it keeps up, and which runs failed or were skipped lately and why.
use axum::{Json, extract::State};
use serde_json::Value;
use tara_db::Result;
use tara_team::Team;

use crate::Hq;

pub async fn view(State(hq): State<Hq>) -> Result<Json<Value>> {
    Ok(Json(Team::new(hq.db.clone()).health().await?))
}
