//! Unslop's actions, for Tara as tools and for screens at `/v1/apps/unslop`.
use serde::Deserialize;
use serde_json::{Value, json};
use tara_db::{Result, bad};
use uuid::Uuid;

use crate::Unslop;

pub struct Spec {
    pub name: &'static str,
    pub action: &'static str,
    pub description: &'static str,
    pub input_schema: Value,
    pub ask_first: bool,
}

fn spec(name: &'static str, action: &'static str, description: &'static str, properties: Value, required: &[&str], ask_first: bool) -> Spec {
    Spec {
        name,
        action,
        description,
        input_schema: json!({"type": "object", "properties": properties, "required": required, "additionalProperties": false}),
        ask_first,
    }
}

impl Unslop {
    pub fn specs(&self) -> Vec<Spec> {
        let id = json!({"type": "string", "format": "uuid"});
        vec![
            spec(
                "unslop_feed",
                "feed",
                "The next short videos in the person's Unslop feed, best first by the AI judge's score and what members liked; ones they have not seen come first.",
                json!({}),
                &[],
                false,
            ),
            spec(
                "unslop_mine",
                "mine",
                "The person's own Unslop videos in every state (pending, live, rejected, hidden) with the judge's verdict.",
                json!({}),
                &[],
                false,
            ),
            spec("unslop_video", "video", "One Unslop video.", json!({"videoId": id}), &["videoId"], false),
            spec(
                "unslop_upload",
                "upload",
                "Publish a video that is in the person's own Spaces to Unslop, the feed of short vertical videos. The core makes it 9:16 (at most 60 s), an AI judge scores it on the person's credit, and it is shown to others only if it passes. Asks first. You do not see the video: say what you did and its score.",
                json!({
                    "file": {"type": "string", "description": "The video's file name in Spaces (MP4, MOV, WebM, MKV or GIF, up to 20 MB)."},
                    "space": {"type": "string", "description": "A Space's address (slug); the private 'Sandbox files' Space if left out."},
                    "title": {"type": "string", "description": "1 to 120 characters."},
                    "caption": {"type": "string", "description": "Up to 500 characters."}
                }),
                &["file", "title"],
                true,
            ),
            spec(
                "unslop_rate",
                "rate",
                "Ask the judge again about one of the person's videos that is still pending (it could not be judged before, for example for lack of credit).",
                json!({"videoId": id}),
                &["videoId"],
                false,
            ),
            spec(
                "unslop_hide",
                "hide",
                "Take one of the person's videos out of the feed (nothing is deleted), or put it back if it had passed the judge.",
                json!({"videoId": id, "hidden": {"type": "boolean", "description": "true to take it down, false to bring it back."}}),
                &["videoId", "hidden"],
                true,
            ),
            spec(
                "unslop_like",
                "like",
                "Like or unlike a live video.",
                json!({"videoId": id, "liked": {"type": "boolean"}}),
                &["videoId", "liked"],
                false,
            ),
            spec(
                "unslop_watched",
                "watched",
                "Say a live video was watched, so it counts as a view and is not shown again first.",
                json!({"videoId": id}),
                &["videoId"],
                false,
            ),
        ]
    }

    pub async fn run(&self, account: Uuid, name: &str, arguments: Value, once: &str) -> Result<Value> {
        Ok(match name {
            "unslop_feed" => self.feed(account).await?,
            "unslop_mine" => self.mine(account).await?,
            "unslop_video" => self.get(account, parse::<Video>(arguments)?.video_id).await?,
            "unslop_upload" => {
                let input: Upload = parse(arguments)?;
                if !self.spaces.storing() {
                    return Err(bad("Spaces storage is not set up"));
                }
                let source = self
                    .spaces
                    .read_own_file(account, input.space.as_deref(), &input.file, 20 * 1024 * 1024)
                    .await?;
                self.upload(
                    account,
                    &input.title,
                    input.caption.as_deref().unwrap_or(""),
                    &format!("tool:{once}"),
                    &source,
                    "upload",
                )
                .await?
            }
            "unslop_rate" => self.rate(account, parse::<Video>(arguments)?.video_id).await?,
            "unslop_hide" => {
                let input: Hide = parse(arguments)?;
                self.set_hidden(account, input.video_id, input.hidden).await?
            }
            "unslop_like" => {
                let input: Like = parse(arguments)?;
                self.like(account, input.video_id, input.liked).await?
            }
            "unslop_watched" => self.watched(account, parse::<Video>(arguments)?.video_id).await?,
            other => return Err(bad(&format!("Unslop has no action {other}"))),
        })
    }
}

fn parse<T: serde::de::DeserializeOwned>(arguments: Value) -> Result<T> {
    serde_json::from_value(arguments).map_err(|error| bad(&format!("Invalid arguments: {error}")))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Video {
    video_id: Uuid,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Hide {
    video_id: Uuid,
    hidden: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Like {
    video_id: Uuid,
    liked: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Upload {
    file: String,
    space: Option<String>,
    title: String,
    caption: Option<String>,
}
