//! The Video app: one action, `edit_video`, the same editing Tara's `edit_video_file` does, for screens, the CLI and
//! programs. Files come from and go to the person's own Space; nothing is logged or kept but the result.
use serde_json::{Value, json};
use tara_db::{Error, StatusCode};
use uuid::Uuid;

pub struct Spec {
    pub name: &'static str,
    pub action: &'static str,
    pub description: String,
    pub input_schema: Value,
    pub ask_first: bool,
}

/// The app's actions. Offered only where ffmpeg and file storage are set up; the app is listed either way.
pub fn specs() -> Vec<Spec> {
    vec![Spec {
        name: "edit_video",
        action: "edit_video",
        description: "Edit a video file from the person's own Space and save the result as a new file in the same Space: trim, crop, resize, speed, rotate, flip, fade, grayscale, volume, mute, text, joining clips and music under it. Same input as Tara's edit_video_file.".into(),
        input_schema: json!({"type": "object", "properties": {
            "file": {"type": "string"}, "space": {"type": "string"},
            "join": {"type": "array", "maxItems": 4, "items": {"type": "string"}},
            "music": {"type": "object", "properties": {"file": {"type": "string"}, "volume": {"type": "number"}}, "required": ["file"], "additionalProperties": false},
            "output": {"type": "string", "enum": ["mp4", "gif", "mp3", "jpg"]},
            "saveAs": {"type": "string"},
            "steps": {"type": "array", "maxItems": 12, "items": {"type": "object"}}
        }, "required": ["file", "steps"], "additionalProperties": false}),
        ask_first: false,
    }]
}

pub async fn run(spaces: &tara_spaces::Spaces, account: Uuid, tool: &str, arguments: Value, once: &str) -> Result<Value, Error> {
    match tool {
        "edit_video" => edit(spaces, account, arguments, once)
            .await
            .map_err(|said| Error(StatusCode::BAD_REQUEST, said)),
        _ => Err(Error(StatusCode::NOT_FOUND, "There is no such action".into())),
    }
}

pub async fn edit(spaces: &tara_spaces::Spaces, account: Uuid, arguments: Value, once: &str) -> Result<Value, String> {
    #[derive(serde::Deserialize)]
    #[serde(deny_unknown_fields)]
    struct Soundtrack {
        file: String,
        volume: Option<f64>,
    }
    #[derive(serde::Deserialize)]
    #[serde(rename_all = "camelCase", deny_unknown_fields)]
    struct Input {
        file: String,
        space: Option<String>,
        save_as: Option<String>,
        join: Option<Vec<String>>,
        music: Option<Soundtrack>,
        output: Option<tara_video::Output>,
        steps: Vec<tara_video::Step>,
    }
    let input: Input = serde_json::from_value(arguments).map_err(|error| format!("Invalid arguments: {error}"))?;
    let binary = std::env::var("FFMPEG_BIN")
        .ok()
        .filter(|path| !path.trim().is_empty())
        .ok_or("Video tools are not set up on this server.")?;
    tara_video::check(&input.steps).map_err(|error| error.1)?;
    let output = input.output.unwrap_or_default();
    let source = spaces
        .read_own_file(account, input.space.as_deref(), &input.file, tara_video::MAX_BYTES)
        .await
        .map_err(|error| error.1)?;
    let mut clips = vec![source];
    for file in input.join.iter().flatten().take(tara_video::MAX_CLIPS - 1) {
        clips.push(
            spaces
                .read_own_file(account, input.space.as_deref(), file, tara_video::MAX_BYTES)
                .await
                .map_err(|error| error.1)?,
        );
    }
    let borrowed: Vec<&[u8]> = clips.iter().map(Vec::as_slice).collect();
    let tune = match &input.music {
        Some(music) => Some(
            spaces
                .read_own_file(account, input.space.as_deref(), &music.file, tara_video::MAX_BYTES)
                .await
                .map_err(|error| error.1)?,
        ),
        None => None,
    };
    let music = tune.as_deref().map(|bytes| tara_video::Music {
        bytes,
        volume: input.music.as_ref().and_then(|m| m.volume).unwrap_or(0.5),
    });
    let done = tara_video::edit_joined(std::path::Path::new(&binary), &borrowed, &input.steps, output, music)
        .await
        .map_err(|failure| match failure {
            tara_video::Failure::Theirs(said) => format!("The video tool could not do that: {said}"),
            tara_video::Failure::Late => "That took too long; try a shorter video or fewer steps.".to_owned(),
            tara_video::Failure::Ours(_) => "The video tool is unavailable right now.".to_owned(),
        })?;
    let stem = input.file.rsplit_once('.').map_or(input.file.as_str(), |(stem, _)| stem);
    let name = input
        .save_as
        .unwrap_or_else(|| format!("{stem}-edited.{}", output.extension()))
        .replace(['/', '\\'], "-");
    spaces
        .save_file(account, input.space.as_deref(), &name, &done, once)
        .await
        .map_err(|error| error.1)
}
