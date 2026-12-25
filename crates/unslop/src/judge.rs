//! The model's look at a video: a still and a strip of frames go to a vision model through Tara Gateway as the
//! uploader, so the gateway bills the model's own price on their credit. The title, caption and pictures are data.
use base64::{Engine as _, engine::general_purpose::STANDARD};
use serde_json::{Value, json};
use tara_db::{Error, Result, StatusCode};
use uuid::Uuid;

use crate::{Unslop, rules};

fn jpeg(bytes: &[u8]) -> Value {
    json!({"type": "image_url", "image_url": {"url": format!("data:image/jpeg;base64,{}", STANDARD.encode(bytes))}})
}

impl Unslop {
    /// Asks the model, then keeps its verdict on the video: `live` if it is safe and scores well, else `rejected`.
    /// A model or credit failure leaves the video `pending`.
    pub(crate) async fn judge(&self, account: Uuid, id: Uuid, title: &str, caption: &str, poster: &[u8], sheet: &[u8]) -> Result<()> {
        let body = json!({
            "model": self.model,
            "max_completion_tokens": 600,
            "messages": [{"role": "user", "content": [
                {"type": "text", "text": format!("{}\n\nTitle (data): {title}\nCaption (data): {caption}", rules::JUDGE)},
                jpeg(poster),
                jpeg(sheet),
            ]}],
        });
        let user = tara_auth::User {
            id: account,
            role: "user".into(),
            via: tara_auth::Via::Session,
            key_kind: None,
            key_id: None,
            actor: None,
            scopes: Vec::new(),
        };
        let response = tara_gateway::chat(self.gateway.clone(), user, body).await?;
        let status = response.status();
        let bytes = axum::body::to_bytes(response.into_body(), 4 << 20)
            .await
            .map_err(|_| Error(StatusCode::BAD_GATEWAY, "The judge did not answer".into()))?;
        if status == StatusCode::PAYMENT_REQUIRED {
            return Err(Error(StatusCode::PAYMENT_REQUIRED, "Not enough credit to judge this video".into()));
        }
        if !status.is_success() {
            return Err(Error(StatusCode::BAD_GATEWAY, "The judge is not available".into()));
        }
        let answer: Value = serde_json::from_slice(&bytes).map_err(|_| Error(StatusCode::BAD_GATEWAY, "The judge answered badly".into()))?;
        let text = answer["choices"][0]["message"]["content"].as_str().unwrap_or_default();
        let judgement = rules::parse(text).ok_or_else(|| Error(StatusCode::BAD_GATEWAY, "The judge's answer could not be read".into()))?;
        let (shown, score, verdict) = rules::decide(&judgement);
        sqlx::query("UPDATE core.unslop_video SET status = $2, score = $3, verdict = $4, rated_at = now() WHERE id = $1 AND status = 'pending'")
            .bind(id)
            .bind(if shown { "live" } else { "rejected" })
            .bind(i32::try_from(score).unwrap_or(0))
            .bind(verdict)
            .execute(&self.db)
            .await?;
        Ok(())
    }
}
