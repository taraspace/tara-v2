//! Sarvam's translation and document reading. No public route of their own: the Interpreter and Tara's tools call them
//! here, so the credit is held and charged like any other model.
use std::{sync::Arc, time::Duration};

use serde_json::{Value, json};
use tara_auth::User;
use tara_db::{Error, Result, StatusCode, bad};

use crate::{
    Gateway,
    call::{self, detached},
    request::token_cost,
};

/// The most `sarvam-translate` takes at once, and the most one request here may hold.
const PIECE_CHARS: usize = 2000;
const MAX_CHARS: usize = 20_000;
/// The most pages one reading job takes.
pub const MAX_DOCUMENT_PAGES: i64 = 30;
const TIMEOUT: Duration = Duration::from_secs(60);
/// A reading job is asked after this often, this many times.
const POLL: Duration = Duration::from_secs(3);
const POLLS: usize = 80;

/// Cut at the last line, sentence or space that fits.
fn pieces(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut rest: Vec<char> = text.chars().collect();
    while rest.len() > PIECE_CHARS {
        let fits = &rest[..PIECE_CHARS];
        let cut = fits
            .iter()
            .rposition(|c| matches!(c, '\n' | '.' | '?' | '!' | '।'))
            .or_else(|| fits.iter().rposition(|c| c.is_whitespace()))
            .map_or(PIECE_CHARS, |at| at + 1);
        out.push(rest.drain(..cut).collect());
    }
    out.push(rest.into_iter().collect());
    out
}

/// `text` in the `target` language. Languages are tags such as `en-IN` and `ta-IN`.
pub async fn translate(gateway: Arc<Gateway>, user: User, model: &str, text: &str, source: &str, target: &str) -> Result<String> {
    let chars = text.chars().count();
    if chars == 0 || chars > MAX_CHARS {
        return Err(bad("The text to translate is 1 to 20,000 characters"));
    }
    let table = gateway.table();
    call::expect(&table, model, "translate")?;
    let (rate, _) = table.price(model).and_then(|p| p.rates()).ok_or_else(call::unpriced)?;
    let cost = token_cost(chars as i64, 0, rate, 0).ok_or_else(|| bad("Request is too large"))?.max(1);
    let mut meter = call::open(gateway, &user, model, cost).await?;
    let (cut, source, target) = (pieces(text), source.to_owned(), target.to_owned());
    detached(async move {
        let replies = meter
            .call(&table, "translate", TIMEOUT, |client, route, provider| {
                let url = format!("{}/translate", provider.base.trim_end_matches('/'));
                Ok(cut
                    .iter()
                    .map(|piece| {
                        client.post(&url).header("api-subscription-key", &provider.key).json(&json!({
                            "input": piece, "source_language_code": source, "target_language_code": target, "model": route.upstream_model}))
                    })
                    .collect())
            })
            .await;
        let replies = match replies {
            Ok(replies) => replies,
            Err(error) => return Err(meter.refund(error).await),
        };
        let said: Option<Vec<String>> = replies
            .iter()
            .map(|reply| reply.json()?["translated_text"].as_str().map(str::to_owned))
            .collect();
        match said {
            Some(said) => {
                meter.charge(cost, None).await;
                Ok(said.join(" "))
            }
            None => Err(meter
                .refund(Error(StatusCode::BAD_GATEWAY, "No translation came back. You were not charged.".into()))
                .await),
        }
    })
    .await
}

/// A multipart form: plain fields, then the PDF.
fn form(boundary: &str, language: &str, pdf: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    // With no language named the service takes the page as one of India's languages and works it out.
    for (name, value) in [("language", language), ("output_format", "md")]
        .into_iter()
        .filter(|(_, value)| !value.is_empty())
    {
        out.extend(format!("--{boundary}\r\nContent-Disposition: form-data; name=\"{name}\"\r\n\r\n{value}\r\n").into_bytes());
    }
    out.extend(
        format!("--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"document.pdf\"\r\nContent-Type: application/pdf\r\n\r\n")
            .into_bytes(),
    );
    out.extend(pdf);
    out.extend(format!("\r\n--{boundary}--\r\n").into_bytes());
    out
}

/// The words of a finished job, page by page, in reading order.
fn words(results: &Value) -> String {
    let mut out = String::new();
    for page in results["documents"]
        .as_array()
        .into_iter()
        .flatten()
        .flat_map(|document| document["pages"].as_array().into_iter().flatten())
    {
        let mut blocks: Vec<&Value> = page["blocks"].as_array().into_iter().flatten().collect();
        blocks.sort_by_key(|block| block["reading_order"].as_i64().unwrap_or(0));
        out.push_str(&format!("\n\n[Page {}]\n", page["page_num"].as_i64().unwrap_or(0)));
        for text in blocks.iter().filter_map(|block| block["text"].as_str()) {
            out.push_str(text);
            out.push('\n');
        }
    }
    out.trim().to_owned()
}

/// Reads a whole PDF of `pages` pages (30 at most), scans and handwriting in Indian scripts included.
pub async fn read_document(gateway: Arc<Gateway>, user: User, model: &str, pdf: Vec<u8>, pages: i64, language: &str) -> Result<String> {
    if !(1..=MAX_DOCUMENT_PAGES).contains(&pages) {
        return Err(bad("A document of 1 to 30 pages can be read this way"));
    }
    let table = gateway.table();
    call::expect(&table, model, "document")?;
    let each = table.price(model).and_then(|p| p.request_units).ok_or_else(call::unpriced)?;
    let cost = each.saturating_mul(pages);
    let mut meter = call::open(gateway.clone(), &user, model, cost).await?;
    let (model, language) = (model.to_owned(), language.to_owned());
    detached(async move {
        let boundary = format!("tara{}", meter.id().simple());
        let body = form(&boundary, &language, &pdf);
        let started = meter
            .call(&table, "document", TIMEOUT, |client, _, provider| {
                Ok(vec![
                    client
                        .post(format!("{}/doc-ai/v1/job/parse", provider.base.trim_end_matches('/')))
                        .header("api-subscription-key", &provider.key)
                        .header("content-type", format!("multipart/form-data; boundary={boundary}"))
                        .body(body.clone()),
                ])
            })
            .await;
        let started = match started {
            Ok(replies) => replies,
            Err(error) => return Err(meter.refund(error).await),
        };
        let job = started
            .first()
            .and_then(call::Reply::json)
            .and_then(|reply| reply["job_id"].as_str().map(str::to_owned));
        let failed = || Error(StatusCode::BAD_GATEWAY, "The document could not be read. You were not charged.".into());
        let provider = table.routes_for(&model, "document").into_iter().find_map(|route| gateway.provider_for(route));
        let (Some(job), Some(provider)) = (job.filter(|id| id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')), provider) else {
            return Err(meter.refund(failed()).await);
        };
        let url = format!("{}/doc-ai/v1/job/{job}", provider.base.trim_end_matches('/'));
        let get = async |path: &str| -> Option<Value> {
            let sent = gateway
                .client
                .get(format!("{url}/{path}"))
                .header("api-subscription-key", &provider.key)
                .timeout(TIMEOUT)
                .send()
                .await
                .ok()?;
            sent.error_for_status().ok()?.json().await.ok()
        };
        for _ in 0..POLLS {
            tokio::time::sleep(POLL).await;
            match get("status").await.as_ref().and_then(|reply| reply["status"].as_str()) {
                Some("completed" | "partially_completed") => {
                    let text = get("results").await.map(|results| words(&results)).unwrap_or_default();
                    if text.is_empty() {
                        break;
                    }
                    meter.charge(cost, None).await;
                    return Ok(text);
                }
                Some("failed" | "rejected") => break,
                _ => {}
            }
        }
        Err(meter.refund(failed()).await)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn long_text_is_cut_at_sentences_and_nothing_is_lost() {
        let text = "यह एक वाक्य है। ".repeat(400);
        let cut = pieces(&text);
        assert!(cut.len() > 1 && cut.iter().all(|piece| piece.chars().count() <= PIECE_CHARS));
        assert_eq!(cut.concat(), text);
        assert_eq!(pieces("short"), ["short"]);
    }

    #[test]
    fn a_documents_words_come_in_reading_order() {
        let results = json!({"documents": [{"pages": [{"page_num": 1, "blocks": [
            {"text": "second", "reading_order": 2}, {"text": "first", "reading_order": 1}]}]}]});
        assert_eq!(words(&results), "[Page 1]\nfirst\nsecond");
        assert_eq!(words(&json!({})), "");
        assert!(String::from_utf8_lossy(&form("b", "ta-IN", b"%PDF-")).ends_with("%PDF-\r\n--b--\r\n"));
    }
}
