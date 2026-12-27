//! The models that make a picture or a voice, as Tara chooses between them. She names one on every call; nothing here
//! changes her choice. When one fails she is told what else there is, and decides again.
use serde_json::Value;
use tara_db::{Error, StatusCode};
use tara_gateway::Gateway;

/// A model that can be chosen now: its provider has a key and it has a price.
#[derive(Clone, Debug, PartialEq)]
pub struct Maker {
    pub id: String,
    pub by: String,
    pub voices: Vec<String>,
}

/// What a model is good at, where we know it. One that is not here is still offered, by its name.
const KNOWN: [(&str, &str); 7] = [
    ("gemini-flash-lite-image", "quick; good at scenes, people and following a long description"),
    ("muse-image-1.0", "another maker's look, for photos and illustrations"),
    ("gemini-tts", "the most languages, Burmese and Thai too; natural"),
    ("sarvam-bulbul-v4", "English and Indian languages only"),
    ("sarvam-bulbul-v3", "English and Indian languages only"),
    ("polly-neural", "English only; clear and cheap"),
    ("polly-generative", "English only; the most natural of Polly's"),
];

fn of(gateway: &Gateway, kind: &str) -> Vec<Maker> {
    gateway
        .catalog()
        .iter()
        .filter(|model| model["kind"] == kind)
        .filter_map(|model| {
            Some(Maker {
                id: model["id"].as_str()?.to_owned(),
                by: model["owned_by"].as_str().unwrap_or_default().to_owned(),
                voices: model["voices"]
                    .as_array()
                    .map(|all| all.iter().filter_map(Value::as_str).map(str::to_owned).collect())
                    .unwrap_or_default(),
            })
        })
        .collect()
}

/// Models that draw from words alone. Stability's only change a picture there is.
pub fn painters(gateway: &Gateway) -> Vec<Maker> {
    of(gateway, "image").into_iter().filter(|model| !model.id.starts_with("stable-")).collect()
}

pub fn speakers(gateway: &Gateway) -> Vec<Maker> {
    of(gateway, "speech")
}

pub fn ids(makers: &[Maker]) -> Vec<&str> {
    makers.iter().map(|model| model.id.as_str()).collect()
}

/// The choices in words, for the tool's description.
pub fn guide(makers: &[Maker]) -> String {
    let lines: Vec<String> = makers
        .iter()
        .map(|model| {
            let known = KNOWN
                .iter()
                .find(|(id, _)| *id == model.id)
                .map(|(_, what)| format!(": {what}"))
                .unwrap_or_default();
            let voices = if model.voices.is_empty() {
                String::new()
            } else {
                format!("; voices {}", model.voices.join(", "))
            };
            format!("{} ({}{known}{voices})", model.id, model.by)
        })
        .collect();
    lines.join(". ")
}

/// The one she named. Without one nothing is made and nothing is spent.
pub fn chosen<'a>(makers: &'a [Maker], asked: Option<&str>) -> Result<&'a Maker, String> {
    makers
        .iter()
        .find(|model| Some(model.id.as_str()) == asked)
        .ok_or_else(|| format!("Choose a `model`: {}.", ids(makers).join(", ")))
}

/// What she is told when the model she chose did not work. Only a fault of the provider's opens the choice again: the
/// person being out of credit, or a picture that was refused, is not cured by another model.
pub fn failed(error: Error, model: &str, makers: &[Maker], otherwise: &str) -> String {
    if !matches!(error.0, StatusCode::BAD_GATEWAY | StatusCode::SERVICE_UNAVAILABLE | StatusCode::GATEWAY_TIMEOUT) {
        return error.1;
    }
    let others: Vec<&str> = ids(makers).into_iter().filter(|id| *id != model).collect();
    let choice = match (others.is_empty(), otherwise) {
        (true, "") => "There is no other model set up; tell the person.".to_owned(),
        (true, other) => format!("Choose now: {other}."),
        (false, "") => format!("Choose now: {}.", others.join(", ")),
        (false, other) => format!("Choose now: {}; or {other}.", others.join(", ")),
    };
    format!(
        "{model} is not working right now, and nothing was charged. Do not call it again in this reply. {choice} Carry on with the job and tell the person in a few words what you used instead."
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn two() -> Vec<Maker> {
        ["gemini-tts", "sarvam-bulbul-v3"]
            .into_iter()
            .map(|id| Maker {
                id: id.into(),
                by: "Maker".into(),
                voices: vec!["Kore".into()],
            })
            .collect()
    }

    #[test]
    fn a_model_is_named_or_nothing_is_made() {
        assert_eq!(chosen(&two(), Some("gemini-tts")).unwrap().id, "gemini-tts");
        for asked in [None, Some("other")] {
            assert_eq!(chosen(&two(), asked).unwrap_err(), "Choose a `model`: gemini-tts, sarvam-bulbul-v3.");
        }
        assert!(guide(&two()).contains("gemini-tts (Maker: the most languages, Burmese and Thai too; natural; voices Kore)"));
    }

    #[test]
    fn a_provider_that_fails_opens_the_choice_again_and_nothing_else_does() {
        let down = || Error(StatusCode::BAD_GATEWAY, "This model is unavailable".into());
        let said = failed(down(), "gemini-tts", &two(), "");
        assert!(said.contains("Choose now: sarvam-bulbul-v3."), "{said}");
        let said = failed(down(), "gemini-tts", &two()[..1], "draw it yourself");
        assert!(said.contains("Choose now: draw it yourself."), "{said}");
        for (status, why) in [
            (StatusCode::PAYMENT_REQUIRED, "No credit"),
            (StatusCode::UNPROCESSABLE_ENTITY, "No image was made"),
        ] {
            assert_eq!(failed(Error(status, why.into()), "gemini-tts", &two(), ""), why);
        }
    }
}
