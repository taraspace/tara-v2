//! The Video app: one action, `edit_video`, the same editing Tara's `edit_video_file` does, for screens, the CLI and
//! programs. Files come from and go to the person's own Space; nothing is logged or kept but the result.
use std::{collections::HashMap, sync::Arc};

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
        description: "Edit a video or, with output mp3, a sound file (its name or id) from the person's own Space and save the result as a new file in the same Space: trim, crop, resize, speed, rotate, flip, fade, grayscale, volume, mute, text, an exact frame (1920x1080, a 1080x1920 short, a square), joining clips and still pictures with transitions, pictures laid on top, music under it, and sounds placed at any second. Same input as Tara's edit_video_file; a layer may also be a small picture sent as base64 in `image`.".into(),
        input_schema: json!({"type": "object", "properties": {
            "file": {"type": "string"}, "space": {"type": "string"},
            "clips": {"type": "array", "maxItems": 20, "items": {"type": "object"}},
            "sounds": {"type": "array", "maxItems": 8, "items": {"type": "object"}},
            "layers": {"type": "array", "maxItems": 12, "items": {"type": "object"}},
            "join": {"type": "array", "maxItems": 4, "items": {"type": "string"}},
            "music": {"type": "object", "properties": {"file": {"type": "string"}, "volume": {"type": "number"}}, "required": ["file"], "additionalProperties": false},
            "output": {"type": "string", "enum": ["mp4", "gif", "mp3", "jpg"]},
            "saveAs": {"type": "string"},
            "steps": {"type": "array", "maxItems": 12, "items": {"type": "object"}}
        }, "required": ["steps"], "additionalProperties": false}),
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

/// The most one edit may read, all its files together.
const MOST_AT_ONCE: usize = 80 * 1024 * 1024;

/// Files of the person's own Space, counted against what one edit may read.
struct Files<'a> {
    spaces: &'a tara_spaces::Spaces,
    account: Uuid,
    space: Option<&'a str>,
    room: usize,
    kept: HashMap<String, Arc<Vec<u8>>>,
}

impl Files<'_> {
    async fn get(&mut self, file: &str) -> Result<Arc<Vec<u8>>, String> {
        if let Some(kept) = self.kept.get(file) {
            return Ok(kept.clone());
        }
        let bytes = self
            .spaces
            .read_own_file(self.account, self.space, file, tara_video::MAX_BYTES.min(self.room))
            .await
            .map_err(|error| format!("{file}: {}", error.1))?;
        self.room -= bytes.len();
        let bytes = Arc::new(bytes);
        self.kept.insert(file.to_owned(), bytes.clone());
        Ok(bytes)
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
    #[serde(deny_unknown_fields)]
    struct Piece {
        file: String,
        start: Option<f64>,
        end: Option<f64>,
        seconds: Option<f64>,
        zoom: Option<bool>,
        speed: Option<f64>,
        volume: Option<f64>,
        turn: Option<u32>,
        look: Option<tara_video::Look>,
        transition: Option<Way>,
    }
    #[derive(serde::Deserialize)]
    #[serde(deny_unknown_fields)]
    struct Way {
        kind: tara_video::Transition,
        seconds: Option<f64>,
    }
    #[derive(serde::Deserialize)]
    #[serde(rename_all = "camelCase", deny_unknown_fields)]
    struct Placed {
        file: String,
        at: f64,
        start: Option<f64>,
        end: Option<f64>,
        volume: Option<f64>,
        fade_in: Option<f64>,
        fade_out: Option<f64>,
    }
    #[derive(serde::Deserialize)]
    #[serde(deny_unknown_fields)]
    struct Over {
        file: Option<String>,
        /// A picture made by the caller, in base64.
        image: Option<String>,
        x: f64,
        y: f64,
        width: f64,
        start: Option<f64>,
        end: Option<f64>,
    }
    #[derive(serde::Deserialize)]
    #[serde(rename_all = "camelCase", deny_unknown_fields)]
    struct Input {
        file: Option<String>,
        clips: Option<Vec<Piece>>,
        layers: Option<Vec<Over>>,
        sounds: Option<Vec<Placed>>,
        space: Option<String>,
        save_as: Option<String>,
        join: Option<Vec<String>>,
        music: Option<Soundtrack>,
        output: Option<tara_video::Output>,
        steps: Vec<tara_video::Step>,
    }
    let started = std::time::Instant::now();
    let input: Input = serde_json::from_value(arguments).map_err(|error| format!("Invalid arguments: {error}"))?;
    tara_video::check(&input.steps).map_err(|error| error.1)?;
    let output = input.output.unwrap_or_default();
    // One file, that file and more to join, or clips with a piece or a time each.
    let pieces: Vec<Piece> = match (input.file, input.clips) {
        (Some(file), None) => std::iter::once(file)
            .chain(input.join.into_iter().flatten())
            .map(|file| Piece {
                file,
                start: None,
                end: None,
                seconds: None,
                zoom: None,
                speed: None,
                volume: None,
                turn: None,
                look: None,
                transition: None,
            })
            .collect(),
        (None, Some(clips)) if input.join.is_none() => clips,
        (None, None) if input.sounds.is_some() => Vec::new(),
        _ => return Err("Give `file` (and `join`), or `clips`, or only `sounds` for an MP3.".into()),
    };
    let placed = input.sounds.unwrap_or_default();
    let first = pieces.first().map(|piece| &piece.file).or(placed.first().map(|one| &one.file));
    let first = first.ok_or("Give at least one clip.")?.clone();
    let overs = input.layers.unwrap_or_default();
    if pieces.len() > tara_video::MAX_CLIPS || overs.len() > tara_video::MAX_LAYERS || placed.len() > tara_video::MAX_SOUNDS {
        return Err(format!(
            "At most {} clips, {} pictures on top and {} sounds.",
            tara_video::MAX_CLIPS,
            tara_video::MAX_LAYERS,
            tara_video::MAX_SOUNDS
        ));
    }
    // All of them are held at once, so together they have a limit too. A file cut into many scenes is read once.
    let mut read = Files {
        spaces,
        account,
        space: input.space.as_deref(),
        room: MOST_AT_ONCE,
        kept: HashMap::new(),
    };
    let mut sources = Vec::new();
    for piece in &pieces {
        sources.push(read.get(&piece.file).await?);
    }
    let mut pictures = Vec::new();
    for over in &overs {
        pictures.push(match (&over.file, &over.image) {
            (Some(file), None) => read.get(file).await?,
            (None, Some(image)) => {
                use base64::Engine as _;
                let made = base64::engine::general_purpose::STANDARD.decode(image);
                Arc::new(made.map_err(|_| "A layer's `image` is not base64.")?)
            }
            _ => return Err("A layer has a `file` or an `image`.".into()),
        });
    }
    let mut tunes = Vec::new();
    for one in &placed {
        tunes.push(read.get(&one.file).await?);
    }
    let sounds: Vec<tara_video::Sound> = placed
        .iter()
        .zip(&tunes)
        .map(|(one, bytes)| tara_video::Sound {
            bytes,
            at: one.at,
            start: one.start.unwrap_or(0.0),
            end: one.end,
            volume: one.volume.unwrap_or(1.0),
            fade_in: one.fade_in.unwrap_or(0.0),
            fade_out: one.fade_out.unwrap_or(0.0),
        })
        .collect();
    let clips: Vec<tara_video::Clip> = pieces
        .iter()
        .zip(&sources)
        .map(|(piece, bytes)| {
            let whole = tara_video::Clip::whole(bytes);
            tara_video::Clip {
                start: piece.start.unwrap_or(whole.start),
                end: piece.end,
                seconds: piece.seconds.unwrap_or(whole.seconds),
                zoom: piece.zoom.unwrap_or(whole.zoom),
                speed: piece.speed.unwrap_or(whole.speed),
                volume: piece.volume.unwrap_or(whole.volume),
                turn: piece.turn.unwrap_or(whole.turn),
                look: piece.look.unwrap_or(whole.look),
                transition: piece.transition.as_ref().map(|way| (way.kind, way.seconds.unwrap_or(0.5))),
                ..whole
            }
        })
        .collect();
    let layers: Vec<tara_video::Layer> = overs
        .iter()
        .zip(&pictures)
        .map(|(over, bytes)| tara_video::Layer {
            bytes,
            x: over.x,
            y: over.y,
            width: over.width,
            start: over.start,
            end: over.end,
        })
        .collect();
    let tune = match &input.music {
        Some(music) => Some(read.get(&music.file).await?),
        None => None,
    };
    let music = tune.as_ref().map(|bytes| tara_video::Music {
        bytes: bytes.as_slice(),
        volume: input.music.as_ref().and_then(|m| m.volume).unwrap_or(0.5),
    });
    let over = tara_video::Over {
        layers: &layers,
        sounds: &sounds,
    };
    let binary = std::env::var("FFMPEG_BIN")
        .ok()
        .filter(|path| !path.trim().is_empty())
        .ok_or("Video tools are not set up on this server.")?;
    let read = started.elapsed();
    let (done, waited) = tara_video::edit_timed(std::path::Path::new(&binary), &clips, &input.steps, output, music, &over)
        .await
        .map_err(|failure| match failure {
            tara_video::Failure::Theirs(said) => format!("The video tool could not do that: {said}"),
            tara_video::Failure::Late => "That took too long; try a shorter video or fewer steps.".to_owned(),
            tara_video::Failure::Ours(_) => "The video tool is unavailable right now.".to_owned(),
        })?;
    let stem = first.rsplit_once('.').map_or(first.as_str(), |(stem, _)| stem);
    let name = input
        .save_as
        .unwrap_or_else(|| format!("{stem}-edited.{}", output.extension()))
        .replace(['/', '\\'], "-");
    let made = started.elapsed();
    let mut saved = spaces
        .save_file(account, input.space.as_deref(), &name, &done, once)
        .await
        .map_err(|error| error.1)?;
    // Where the time went, in milliseconds: opening the files, waiting for other edits, making it, keeping it.
    let ms = |time: std::time::Duration| u64::try_from(time.as_millis()).unwrap_or(u64::MAX);
    saved["took"] = json!({
        "read": ms(read),
        "wait": ms(waited),
        "make": ms(made.saturating_sub(read + waited)),
        "save": ms(started.elapsed().saturating_sub(made)),
    });
    Ok(saved)
}
