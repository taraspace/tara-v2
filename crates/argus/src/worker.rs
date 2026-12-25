//! Reads queued pictures. Every copy of the core runs this; a picture is claimed with `SKIP LOCKED`, so each is read
//! once. The model call goes through Tara Gateway as the picture's owner, so their credit pays for it and a person
//! without credit gets a failed picture that says so, which they may retry.
use std::{sync::Arc, time::Duration};

use base64::Engine;
use serde::Deserialize;
use serde_json::{Value, json};
use tara_db::Result;
use tokio::sync::Semaphore;
use uuid::Uuid;

use crate::{Argus, key, rules};

/// Pictures read at once on one copy of the core.
const AT_ONCE: usize = 4;
/// A picture still `reading` this long after it started was left by a copy that stopped.
const STALE: &str = "10 minutes";
const MAX_ATTEMPTS: i16 = 3;
const MAX_FINDINGS: usize = 8;

struct Claimed {
    id: Uuid,
    project: Uuid,
    account: Uuid,
    content_type: String,
    context: String,
    alert_at: i16,
}

#[derive(Deserialize)]
struct Reading {
    #[serde(default)]
    summary: String,
    #[serde(default)]
    findings: Vec<Finding>,
}

#[derive(Deserialize)]
struct Finding {
    label: String,
    #[serde(default)]
    kind: String,
    #[serde(default)]
    confidence: f64,
    #[serde(default)]
    description: String,
}

impl Argus {
    /// Runs for the life of the core. Off without a database.
    pub async fn work(self) {
        let Ok(db) = self.db().cloned() else { return };
        let slots = Arc::new(Semaphore::new(AT_ONCE));
        let mut last_recover = std::time::Instant::now() - Duration::from_secs(3600);
        loop {
            if last_recover.elapsed() > Duration::from_secs(60) {
                if let Err(error) = recover(&db).await {
                    tracing::error!(error = %error.1, "argus could not recover stale pictures");
                }
                last_recover = std::time::Instant::now();
            }
            let Ok(slot) = slots.clone().acquire_owned().await else { return };
            match self.claim(&db).await {
                Ok(Some(claimed)) => {
                    let argus = self.clone();
                    tokio::spawn(async move {
                        argus.read(claimed).await;
                        drop(slot);
                    });
                }
                Ok(None) => {
                    drop(slot);
                    tokio::time::sleep(Duration::from_secs(1)).await;
                }
                Err(error) => {
                    drop(slot);
                    tracing::error!(error = %error.1, "argus could not claim a picture");
                    tokio::time::sleep(Duration::from_secs(5)).await;
                }
            }
        }
    }

    async fn claim(&self, db: &sqlx::PgPool) -> Result<Option<Claimed>> {
        let row: Option<(Uuid, Uuid, Uuid, String)> = sqlx::query_as(
            "UPDATE argus.upload SET status = 'reading', attempts = attempts + 1, started_at = now()
             WHERE id = (SELECT id FROM argus.upload WHERE status = 'queued' ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED)
             RETURNING id, project, account, content_type",
        )
        .fetch_optional(db)
        .await?;
        let Some((id, project, account, content_type)) = row else { return Ok(None) };
        let (name, description, alert_at): (String, String, i16) = sqlx::query_as("SELECT name, description, alert_at FROM argus.project WHERE id = $1")
            .bind(project)
            .fetch_one(db)
            .await?;
        Ok(Some(Claimed {
            id,
            project,
            account,
            content_type,
            context: format!("The project is \"{name}\". {description}"),
            alert_at,
        }))
    }

    async fn read(&self, claimed: Claimed) {
        let timer = std::time::Instant::now();
        let outcome = self.look(&claimed).await;
        let Ok(db) = self.db() else { return };
        let (ok, tokens, error) = match &outcome {
            Ok((_, tokens)) => (true, *tokens, None),
            Err(problem) => (false, None, Some(problem.as_str())),
        };
        self.record(
            db,
            &claimed,
            "model",
            "Read the picture",
            Some(&self.model),
            ok,
            timer.elapsed().as_millis() as i32,
            tokens,
            0,
            error,
        )
        .await;
        let saved = match outcome {
            Ok((reading, _)) => {
                let timer = std::time::Instant::now();
                let wrote = reading.findings.len().min(MAX_FINDINGS) as i32;
                let saved = self.save(db, &claimed, reading).await;
                let failed = saved.as_ref().err().map(|error| error.1.clone());
                self.record(
                    db,
                    &claimed,
                    "code",
                    "Check and keep observations",
                    None,
                    saved.is_ok(),
                    timer.elapsed().as_millis() as i32,
                    None,
                    wrote,
                    failed.as_deref(),
                )
                .await;
                saved
            }
            Err(problem) => {
                tracing::warn!(upload = %claimed.id, account = %claimed.account, "argus could not read a picture");
                sqlx::query("UPDATE argus.upload SET status = 'failed', error = $2, done_at = now() WHERE id = $1")
                    .bind(claimed.id)
                    .bind(problem.chars().take(300).collect::<String>())
                    .execute(db)
                    .await
                    .map(|_| ())
                    .map_err(Into::into)
            }
        };
        if let Err(error) = saved {
            tracing::error!(error = %error.1, upload = %claimed.id, "argus could not save a reading");
        }
    }

    /// Asks the model what it sees. The error is for the person: it names the cause, never the picture.
    async fn look(&self, claimed: &Claimed) -> std::result::Result<(Reading, Option<(i32, i32)>), String> {
        let bytes = self
            .storage
            .get(&key(claimed.account, claimed.id))
            .await
            .map_err(|_| "The picture could not be read from storage".to_string())?;
        let data = base64::engine::general_purpose::STANDARD.encode(&bytes);
        let prompt = format!(
            "You are the perception stage of a monitoring system. {}\n\
             Look at the picture. List visible defects (damage, wear, leaks, hazards, anything wrong) and notable objects, \
             at most {MAX_FINDINGS}, each with a calibrated confidence from 0 to 100. \
             Answer with JSON only, no other text: {{\"summary\": \"one sentence\", \"findings\": \
             [{{\"label\": \"short name\", \"kind\": \"defect\" or \"object\", \"confidence\": 0-100, \"description\": \"one sentence\"}}]}}. \
             If nothing notable is visible, return an empty findings list. Do not identify people.",
            claimed.context
        );
        let body = json!({
            "model": self.model,
            "max_completion_tokens": 1200,
            "messages": [{"role": "user", "content": [
                {"type": "text", "text": prompt},
                {"type": "image_url", "image_url": {"url": format!("data:{};base64,{data}", claimed.content_type)}},
            ]}],
        });
        let user = tara_auth::User {
            id: claimed.account,
            role: "user".into(),
            via: tara_auth::Via::Session,
            key_kind: None,
            key_id: None,
            actor: None,
            scopes: Vec::new(),
        };
        let response = tara_gateway::chat(self.gateway.clone(), user, body)
            .await
            .map_err(|error| match error.0.as_u16() {
                402 => "Not enough credit to read this picture".to_string(),
                _ => format!("The model could not read the picture: {}", error.1),
            })?;
        let status = response.status();
        let bytes = axum::body::to_bytes(response.into_body(), 4 * 1024 * 1024)
            .await
            .map_err(|_| "The model's answer was too long".to_string())?;
        let answer: Value = serde_json::from_slice(&bytes).map_err(|_| "The model's answer was not readable".to_string())?;
        if !status.is_success() {
            return Err(match status.as_u16() {
                402 => "Not enough credit to read this picture".into(),
                _ => format!("The model could not read the picture ({status})"),
            });
        }
        let text = answer["choices"][0]["message"]["content"].as_str().unwrap_or_default();
        let tokens = match (answer["usage"]["prompt_tokens"].as_i64(), answer["usage"]["completion_tokens"].as_i64()) {
            (Some(a), Some(b)) => Some((a as i32, b as i32)),
            _ => None,
        };
        parse(text)
            .map(|reading| (reading, tokens))
            .ok_or_else(|| "The model did not answer in the expected form".to_string())
    }

    /// Records one step. A step that cannot be written is only logged: reading a picture never fails because of it.
    #[allow(clippy::too_many_arguments)]
    async fn record(
        &self,
        db: &sqlx::PgPool,
        claimed: &Claimed,
        kind: &str,
        name: &str,
        model: Option<&str>,
        ok: bool,
        ms: i32,
        tokens: Option<(i32, i32)>,
        wrote: i32,
        error: Option<&str>,
    ) {
        let result = sqlx::query(
            "INSERT INTO argus.trace (id, project, upload, account, kind, name, model, ok, ms, tokens_in, tokens_out, wrote, error, at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, now() - $9 * interval '1 millisecond')",
        )
        .bind(Uuid::new_v4())
        .bind(claimed.project)
        .bind(claimed.id)
        .bind(claimed.account)
        .bind(kind)
        .bind(name)
        .bind(model)
        .bind(ok)
        .bind(ms)
        .bind(tokens.map(|t| t.0))
        .bind(tokens.map(|t| t.1))
        .bind(wrote)
        .bind(error.map(|e| e.chars().take(300).collect::<String>()))
        .execute(db)
        .await;
        if let Err(error) = result {
            tracing::warn!(%error, "argus could not record a step");
        }
    }

    async fn save(&self, db: &sqlx::PgPool, claimed: &Claimed, reading: Reading) -> Result<()> {
        let mut tx = db.begin().await?;
        let mut strongest: Option<(Uuid, i16, String)> = None;
        for finding in reading.findings.into_iter().take(MAX_FINDINGS) {
            let label: String = finding.label.trim().chars().filter(|c| !c.is_control()).take(120).collect();
            if label.is_empty() || label.eq_ignore_ascii_case("none") {
                continue;
            }
            let kind = if finding.kind.eq_ignore_ascii_case("defect") { "defect" } else { "object" };
            // Some models answer 0-1, others 0-100.
            let confidence = if finding.confidence <= 1.0 {
                finding.confidence * 100.0
            } else {
                finding.confidence
            };
            let confidence = confidence.round().clamp(0.0, 100.0) as i16;
            let description: String = finding.description.trim().chars().filter(|c| !c.is_control()).take(500).collect();
            let id = Uuid::new_v4();
            sqlx::query(
                "INSERT INTO argus.observation (id, upload, project, account, label, kind, confidence, description)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8)",
            )
            .bind(id)
            .bind(claimed.id)
            .bind(claimed.project)
            .bind(claimed.account)
            .bind(&label)
            .bind(kind)
            .bind(confidence)
            .bind(&description)
            .execute(&mut *tx)
            .await?;
            if kind == "defect" && confidence >= claimed.alert_at && strongest.as_ref().is_none_or(|(_, best, _)| confidence > *best) {
                strongest = Some((id, confidence, label));
            }
        }
        if let Some((observation, confidence, label)) = strongest {
            sqlx::query("INSERT INTO argus.alert (id, project, upload, observation, account, title, severity) VALUES ($1, $2, $3, $4, $5, $6, $7)")
                .bind(Uuid::new_v4())
                .bind(claimed.project)
                .bind(claimed.id)
                .bind(observation)
                .bind(claimed.account)
                .bind(label)
                .bind(rules::severity(confidence))
                .execute(&mut *tx)
                .await?;
        }
        let summary: String = reading.summary.trim().chars().filter(|c| !c.is_control()).take(500).collect();
        sqlx::query("UPDATE argus.upload SET status = 'done', summary = $2, error = NULL, done_at = now() WHERE id = $1")
            .bind(claimed.id)
            .bind(summary)
            .execute(&mut *tx)
            .await?;
        sqlx::query("UPDATE argus.project SET updated_at = now() WHERE id = $1")
            .bind(claimed.project)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(())
    }
}

/// Pictures left `reading` by a copy that stopped go back in the queue, or fail after a few tries.
async fn recover(db: &sqlx::PgPool) -> Result<()> {
    sqlx::query(&format!(
        "UPDATE argus.upload SET status = CASE WHEN attempts >= {MAX_ATTEMPTS} THEN 'failed' ELSE 'queued' END,
            error = CASE WHEN attempts >= {MAX_ATTEMPTS} THEN 'Reading stopped too many times' ELSE error END
         WHERE status = 'reading' AND started_at < now() - interval '{STALE}'"
    ))
    .execute(db)
    .await?;
    Ok(())
}

/// The JSON in a model's answer, even when wrapped in a code fence or words.
fn parse(text: &str) -> Option<Reading> {
    let start = text.find('{')?;
    let end = text.rfind('}')?;
    serde_json::from_str(text.get(start..=end)?).ok()
}

#[cfg(test)]
mod tests {
    use super::parse;

    #[test]
    fn reads_json_inside_words() {
        let reading =
            parse("Here:\n```json\n{\"summary\":\"a pipe\",\"findings\":[{\"label\":\"rust\",\"kind\":\"defect\",\"confidence\":0.8}]}\n```").unwrap();
        assert_eq!(reading.findings.len(), 1);
        assert_eq!(reading.summary, "a pipe");
        assert!(parse("no json here").is_none());
    }
}
