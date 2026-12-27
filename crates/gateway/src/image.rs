//! `POST /v1/images`: Stability's image tools on Bedrock and Gemini's image models, priced per image.
//! Adapted from akmrouter.
use std::{
    sync::Arc,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use axum::response::Response;
use serde_json::{Map, Value, json};
use tara_auth::User;
use tara_db::{Error, Result, StatusCode, bad};

use crate::{
    Gateway, bedrock,
    call::{self, answer, detached},
    config::Api,
};

/// Stability's fields, passed on as they are. Anything else is refused rather than guessed at.
const FIELDS: &[&str] = &[
    "image",
    "mask",
    "init_image",
    "style_image",
    "prompt",
    "negative_prompt",
    "seed",
    "output_format",
    "left",
    "right",
    "up",
    "down",
    "creativity",
    "search_prompt",
    "select_prompt",
    "grow_mask",
    "style_preset",
    "control_strength",
    "fidelity",
    "composition_fidelity",
    "change_strength",
    "aspect_ratio",
];
const TIMEOUT: Duration = Duration::from_secs(150);

fn request_of(body: &Value) -> Result<Value> {
    let fields = body.as_object().ok_or_else(|| bad("The body must be a JSON object"))?;
    let mut request = Map::new();
    for (name, value) in fields {
        if name == "model" {
            continue;
        }
        if !FIELDS.contains(&name.as_str()) {
            return Err(bad(&format!("Unknown field `{name}`")));
        }
        if !matches!(value, Value::String(_) | Value::Number(_) | Value::Bool(_)) {
            return Err(bad(&format!("`{name}` must be a string, number or boolean")));
        }
        request.insert(name.clone(), value.clone());
    }
    Ok(Value::Object(request))
}

pub async fn images(gateway: Arc<Gateway>, user: User, body: Value) -> Result<Response> {
    let model = body.get("model").and_then(Value::as_str).ok_or_else(|| bad("model is required"))?.to_owned();
    let request = request_of(&body)?;
    let format = request.get("output_format").and_then(Value::as_str).unwrap_or("png").to_owned();
    let table = gateway.table();
    call::expect(&table, &model, "image")?;
    let cost = table.price(&model).and_then(|p| p.request_units).ok_or_else(call::unpriced)?;
    let mut meter = call::open(gateway, &user, &model, cost).await?;
    detached(async move {
        let replies = meter
            .call(&table, "image", TIMEOUT, |client, route, provider| {
                if provider.api == Api::Meta {
                    let url = format!(
                        "{}/images/{}",
                        provider.base.trim_end_matches('/'),
                        if request.get("image").is_some() { "edits" } else { "generations" }
                    );
                    let sent = meta_request(&request, &route.upstream_model).map_err(|message| bad(&message))?;
                    return Ok(vec![client.post(url).bearer_auth(&provider.key).json(&sent)]);
                }
                if provider.api == Api::Google {
                    let url = format!("{}/models/{}:generateContent", google_base(&provider.base), route.upstream_model);
                    let sent = google_request(&request).map_err(|message| bad(&message))?;
                    return Ok(vec![client.post(url).header("x-goog-api-key", &provider.key).json(&sent)]);
                }
                let url = bedrock::invoke_url(&provider.base, &route.upstream_model);
                Ok(vec![client.post(url).bearer_auth(&provider.key).json(&request)])
            })
            .await;
        let replies = match replies {
            Ok(replies) => replies,
            Err(error) => return Err(meter.refund(error).await),
        };
        let reply = replies.first().and_then(call::Reply::json).unwrap_or_default();
        let (found, mime) = match google_image(&reply) {
            Some((data, mime)) => (Some(data), Some(mime)),
            None => (
                reply
                    .pointer("/data/0/b64_json")
                    .or_else(|| reply.pointer("/images/0"))
                    .and_then(Value::as_str)
                    .map(str::to_owned),
                None,
            ),
        };
        let format = mime
            .as_deref()
            .map_or(format, |mime| mime.rsplit('/').next().unwrap_or("png").replace("jpeg", "jpg"));
        let Some(image) = found.as_deref() else {
            // The provider returns no image, and why, when its safety filter blocks the result.
            let why = reply
                .get("finish_reasons")
                .and_then(Value::as_array)
                .and_then(|r| r.iter().find_map(Value::as_str))
                .or_else(|| reply.pointer("/candidates/0/finishReason").and_then(Value::as_str))
                .or_else(|| reply.pointer("/promptFeedback/blockReason").and_then(Value::as_str));
            let message = format!("No image was made: {}. You were not charged.", why.unwrap_or("none was returned"));
            return Err(meter.refund(Error(StatusCode::UNPROCESSABLE_ENTITY, message)).await);
        };
        let created = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs());
        let payload = json!({"created": created, "model": model, "output_format": format,
            "seed": reply.pointer("/seeds/0"), "data": [{"b64_json": image}]});
        let id = meter.id();
        meter.charge(cost, None).await;
        Ok(answer(id, payload))
    })
    .await
}

/// The type of a picture sent as base64, by how its bytes begin.
fn mime_of(image: &str) -> &'static str {
    if image.starts_with("/9j/") {
        "image/jpeg"
    } else if image.starts_with("UklGR") {
        "image/webp"
    } else {
        "image/png"
    }
}

/// Meta's image request (dev.meta.ai/docs/api-reference/images, read 2026-12-28): the prompt, a picture to change if
/// there is one, and the shape, which it takes from the proportions of `size`. The picture comes back as base64.
fn meta_request(request: &Value, upstream: &str) -> std::result::Result<Value, String> {
    let prompt = request
        .get("prompt")
        .and_then(Value::as_str)
        .filter(|p| !p.trim().is_empty())
        .ok_or("prompt is required")?;
    let mut sent = json!({"model": upstream, "prompt": prompt, "n": 1, "response_format": "b64_json",
        "output_format": request.get("output_format").and_then(Value::as_str).unwrap_or("png")});
    if let Some(ratio) = request.get("aspect_ratio").and_then(Value::as_str) {
        let sides = ratio.split_once(':').and_then(|(w, h)| Some((w.parse::<u32>().ok()?, h.parse::<u32>().ok()?)));
        let (wide, high) = sides
            .filter(|(w, h)| (1..=100).contains(w) && (1..=100).contains(h))
            .ok_or("aspect_ratio is written like 16:9")?;
        let long = wide.max(high);
        sent["size"] = json!(format!("{}x{}", 1280 * wide / long, 1280 * high / long));
    }
    if let Some(image) = request.get("image").and_then(Value::as_str) {
        sent["images"] = json!([{"image_url": format!("data:{};base64,{image}", mime_of(image))}]);
    }
    Ok(sent)
}

/// The native address: a base left over from the OpenAI-compatible one (`…/v1beta/openai`) is cut back.
fn google_base(base: &str) -> &str {
    let base = base.trim_end_matches('/');
    base.strip_suffix("/openai").unwrap_or(base)
}

/// What Gemini takes from the fields callers send: the prompt, an optional picture to change, and the shape.
fn google_request(request: &Value) -> std::result::Result<Value, String> {
    let prompt = request
        .get("prompt")
        .and_then(Value::as_str)
        .filter(|p| !p.trim().is_empty())
        .ok_or("prompt is required")?;
    let mut parts = vec![json!({"text": prompt})];
    if let Some(image) = request.get("image").and_then(Value::as_str) {
        let mime = mime_of(image);
        parts.push(json!({"inlineData": {"mimeType": mime, "data": image}}));
    }
    let mut config = json!({"responseModalities": ["IMAGE"]});
    if let Some(ratio) = request.get("aspect_ratio").and_then(Value::as_str) {
        config["imageConfig"] = json!({"aspectRatio": ratio});
    }
    if let Some(seed) = request.get("seed").and_then(Value::as_i64) {
        config["seed"] = json!(seed);
    }
    Ok(json!({"contents": [{"parts": parts}], "generationConfig": config}))
}

/// The first picture in a Gemini reply: its base64 and its type.
fn google_image(reply: &Value) -> Option<(String, String)> {
    reply.pointer("/candidates/0/content/parts")?.as_array()?.iter().find_map(|part| {
        let inline = part.get("inlineData").or_else(|| part.get("inline_data"))?;
        let data = inline.get("data")?.as_str()?.to_owned();
        let mime = inline
            .get("mimeType")
            .or_else(|| inline.get("mime_type"))
            .and_then(Value::as_str)
            .unwrap_or("image/png");
        Some((data, mime.to_owned()))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn meta_takes_the_shape_as_a_size_and_a_picture_to_change() {
        let sent = meta_request(&json!({"prompt": "a boat", "aspect_ratio": "16:9"}), "muse").unwrap();
        assert_eq!(
            sent,
            json!({"model": "muse", "prompt": "a boat", "n": 1, "response_format": "b64_json", "output_format": "png", "size": "1280x720"})
        );
        let sent = meta_request(&json!({"prompt": "at night", "image": "/9j/abc"}), "muse").unwrap();
        assert_eq!(sent["images"][0]["image_url"], "data:image/jpeg;base64,/9j/abc");
        assert!(sent.get("size").is_none());
        for bad in ["wide", "0:9", "16:0"] {
            assert!(meta_request(&json!({"prompt": "a boat", "aspect_ratio": bad}), "muse").is_err(), "{bad}");
        }
    }

    #[test]
    fn the_openai_base_is_cut_back_to_the_native_one() {
        assert_eq!(google_base("https://x.test/v1beta/openai/"), "https://x.test/v1beta");
        assert_eq!(google_base("https://x.test/v1beta"), "https://x.test/v1beta");
    }

    #[test]
    fn a_meta_image_request_needs_a_prompt() {
        assert!(meta_request(&json!({"seed": 1}), "m").is_err());
        let sent = meta_request(&json!({"prompt": "a car", "seed": 7}), "muse-image-1.0").unwrap();
        assert_eq!(sent["model"], "muse-image-1.0");
        assert!(sent.get("seed").is_none(), "Meta refuses a field it does not know");
    }

    #[test]
    fn a_gemini_request_needs_a_prompt() {
        assert!(google_request(&json!({"aspect_ratio": "1:1"})).is_err());
        let sent = google_request(&json!({"prompt": "a car", "aspect_ratio": "16:9"})).unwrap();
        assert_eq!(sent["generationConfig"]["imageConfig"]["aspectRatio"], "16:9");
        assert_eq!(sent["contents"][0]["parts"][0]["text"], "a car");
    }

    #[test]
    fn the_picture_is_found_in_a_reply() {
        let reply = json!({"candidates": [{"content": {"parts": [{"text": "ok"}, {"inlineData": {"mimeType": "image/jpeg", "data": "AAAA"}}]}}]});
        assert_eq!(google_image(&reply), Some(("AAAA".into(), "image/jpeg".into())));
        assert_eq!(google_image(&json!({"candidates": []})), None);
    }
}
