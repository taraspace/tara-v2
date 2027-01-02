//! Gather's actions: what Tara does as tools and programs do at `/v1/apps/gather`. Screens use the same ones. A
//! call's pass is not one of them: it is a key, so only `/v1/meet/{code}/join` gives it, and never to a model.
use serde::Deserialize;
use serde_json::{Value, json};
use tara_db::{Error, Result, StatusCode, parse};
use uuid::Uuid;

use crate::{Gather, MAX_PEOPLE, NewOpen, ProfileChange, matching, open, profile, rules};

pub struct Spec {
    /// The tool's name in a chat.
    pub name: &'static str,
    /// Its name in the Gather app's actions: `tara gather <action>`.
    pub action: &'static str,
    pub description: String,
    pub input_schema: Value,
    /// The person says yes first.
    pub ask_first: bool,
}

fn spec(name: &'static str, action: &'static str, description: impl Into<String>, properties: Value, required: &[&str], ask_first: bool) -> Spec {
    Spec {
        name,
        action,
        description: description.into(),
        input_schema: json!({"type": "object", "properties": properties, "required": required, "additionalProperties": false}),
        ask_first,
    }
}

impl Gather {
    pub fn specs(&self) -> Vec<Spec> {
        vec![
            spec(
                "start_call",
                "start",
                format!(
                    "Start a video call for up to {MAX_PEOPLE} people. Give the person its path as a link: they open it to join, and share it with other members."
                ),
                json!({}),
                &[],
                false,
            ),
            spec(
                "meet_someone",
                "meet",
                "Put the person in the queue to meet another member on a video call now. They must keep Gather open: it shows who was found and takes their yes. Ask what they want to talk about and which languages they speak if you do not know.",
                json!({
                    "topic": {"type": "string", "maxLength": rules::MAX_TOPIC},
                    "languages": {"type": "array", "minItems": 1, "maxItems": rules::MAX_LANGUAGES, "items": {"type": "string"}, "description": "Their names in English, such as english or burmese."},
                }),
                &["languages"],
                true,
            ),
            spec(
                "meet_status",
                "status",
                "Where the person stands in the queue: idle, waiting, found someone, or the call to go to (its code; the link is /meet/ and the code).",
                json!({}),
                &[],
                false,
            ),
            spec("accept_match", "ready", "Say the person is in for the match on offer.", json!({}), &[], true),
            spec(
                "stop_meeting",
                "leave",
                "Take the person out of the queue, turning down any match on offer.",
                json!({}),
                &[],
                false,
            ),
            spec(
                "meeting_profile",
                "profile",
                "The person's matching profile (what they work on, can help with and look for, languages, free times) and how many people are open to meeting.",
                json!({}),
                &[],
                false,
            ),
            spec(
                "save_meeting_profile",
                "save_profile",
                "Change the person's matching profile; send only what changes. It makes live matches better, and with optedIn the person is proposed a meeting when someone fits (needs lookingFor, canHelp, a language and a free time). The others see their first name and these sentences. Whenever you send workingOn, canHelp or lookingFor, also send offers, needs, topics and industry: short English words you read out of those sentences, whatever their language.",
                profile_properties(),
                &[],
                true,
            ),
            spec(
                "my_meetings",
                "meetings",
                "The person's planned meetings (a proposal waits for accept or decline; a confirmed one has a call code, link /meet/ and the code) and the live matches that became calls.",
                json!({}),
                &[],
                false,
            ),
            spec(
                "answer_meeting",
                "answer",
                "Answer a meeting: accept or decline a proposal, or after the call say again or not_again (they join each other's circle only if both say again; the other is never told of a no).",
                json!({
                    "meetingId": {"type": "string", "format": "uuid"},
                    "answer": {"type": "string", "enum": ["accept", "decline", "again", "not_again"]},
                }),
                &["meetingId", "answer"],
                true,
            ),
            spec(
                "my_circle",
                "circle",
                "People who, after a call, both said they would meet again.",
                json!({}),
                &[],
                false,
            ),
            spec(
                "open_meetings",
                "open",
                "Drop-ins: open 30-minute topics anyone may join, soonest first.",
                json!({}),
                &[],
                false,
            ),
            spec(
                "host_open_meeting",
                "host",
                format!("Host a drop-in the person talks about: a 30-minute call others can join, {MAX_PEOPLE} people with the host."),
                json!({
                    "title": {"type": "string", "minLength": 3, "maxLength": open::MAX_TITLE},
                    "about": {"type": "string", "maxLength": open::MAX_ABOUT},
                    "language": {"type": "string", "maxLength": 40},
                    "startsAt": {"type": "string", "description": "now, or a time with its zone such as 2026-12-08T14:00:00Z, within 14 days."},
                }),
                &["title"],
                true,
            ),
            spec(
                "change_open_meeting",
                "open_change",
                "Join or leave a drop-in, or cancel one the person hosts. Joining answers with the call's code.",
                json!({
                    "openId": {"type": "string", "format": "uuid"},
                    "change": {"type": "string", "enum": ["join", "leave", "cancel"]},
                }),
                &["openId", "change"],
                true,
            ),
        ]
    }

    /// Runs one of `specs`. `once` names the request, so starting again with it makes no second call.
    pub async fn run(&self, account: Uuid, name: &str, arguments: Value, once: &str) -> Result<Value> {
        match name {
            "meet_someone" => {
                let input: Meet = parse(arguments)?;
                return Ok(json!(self.meet(account, &input.topic, &input.languages).await?));
            }
            "save_meeting_profile" => {
                let change: ProfileChange = parse(arguments)?;
                return Ok(json!({"profile": self.save_profile(account, change).await?}));
            }
            "answer_meeting" => {
                let input: Answer = parse(arguments)?;
                self.answer(account, input.meeting_id, &input.answer).await?;
                return Ok(json!({"answered": input.answer}));
            }
            "host_open_meeting" => {
                let new: NewOpen = parse(arguments)?;
                let mut made = self.host(account, new, once).await?;
                made["path"] = json!(format!("/meet/{}", made["code"].as_str().unwrap_or_default()));
                return Ok(made);
            }
            "change_open_meeting" => {
                let input: ChangeOpen = parse(arguments)?;
                return self.change_open(account, input.open_id, &input.change).await;
            }
            _ => {}
        }
        let Nothing {} = parse(arguments)?;
        Ok(match name {
            "start_call" => {
                let code = self.start(account, once).await?;
                json!({"code": code, "path": format!("/meet/{code}")})
            }
            "meet_status" => json!(self.state(account).await?),
            "accept_match" => json!(self.ready(account).await?),
            "stop_meeting" => json!(self.leave(account).await?),
            "meeting_profile" => self.profile_view(account).await?,
            "my_meetings" => self.meetings(account).await?,
            "my_circle" => self.circle(account).await?,
            "open_meetings" => self.opens(account).await?,
            _ => return Err(Error(StatusCode::NOT_FOUND, "There is no such action".into())),
        })
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Meet {
    #[serde(default)]
    topic: String,
    languages: Vec<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Answer {
    meeting_id: Uuid,
    answer: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ChangeOpen {
    open_id: Uuid,
    change: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Nothing {}

fn profile_properties() -> Value {
    let sentence = json!({"type": "string", "maxLength": profile::MAX_TEXT});
    let tags = json!({"type": "array", "maxItems": profile::MAX_TAGS, "items": {"type": "string", "maxLength": 40}});
    json!({
        "optedIn": {"type": "boolean", "description": "Whether to be proposed meetings."},
        "workingOn": sentence,
        "canHelp": sentence,
        "lookingFor": sentence,
        "languages": {"type": "array", "maxItems": rules::MAX_LANGUAGES, "items": {"type": "string"}, "description": "Their names in English."},
        "timezone": {"type": "string", "description": "Such as Asia/Yangon."},
        "availability": {
            "type": "array", "maxItems": profile::MAX_SLOTS, "description": "Weekly free times in that zone; day 0 is Sunday.",
            "items": {"type": "object", "additionalProperties": false, "required": ["day", "start", "end"], "properties": {
                "day": {"type": "integer", "minimum": 0, "maximum": 6},
                "start": {"type": "string", "description": "HH:MM"},
                "end": {"type": "string", "description": "HH:MM"},
            }},
        },
        "perWeek": {"type": "integer", "minimum": 1, "maximum": profile::MAX_PER_WEEK},
        "groupPreference": {"type": "string", "enum": ["pair", "group", "any"], "description": format!("A group is up to {} people.", matching::MAX_GROUP)},
        "offers": tags,
        "needs": tags,
        "topics": tags,
        "industry": {"type": "string", "maxLength": 40},
    })
}
