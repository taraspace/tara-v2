//! `POST /v1/audio/speech` (OpenAI shape): text to speech, priced per character. The model's provider decides who
//! speaks: Amazon Polly, Sarvam (Indian languages and English) or Gemini. The answer is the audio itself. The text is
//! never logged. Adapted from akmrouter.
use std::{
    sync::Arc,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use axum::{
    http::header,
    response::{IntoResponse, Response},
};
use base64::{Engine, engine::general_purpose::STANDARD};
use serde_json::{Value, json};
use tara_auth::User;
use tara_db::{Error, Result, StatusCode, bad};

use crate::{
    Gateway, REQUEST_ID,
    call::{self, detached},
    config::Api,
    request::token_cost,
};

/// Polly's limit on billed characters in one request.
const MAX_INPUT_CHARS: usize = 3000;
const TIMEOUT: Duration = Duration::from_secs(60);

/// A few English voices and the Polly engines each one has.
const VOICES: [(&str, &[&str]); 8] = [
    ("Joanna", &["standard", "neural", "generative"]),
    ("Matthew", &["standard", "neural", "generative"]),
    ("Amy", &["standard", "neural", "generative"]),
    ("Ruth", &["neural", "generative"]),
    ("Stephen", &["neural", "generative"]),
    ("Danielle", &["neural", "generative"]),
    ("Gregory", &["neural"]),
    ("Brian", &["standard", "neural"]),
];

/// Sarvam's Bulbul v3 and a few of Gemini's prebuilt speakers, the first of each the default.
const SARVAM_VOICES: [&str; 4] = ["shubh", "aditya", "ritu", "priya"];
/// A few of Bulbul v4 Flash's personas, named `<name>_<language>_<style>`; v3's names do not work on it.
const SARVAM_V4_VOICES: [&str; 4] = ["shubh_enhi_ads", "ishita_hi_ads", "simran_en_customer", "ishita_hi_devotional"];
const GEMINI_VOICES: [&str; 6] = ["Kore", "Puck", "Charon", "Zephyr", "Aoede", "Leda"];
const SARVAM_MOST: usize = 2500;

/// The voices a route's model can speak with, by its upstream name (a Polly engine, `bulbul:…` or a Gemini model).
pub fn voices(upstream: &str) -> Vec<&'static str> {
    if upstream.starts_with("bulbul:v4") {
        SARVAM_V4_VOICES.to_vec()
    } else if upstream.starts_with("bulbul") {
        SARVAM_VOICES.to_vec()
    } else if upstream.starts_with("gemini") {
        GEMINI_VOICES.to_vec()
    } else {
        VOICES
            .iter()
            .filter(|(_, engines)| engines.contains(&upstream))
            .map(|(name, _)| *name)
            .collect()
    }
}

/// Sarvam has to be told the language: taken from the script of the text. `None` for a script it does not speak.
fn sarvam_language(text: &str) -> Option<&'static str> {
    const SCRIPTS: [(char, char, &str); 9] = [
        ('\u{900}', '\u{97f}', "hi-IN"),
        ('\u{980}', '\u{9ff}', "bn-IN"),
        ('\u{a00}', '\u{a7f}', "pa-IN"),
        ('\u{a80}', '\u{aff}', "gu-IN"),
        ('\u{b00}', '\u{b7f}', "od-IN"),
        ('\u{b80}', '\u{bff}', "ta-IN"),
        ('\u{c00}', '\u{c7f}', "te-IN"),
        ('\u{c80}', '\u{cff}', "kn-IN"),
        ('\u{d00}', '\u{d7f}', "ml-IN"),
    ];
    for c in text.chars().filter(|c| c.is_alphabetic()) {
        if let Some((_, _, tag)) = SCRIPTS.iter().find(|(from, to, _)| c >= *from && c <= *to) {
            return Some(tag);
        }
        if !c.is_ascii() && !('\u{c0}'..='\u{24f}').contains(&c) {
            return None;
        }
    }
    Some("en-IN")
}

/// The sound and its content type, whichever way the provider sent it: Polly as it is, the others in JSON.
fn sound(body: Vec<u8>, asked: &'static str) -> (Vec<u8>, &'static str) {
    let Ok(reply) = serde_json::from_slice::<Value>(&body) else {
        return (body, asked);
    };
    let decode = |data: &str| STANDARD.decode(data).unwrap_or_default();
    if let Some(parts) = reply.get("audios").and_then(Value::as_array) {
        return (decode(&parts.iter().filter_map(Value::as_str).collect::<String>()), "audio/mpeg");
    }
    let data = reply["steps"]
        .as_array()
        .into_iter()
        .flatten()
        .flat_map(|step| step["content"].as_array().into_iter().flatten())
        .find(|part| part["type"] == "audio")
        .and_then(|part| part["data"].as_str());
    (data.map(decode).unwrap_or_default(), "audio/wav")
}

struct Request {
    model: String,
    /// As asked; each provider has its own names.
    voice: Option<String>,
    input: String,
    /// Polly's OutputFormat and the answer's content type.
    format: (&'static str, &'static str),
}

/// What this does not support is refused, never ignored.
fn parse(body: &Value) -> Result<Request> {
    let fields = body.as_object().ok_or_else(|| bad("The body must be a JSON object"))?;
    let known = ["model", "input", "voice", "response_format", "speed"];
    if let Some(extra) = fields.keys().find(|k| !known.contains(&k.as_str())) {
        return Err(bad(&format!("Unsupported field `{extra}`")));
    }
    let voice = match body.get("voice").and_then(Value::as_str) {
        Some(name) if (1..=40).contains(&name.len()) && name.chars().all(|c| c.is_ascii_alphabetic() || c == '_') => Some(name.to_owned()),
        Some(_) => return Err(bad("That is not a voice name")),
        None => None,
    };
    let input = body.get("input").and_then(Value::as_str).unwrap_or_default().to_owned();
    if input.trim().is_empty() || input.chars().count() > MAX_INPUT_CHARS {
        return Err(bad(&format!("input must be 1 to {MAX_INPUT_CHARS} characters")));
    }
    let format = match body.get("response_format").and_then(Value::as_str).unwrap_or("mp3") {
        "mp3" => ("mp3", "audio/mpeg"),
        "ogg" | "opus" | "ogg_vorbis" => ("ogg_vorbis", "audio/ogg"),
        "pcm" => ("pcm", "audio/L16;rate=16000"),
        _ => return Err(bad("response_format must be mp3, ogg or pcm")),
    };
    if body.get("speed").is_some_and(|speed| speed.as_f64() != Some(1.0)) {
        return Err(bad("speed is not supported"));
    }
    Ok(Request {
        model: body.get("model").and_then(Value::as_str).unwrap_or("polly-neural").to_owned(),
        voice,
        input,
        format,
    })
}

pub async fn speech(gateway: Arc<Gateway>, user: User, body: Value) -> Result<Response> {
    let request = parse(&body)?;
    let table = gateway.table();
    call::expect(&table, &request.model, "speech")?;
    let (rate, _) = table.price(&request.model).and_then(|p| p.rates()).ok_or_else(call::unpriced)?;
    let routes = table.routes_for(&request.model, "speech");
    // The voice must be one that every route of the model has; without one, the first of them speaks.
    let offered = routes.first().map(|route| voices(&route.upstream_model)).unwrap_or_default();
    let voice = match &request.voice {
        Some(asked) => offered
            .iter()
            .find(|name| name.eq_ignore_ascii_case(asked))
            .copied()
            .filter(|name| routes.iter().all(|r| voices(&r.upstream_model).contains(name)))
            .ok_or_else(|| {
                bad(&format!(
                    "Voice {asked} is not available for {}. Use one of: {}",
                    request.model,
                    offered.join(", ")
                ))
            })?,
        None => offered.first().copied().ok_or_else(|| bad("That model has no voice"))?,
    };
    let sarvam = routes.iter().any(|r| r.upstream_model.starts_with("bulbul"));
    let language = sarvam_language(&request.input);
    if sarvam && (language.is_none() || request.input.chars().count() > SARVAM_MOST) {
        return Err(bad("Sarvam speaks Indian languages and English, 2,500 characters at a time"));
    }
    if !routes.iter().any(|r| gateway.provider_for(r).is_some()) {
        return Err(Error(StatusCode::SERVICE_UNAVAILABLE, "Text to speech is not set up".into()));
    }
    drop(routes);
    let cost = token_cost(request.input.chars().count() as i64, 0, rate, 0)
        .ok_or_else(|| bad("Request is too large"))?
        .max(1);
    let mut meter = call::open(gateway, &user, &request.model, cost).await?;
    detached(async move {
        let replies = meter
            .call(&table, "speech", TIMEOUT, |client, route, provider| {
                let base = provider.base.trim_end_matches('/');
                let asked = match provider.api {
                    Api::Sarvam => client
                        .post(format!("{base}/text-to-speech"))
                        .header("api-subscription-key", &provider.key)
                        .json(&json!({
                        "text": request.input, "language_code": language.unwrap_or("en-IN"), "model": route.upstream_model,
                        "speaker": voice, "output_audio_codec": "mp3"})),
                    Api::Aws => {
                        let body = json!({"Engine": route.upstream_model, "OutputFormat": request.format.0,
                            "Text": request.input, "TextType": "text", "VoiceId": voice});
                        let payload = body.to_string().into_bytes();
                        let host = base.split_once("://").map_or(base, |(_, rest)| rest);
                        let now = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs());
                        let date = tara_cloud::amz_date(now);
                        let headers = [("content-type", "application/json"), ("host", host), ("x-amz-date", date.as_str())];
                        let signed = tara_cloud::authorization(
                            &provider.key_id,
                            &provider.key,
                            &provider.region,
                            "polly",
                            "POST",
                            "/v1/speech",
                            &headers,
                            &payload,
                            &date,
                        );
                        client
                            .post(format!("{base}/v1/speech"))
                            .header(header::CONTENT_TYPE, "application/json")
                            .header("x-amz-date", &date)
                            .header(header::AUTHORIZATION, signed)
                            .body(payload)
                    }
                    // Gemini's speech models answer on its own API, beside the OpenAI-compatible one in the base address.
                    _ => client
                        .post(format!("{}/interactions", base.trim_end_matches("/openai")))
                        .header("x-goog-api-key", &provider.key)
                        .json(&json!({
                        "model": route.upstream_model,
                        "input": [{"type": "user_input", "content": [{"type": "text", "text": request.input}]}],
                        "response_format": {"type": "audio"},
                        "generation_config": {"speech_config": [{"voice": voice}]}})),
                };
                Ok(vec![asked])
            })
            .await;
        let (audio, kind) = match replies {
            Ok(replies) => sound(replies.into_iter().next().map(|r| r.body).unwrap_or_default(), request.format.1),
            Err(error) => return Err(meter.refund(error).await),
        };
        if audio.is_empty() {
            let error = Error(StatusCode::BAD_GATEWAY, "No audio came back. You were not charged.".into());
            return Err(meter.refund(error).await);
        }
        let id = meter.id();
        meter.charge(cost, None).await;
        let headers = [(header::CONTENT_TYPE, kind), (header::CACHE_CONTROL, "no-cache, no-store")];
        Ok((headers, [(REQUEST_ID, id.to_string())], audio).into_response())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_provider_has_its_voices_and_its_answer() {
        assert_eq!(voices("bulbul:v3")[0], "shubh");
        assert_eq!(voices("gemini-3.8-flash-tts")[0], "Kore");
        assert_eq!(
            (sarvam_language("नमस्ते"), sarvam_language("Hello, café"), sarvam_language("မင်္ဂလာပါ")),
            (Some("hi-IN"), Some("en-IN"), None)
        );
        assert_eq!(sound(br#"{"audios":["aGk="]}"#.to_vec(), "x"), (b"hi".to_vec(), "audio/mpeg"));
        assert_eq!(
            sound(br#"{"steps":[{"content":[{"type":"audio","data":"aGk="}]}]}"#.to_vec(), "x"),
            (b"hi".to_vec(), "audio/wav")
        );
        assert_eq!(sound(vec![0xff, 0xfb], "audio/mpeg"), (vec![0xff, 0xfb], "audio/mpeg"));
    }

    #[test]
    fn validates_requests() {
        let ok = parse(&json!({"input": "hi", "voice": "joanna", "response_format": "opus"})).unwrap();
        assert_eq!(
            (ok.model.as_str(), ok.voice.as_deref(), ok.format.0),
            ("polly-neural", Some("joanna"), "ogg_vorbis")
        );
        for wrong in [
            json!({"input": ""}),
            json!({"input": "x".repeat(MAX_INPUT_CHARS + 1)}),
            json!({"input": "hi", "voice": "a b"}),
            json!({"input": "hi", "response_format": "flac"}),
            json!({"input": "hi", "speed": 1.5}),
            json!({"input": "hi", "instructions": "whisper"}),
        ] {
            assert!(parse(&wrong).is_err(), "{wrong}");
        }
        assert!(!voices("generative").contains(&"Gregory"));
    }
}
