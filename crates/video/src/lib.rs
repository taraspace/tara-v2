//! Video editing with `ffmpeg` (`FFMPEG_BIN`): fixed, range-checked steps on one video file, in a scratch folder of
//! its own with no environment and no network, for the seconds a call takes. No filter text, path or link ever comes
//! from a caller: every step is a name and numbers, and the filter graph is built here. No model is called, so it
//! costs nothing, and the same steps on the same video give the same edit. Videos are never logged or kept here;
//! the caller reads the file from the person's own Space and saves the result back.
#![forbid(unsafe_code)]

mod captions;
pub use captions::{Caption, MAX_CAPTION_CHARS, MAX_CAPTIONS, Said};

use std::path::Path;
use std::sync::OnceLock;
use std::time::Duration;

use serde::Deserialize;
use tara_db::{Result, bad};
use tokio::process::Command;
use tokio::sync::Semaphore;

pub const MAX_STEPS: usize = 12;
/// The most a source or a result may be (the same as a file in Spaces).
pub const MAX_BYTES: usize = 20 * 1024 * 1024;
pub const MAX_EDGE: u32 = 1920;
/// Seconds one call may take, and calls at once on one core copy.
pub const SECONDS: u64 = 120;
/// Clips that may be joined into one, and the picture size they are all brought to.
pub const MAX_CLIPS: usize = 20;
/// Pictures laid over a video at once, and seconds a still picture may be shown for.
pub const MAX_LAYERS: usize = 12;
/// Sounds placed under a video at once.
pub const MAX_SOUNDS: usize = 8;
pub const STILL: std::ops::RangeInclusive<f64> = 0.5..=30.0;
const JOIN_SIZE: (u32, u32) = (1280, 720);
pub const AT_ONCE: usize = 1;

/// One step, applied in order. Times are seconds of the video as it is at that step.
#[derive(Deserialize, Clone, Debug, PartialEq)]
#[serde(tag = "op", rename_all = "kebab-case", deny_unknown_fields)]
pub enum Step {
    /// Keep from `start` to `end` (to the end if `end` is left out).
    Trim {
        start: f64,
        end: Option<f64>,
    },
    /// A rectangle as fractions of the picture.
    Crop {
        x: f64,
        y: f64,
        width: f64,
        height: f64,
    },
    /// New width in pixels; the height follows. 2 to 1920.
    Resize {
        width: u32,
    },
    /// The exact size of the result, 64 to 1920 each way: 1920x1080 is wide, 1080x1920 a short, 1080x1080 a square.
    Frame {
        width: u32,
        height: u32,
        #[serde(default)]
        fit: Fit,
    },
    /// 0.25 (slow) to 4 (fast); sound follows.
    Speed {
        factor: f64,
    },
    /// 0, 90, 180 or 270 degrees clockwise.
    Rotate {
        degrees: u32,
    },
    Flip {
        horizontal: bool,
    },
    /// A fade of picture and sound, `in` or `out`, from `start` for `duration` seconds.
    Fade {
        direction: Direction,
        start: f64,
        duration: f64,
    },
    Grayscale,
    /// Sound louder or quieter: 0 to 4 times.
    Volume {
        factor: f64,
    },
    /// Drop the sound.
    Mute,
    /// Words on the picture. `x` and `y` place the text as fractions of the free space (0 left or top, 0.5 centred,
    /// 1 right or bottom); `size` is its height as a fraction of the picture (0.02 to 0.3); `color` is `#RRGGBB`;
    /// `start` and `end` (seconds) show it only between them. Needs a font on the server (`FFMPEG_FONT`).
    Text {
        content: String,
        x: f64,
        y: f64,
        size: f64,
        color: String,
        start: Option<f64>,
        end: Option<f64>,
    },
}

#[derive(Deserialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Direction {
    In,
    Out,
}

/// How a picture of another shape goes into a frame.
#[derive(Deserialize, Clone, Copy, Debug, PartialEq, Default)]
#[serde(rename_all = "lowercase")]
pub enum Fit {
    /// All of it, over a blurred copy of itself.
    #[default]
    Blur,
    /// It fills the frame and what sticks out is cut off.
    Crop,
    /// All of it, on black.
    Black,
}

/// One clip: a video, or a still picture shown for `seconds`.
pub struct Clip<'a> {
    pub bytes: &'a [u8],
    /// Only this piece of a video, in its own seconds.
    pub start: f64,
    pub end: Option<f64>,
    /// How long a still picture is shown.
    pub seconds: f64,
    /// A still picture slowly comes nearer.
    pub zoom: bool,
    /// 0.25 to 4; the sound follows.
    pub speed: f64,
    /// Its own sound, 0 to 2 times.
    pub volume: f64,
    /// 0, 90, 180 or 270 degrees clockwise.
    pub turn: u32,
    pub look: Look,
    /// How it comes in over the clip before it, and for how many seconds (0.1 to 3). The two overlap for that long, and
    /// never for more than half of either. The first clip has nothing before it.
    pub transition: Option<(Transition, f64)>,
}

/// How one clip gives way to the next. Without one it is a plain cut.
#[derive(Deserialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Transition {
    Dissolve,
    Black,
    White,
    /// The next pushes in from the right.
    Slide,
    /// The next pushes in from below.
    Rise,
    /// The next is uncovered from the right.
    Wipe,
    /// The next opens as a circle from the middle.
    Circle,
}

impl Transition {
    fn filter(self) -> &'static str {
        match self {
            Transition::Dissolve => "fade",
            Transition::Black => "fadeblack",
            Transition::White => "fadewhite",
            Transition::Slide => "slideleft",
            Transition::Rise => "slideup",
            Transition::Wipe => "wipeleft",
            Transition::Circle => "circleopen",
        }
    }
}

/// The colours of a clip. Each is nine numbers, the same ones the web editor shows it with (`lib/media/project.ts`).
#[derive(Deserialize, Clone, Copy, Debug, PartialEq, Default)]
#[serde(rename_all = "lowercase")]
pub enum Look {
    #[default]
    None,
    Mono,
    Warm,
    Cool,
    Vivid,
    Vintage,
}

impl Look {
    fn filter(self) -> Option<&'static str> {
        Some(match self {
            Look::None => return None,
            Look::Mono => "colorchannelmixer=.299:.587:.114:0:.299:.587:.114:0:.299:.587:.114",
            Look::Warm => "colorchannelmixer=1.08:.04:0:0:.02:1:0:0:0:.02:.84",
            Look::Cool => "colorchannelmixer=.86:.02:0:0:0:1:.02:0:0:.05:1.08",
            Look::Vivid => "colorchannelmixer=1.28:-.235:-.045:0:-.12:1.165:-.045:0:-.12:-.235:1.355",
            Look::Vintage => "colorchannelmixer=.63:.3:.09:0:.2:.72:.08:0:.16:.3:.44",
        })
    }
}

/// A sound placed at a moment of the finished video.
pub struct Sound<'a> {
    pub bytes: &'a [u8],
    /// When it starts to play, in seconds of the result.
    pub at: f64,
    /// The piece of the file that is played.
    pub start: f64,
    pub end: Option<f64>,
    pub volume: f64,
    pub fade_in: f64,
    pub fade_out: f64,
    /// Someone speaking: the other placed sounds are quieter while it plays.
    pub voice: bool,
}

/// All that is laid over the clips: pictures on the picture, sounds under the sound.
#[derive(Default)]
pub struct Over<'a> {
    pub layers: &'a [Layer<'a>],
    pub sounds: &'a [Sound<'a>],
    pub captions: &'a [Caption],
}

impl<'a> Clip<'a> {
    pub fn whole(bytes: &'a [u8]) -> Self {
        Self {
            bytes,
            start: 0.0,
            end: None,
            seconds: 4.0,
            zoom: false,
            speed: 1.0,
            volume: 1.0,
            turn: 0,
            look: Look::None,
            transition: None,
        }
    }
}

/// A picture laid over the finished video. Its left, top and width are fractions of the frame; the height follows.
pub struct Layer<'a> {
    pub bytes: &'a [u8],
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub start: Option<f64>,
    pub end: Option<f64>,
}

/// What comes out.
#[derive(Deserialize, Clone, Copy, Debug, PartialEq, Default)]
#[serde(rename_all = "lowercase")]
pub enum Output {
    /// H.264 and AAC in an MP4, the one that plays everywhere.
    #[default]
    Mp4,
    /// A looping picture, at most 480 pixels wide and 15 frames a second.
    Gif,
    /// Only the sound, as MP3; the source may be a sound file itself. 20 minutes at most, which is about 19 MB.
    Mp3,
    /// One still picture, the first frame after the steps.
    Jpg,
}

impl Output {
    pub fn extension(self) -> &'static str {
        match self {
            Output::Mp4 => "mp4",
            Output::Gif => "gif",
            Output::Mp3 => "mp3",
            Output::Jpg => "jpg",
        }
    }
}

#[derive(Debug)]
pub enum Failure {
    /// Ours: the program is missing or could not start.
    Ours(String),
    /// Theirs: the video or the steps could not be used. What it said is kept.
    Theirs(String),
    Late,
}

fn within(value: f64, low: f64, high: f64, what: &str) -> Result<()> {
    if value.is_finite() && value >= low && value <= high {
        Ok(())
    } else {
        Err(bad(&format!("{what} must be between {low} and {high}")))
    }
}

/// Checks every step.
pub fn check(steps: &[Step]) -> Result<()> {
    if steps.len() > MAX_STEPS {
        return Err(bad(&format!("Send at most {MAX_STEPS} steps")));
    }
    for step in steps {
        match step {
            Step::Trim { start, end } => {
                within(*start, 0.0, 36_000.0, "trim start")?;
                if let Some(end) = end {
                    within(*end, 0.0, 36_000.0, "trim end")?;
                    if end <= start {
                        return Err(bad("A trim must end after it starts"));
                    }
                }
            }
            Step::Crop { x, y, width, height } => {
                within(*x, 0.0, 1.0, "crop x")?;
                within(*y, 0.0, 1.0, "crop y")?;
                within(*width, 0.05, 1.0, "crop width")?;
                within(*height, 0.05, 1.0, "crop height")?;
                if x + width > 1.0001 || y + height > 1.0001 {
                    return Err(bad("The crop goes outside the picture"));
                }
            }
            Step::Resize { width } => within(f64::from(*width), 2.0, f64::from(MAX_EDGE), "width")?,
            Step::Frame { width, height, .. } => {
                within(f64::from(*width), 64.0, f64::from(MAX_EDGE), "frame width")?;
                within(f64::from(*height), 64.0, f64::from(MAX_EDGE), "frame height")?;
            }
            Step::Speed { factor } => within(*factor, 0.25, 4.0, "speed")?,
            Step::Rotate { degrees } => {
                if ![0, 90, 180, 270].contains(degrees) {
                    return Err(bad("Rotate by 0, 90, 180 or 270 degrees"));
                }
            }
            Step::Flip { .. } | Step::Grayscale | Step::Mute => {}
            Step::Fade { start, duration, .. } => {
                within(*start, 0.0, 36_000.0, "fade start")?;
                within(*duration, 0.1, 60.0, "fade duration")?;
            }
            Step::Volume { factor } => within(*factor, 0.0, 4.0, "volume")?,
            Step::Text {
                content,
                x,
                y,
                size,
                color,
                start,
                end,
            } => {
                let long = content.chars().count();
                if long == 0 || long > 200 || content.chars().any(char::is_control) {
                    return Err(bad("Text is 1 to 200 characters on one line"));
                }
                within(*x, 0.0, 1.0, "text x")?;
                within(*y, 0.0, 1.0, "text y")?;
                within(*size, 0.02, 0.3, "text size")?;
                let hex = color.strip_prefix('#').unwrap_or("");
                if hex.len() != 6 || !hex.chars().all(|c| c.is_ascii_hexdigit()) {
                    return Err(bad("Text colour is like #ffffff"));
                }
                within(start.unwrap_or(0.0), 0.0, 36_000.0, "text start")?;
                if let Some(end) = end {
                    within(*end, 0.0, 36_000.0, "text end")?;
                    if *end <= start.unwrap_or(0.0) {
                        return Err(bad("Text must end after it starts"));
                    }
                }
            }
        }
    }
    Ok(())
}

/// What the video is, from its first bytes, as the name of the container to force. Anything else is refused, so
/// a playlist or script that names other files never reaches the program.
pub fn kind(bytes: &[u8]) -> Option<&'static str> {
    if bytes.len() > 12 && &bytes[4..8] == b"ftyp" {
        Some("mov,mp4,m4a,3gp,3g2,mj2")
    } else if bytes.starts_with(&[0x1A, 0x45, 0xDF, 0xA3]) {
        Some("matroska,webm")
    } else if bytes.starts_with(b"GIF8") {
        Some("gif")
    } else {
        None
    }
}

/// A still picture's demuxer, from its first bytes: JPEG, PNG or WebP.
fn still_kind(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Some("jpeg_pipe")
    } else if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("png_pipe")
    } else if bytes.len() > 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        Some("webp_pipe")
    } else {
        None
    }
}

const fn even(edge: u32) -> u32 {
    edge / 2 * 2
}

/// The filter that brings any picture to one size. `n` keeps the names of two of them apart in one chain.
fn frame(width: u32, height: u32, fit: Fit, n: usize) -> String {
    let (w, h) = (even(width), even(height));
    match fit {
        Fit::Crop => format!("scale={w}:{h}:force_original_aspect_ratio=increase,crop={w}:{h},setsar=1"),
        Fit::Black => format!("scale={w}:{h}:force_original_aspect_ratio=decrease,pad={w}:{h}:(ow-iw)/2:(oh-ih)/2,setsar=1"),
        // Blurred at an eighth of the size: the same look for a small part of the work.
        Fit::Blur => {
            let (sw, sh) = (even(w / 8).max(8), even(h / 8).max(8));
            format!(
                "split[fa{n}][fb{n}];[fa{n}]scale={sw}:{sh}:force_original_aspect_ratio=increase,crop={sw}:{sh},boxblur=4:2,eq=brightness=-0.08,scale={w}:{h}[fc{n}];\
                 [fb{n}]scale={w}:{h}:force_original_aspect_ratio=decrease[fd{n}];[fc{n}][fd{n}]overlay=(W-w)/2:(H-h)/2,setsar=1"
            )
        }
    }
}

/// The frame the steps end in. Nothing after it may change the size, so what is laid on top lands where it was put.
fn framed(steps: &[Step]) -> Option<(u32, u32, Fit)> {
    steps.iter().rev().find_map(|step| match step {
        Step::Frame { width, height, fit } => Some(Some((even(*width), even(*height), *fit))),
        Step::Crop { .. } | Step::Resize { .. } | Step::Rotate { .. } => Some(None),
        _ => None,
    })?
}

/// About how long the result plays, from the length of what goes in.
fn lasts(steps: &[Step], seconds: f64) -> f64 {
    steps.iter().fold(seconds, |now, step| match step {
        Step::Trim { start, end } => (end.unwrap_or(now).min(now) - start).max(0.0),
        Step::Speed { factor } => now / factor,
        _ => now,
    })
}

fn num(value: f64) -> String {
    let text = format!("{value:.3}");
    text.trim_end_matches('0').trim_end_matches('.').to_owned()
}

/// `atempo` takes 0.5 to 2 a time; chain it for the rest.
fn tempo(factor: f64) -> String {
    let mut left = factor;
    let mut parts = Vec::new();
    while left > 2.0 {
        parts.push("atempo=2".to_owned());
        left /= 2.0;
    }
    while left < 0.5 {
        parts.push("atempo=0.5".to_owned());
        left /= 0.5;
    }
    parts.push(format!("atempo={}", num(left)));
    parts.join(",")
}

/// What the steps need: picture and sound filter chains, whether the sound is dropped, and the words to write into
/// files of the scratch folder (the words never go into a filter text).
pub struct Plan {
    pub video: Vec<String>,
    pub audio: Vec<String>,
    pub mute: bool,
    pub words: Vec<(String, String)>,
}

/// The picture and sound filter chains for the steps. Text steps need `font` (a font file's path) and are left out
/// without one.
pub fn filters(steps: &[Step], font: Option<&str>) -> Plan {
    let mut plan = Plan {
        video: Vec::new(),
        audio: Vec::new(),
        mute: false,
        words: Vec::new(),
    };
    for step in steps {
        match step {
            Step::Trim { start, end } => {
                let span = match end {
                    Some(end) => format!("start={}:end={}", num(*start), num(*end)),
                    None => format!("start={}", num(*start)),
                };
                plan.video.push(format!("trim={span},setpts=PTS-STARTPTS"));
                plan.audio.push(format!("atrim={span},asetpts=PTS-STARTPTS"));
            }
            Step::Crop { x, y, width, height } => {
                let (x, y, width, height) = (num(*x), num(*y), num(*width), num(*height));
                plan.video.push(format!("crop=trunc(iw*{width}/2)*2:trunc(ih*{height}/2)*2:iw*{x}:ih*{y}"));
            }
            Step::Resize { width } => plan.video.push(format!("scale={}:-2", width / 2 * 2)),
            Step::Frame { width, height, fit } => plan.video.push(frame(*width, *height, *fit, plan.video.len())),
            Step::Speed { factor } => {
                plan.video.push(format!("setpts=PTS/{}", num(*factor)));
                plan.audio.push(tempo(*factor));
            }
            Step::Rotate { degrees } => match degrees {
                90 => plan.video.push("transpose=1".into()),
                180 => plan.video.push("hflip,vflip".into()),
                270 => plan.video.push("transpose=2".into()),
                _ => {}
            },
            Step::Flip { horizontal } => plan.video.push(if *horizontal { "hflip" } else { "vflip" }.into()),
            Step::Fade { direction, start, duration } => {
                let way = if *direction == Direction::In { "in" } else { "out" };
                plan.video.push(format!("fade=t={way}:st={}:d={}", num(*start), num(*duration)));
                plan.audio.push(format!("afade=t={way}:st={}:d={}", num(*start), num(*duration)));
            }
            Step::Grayscale => plan.video.push("format=gray,format=yuv420p".into()),
            Step::Volume { factor } => plan.audio.push(format!("volume={}", num(*factor))),
            Step::Mute => plan.mute = true,
            Step::Text {
                content,
                x,
                y,
                size,
                color,
                start,
                end,
            } => {
                let Some(font) = font else { continue };
                let file = format!("words{}.txt", plan.words.len());
                let when = match (start, end) {
                    (None, None) => String::new(),
                    (s, Some(e)) => format!(":enable='between(t,{},{})'", num(s.unwrap_or(0.0)), num(*e)),
                    (s, None) => format!(":enable='gte(t,{})'", num(s.unwrap_or(0.0))),
                };
                plan.video.push(format!(
                    "drawtext=fontfile='{}':textfile={file}:expansion=none:fontcolor=0x{}:fontsize=h*{}:x=(w-text_w)*{}:y=(h-text_h)*{}:box=1:boxcolor=black@0.4:boxborderw=12{when}",
                    font_path(font),
                    &color[1..],
                    num(*size),
                    num(*x),
                    num(*y)
                ));
                plan.words.push((file, content.clone()));
            }
        }
    }
    plan
}

/// Placed sounds as the program takes them: each one's demuxer and filter, and how long the result is.
#[derive(Default)]
pub struct Placed {
    pub sounds: Vec<(&'static str, String)>,
    pub seconds: f64,
}

/// How much of a sound is left under a voice, and the seconds it takes to go down before it and up after it. The web
/// editor's preview does the same (`stage.ts`).
const UNDER: f64 = 0.3;
const EASE: f64 = 0.3;

/// The filter that makes a sound quieter while the voices play, or nothing.
fn under(one: &Sound<'_>, sounds: &[Sound<'_>], seconds: f64) -> String {
    if one.voice {
        return String::new();
    }
    let mut deep = String::new();
    for voice in sounds.iter().filter(|other| other.voice) {
        // In the sound's own time, which begins where it is placed.
        let from = voice.at - one.at;
        let to = from + voice.end.map_or(seconds - voice.at, |end| end - voice.start);
        let this = format!("clip(min((t-{})/{EASE},({}-t)/{EASE}),0,1)", num(from - EASE), num(to + EASE));
        deep = if deep.is_empty() { this } else { format!("max({deep},{this})") };
    }
    if deep.is_empty() {
        deep
    } else {
        format!(",volume='1-{}*{deep}':eval=frame", num(1.0 - UNDER))
    }
}

impl Placed {
    fn of(all: &[Sound<'_>], seconds: f64) -> Self {
        let sounds = all
            .iter()
            .filter_map(|one| {
                // Never past the end of the video, so a fade out is heard there.
                let room = (seconds - one.at).max(0.1);
                let long = one.end.map_or(room, |end| (end - one.start).min(room));
                let mut filter = format!(
                    "atrim=start={}:duration={},asetpts=PTS-STARTPTS,volume={}",
                    num(one.start),
                    num(long),
                    num(one.volume)
                );
                filter.push_str(&under(one, all, seconds));
                if one.fade_in > 0.0 {
                    filter.push_str(&format!(",afade=t=in:st=0:d={}", num(one.fade_in.min(long))));
                }
                if one.fade_out > 0.0 && one.end.is_some() {
                    let fade = one.fade_out.min(long);
                    filter.push_str(&format!(",afade=t=out:st={}:d={}", num(long - fade), num(fade)));
                }
                let wait = (one.at * 1000.0).round();
                filter.push_str(&format!(",aresample=44100,aformat=channel_layouts=stereo,adelay={wait}:all=1"));
                Some((sound_kind(one.bytes)?, filter))
            })
            .collect();
        Self { sounds, seconds }
    }

    /// The graph that mixes them with the video's own sound, if that is kept, into `[a]`.
    fn graph(&self, own: Option<&str>) -> String {
        // The silence (the last input) comes first and says how long the mix is.
        let mut graph = String::new();
        let mut names = format!("[{}:a]", self.sounds.len() + 1);
        if let Some(filter) = own {
            graph.push_str(&format!("[0:a:0]{filter},aresample=44100,aformat=channel_layouts=stereo[own];"));
            names.push_str("[own]");
        }
        for (i, (_, filter)) in self.sounds.iter().enumerate() {
            graph.push_str(&format!("[{}:a:0]{filter}[s{i}];", i + 1));
            names.push_str(&format!("[s{i}]"));
        }
        let count = self.sounds.len() + 1 + usize::from(own.is_some());
        // The limiter keeps several loud sounds together from crackling.
        format!("{graph}{names}amix=inputs={count}:duration=first:normalize=0,alimiter=limit=0.97:level=0[a]")
    }
}

/// The whole argument list for one run (input `input`, result `output.<ext>`). With `music` (demuxer name and
/// loudness) a sound file `music` is played under an MP4, looped to the video's length; `sound` says the video has
/// its own sound. `placed` sounds are the inputs after it, `sound0` and on. `rate` is the most kilobits a second the picture may take.
pub fn arguments(plan: &mut Plan, container: &str, output: Output, music: Option<(&str, f64)>, sound: bool, rate: u32, placed: &Placed) -> Vec<String> {
    let mut args: Vec<String> = [
        "-nostdin",
        "-threads",
        "2",
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-protocol_whitelist",
        "file",
        "-f",
        container,
        "-i",
        "input",
    ]
    .map(String::from)
    .into();
    if let (Some((kind, _)), Output::Mp4) = (music, output) {
        args.extend(["-stream_loop", "-1", "-f", kind, "-i", "music"].map(String::from));
    }
    if matches!(output, Output::Mp4 | Output::Mp3) {
        for (i, (kind, _)) in placed.sounds.iter().enumerate() {
            args.extend(["-f", kind, "-i", &format!("sound{i}")].map(String::from));
        }
        if !placed.sounds.is_empty() {
            args.extend(silence(placed.seconds));
        }
    }
    let (video, audio, mute) = (&mut plan.video, &plan.audio, plan.mute);
    let own = if audio.is_empty() { "anull".to_owned() } else { audio.join(",") };
    let mixed = (!placed.sounds.is_empty()).then(|| placed.graph((sound && !mute).then_some(own.as_str())));
    let mut put = |list: &[&str]| args.extend(list.iter().map(|s| (*s).to_owned()));
    match output {
        Output::Mp4 => {
            video.push("format=yuv420p".into());
            put(&["-vf", &video.join(",")]);
            match music {
                Some((_, loud)) => {
                    let filter = if audio.is_empty() { "anull".to_owned() } else { audio.join(",") };
                    let loud = num(loud);
                    let graph = if sound && !mute {
                        format!("[0:a]{filter}[o];[1:a]volume={loud}[m];[o][m]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[a]")
                    } else {
                        format!("[1:a]volume={loud}[a]")
                    };
                    put(&[
                        "-filter_complex",
                        &graph,
                        "-map",
                        "0:v:0",
                        "-map",
                        "[a]",
                        "-c:a",
                        "aac",
                        "-b:a",
                        "128k",
                        "-shortest",
                    ]);
                }
                None if mixed.is_some() => put(&[
                    "-filter_complex",
                    mixed.as_deref().unwrap_or_default(),
                    "-map",
                    "0:v:0",
                    "-map",
                    "[a]",
                    "-c:a",
                    "aac",
                    "-b:a",
                    "160k",
                ]),
                None if mute => put(&["-an"]),
                None => {
                    if !audio.is_empty() {
                        put(&["-af", &audio.join(",")]);
                    }
                    put(&["-map", "0:v:0", "-map", "0:a?", "-c:a", "aac", "-b:a", "128k"]);
                }
            }
            put(&[
                "-c:v",
                "libx264",
                "-preset",
                "veryfast",
                "-crf",
                "23",
                "-maxrate",
                &format!("{rate}k"),
                "-bufsize",
                &format!("{}k", rate * 2),
                "-movflags",
                "+faststart",
                "-t",
                "600",
                "output.mp4",
            ]);
        }
        Output::Gif => {
            video.extend([
                "fps=15".into(),
                "scale='min(480,iw)':-2:flags=lanczos".into(),
                "split[a][b];[a]palettegen[p];[b][p]paletteuse".into(),
            ]);
            put(&["-vf", &video.join(","), "-an", "-t", "30", "output.gif"]);
        }
        Output::Mp3 => {
            if let Some(graph) = &mixed {
                put(&["-filter_complex", graph, "-map", "[a]"]);
            } else if !audio.is_empty() {
                put(&["-af", &audio.join(",")]);
            }
            put(&["-vn", "-c:a", "libmp3lame", "-b:a", "128k", "-t", "1200", "output.mp3"]);
        }
        Output::Jpg => {
            if !video.is_empty() {
                put(&["-vf", &video.join(",")]);
            }
            put(&["-frames:v", "1", "-q:v", "3", "output.jpg"]);
        }
    }
    args
}

/// Sound played under a video: the file's bytes and how loud (0 to 2 times).
pub struct Music<'a> {
    pub bytes: &'a [u8],
    pub volume: f64,
}

/// The demuxer for a sound file, from its first bytes: MP3, WAV, Ogg or M4A. Anything else is refused.
pub fn music_kind(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(b"ID3") || bytes.starts_with(&[0xFF, 0xFB]) || bytes.starts_with(&[0xFF, 0xF3]) || bytes.starts_with(&[0xFF, 0xF2]) {
        Some("mp3")
    } else if bytes.len() > 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WAVE" {
        Some("wav")
    } else if bytes.starts_with(b"OggS") {
        Some("ogg")
    } else if bytes.len() > 12 && &bytes[4..8] == b"ftyp" {
        Some("mov,mp4,m4a,3gp,3g2,mj2")
    } else {
        None
    }
}

/// The demuxer for a sound file that is edited by itself: what music may be, and FLAC.
fn sound_kind(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(b"fLaC") { Some("flac") } else { music_kind(bytes) }
}

/// A font path made safe for a filter: forward slashes, colons and quotes escaped.
fn font_path(path: &str) -> String {
    path.replace('\\', "/").replace(':', "\\:").replace('\'', "\\'")
}

fn slots() -> &'static Semaphore {
    static SLOTS: OnceLock<Semaphore> = OnceLock::new();
    SLOTS.get_or_init(|| Semaphore::new(AT_ONCE))
}

/// Runs the steps on a video and returns the result's bytes.
pub async fn edit(binary: &Path, source: &[u8], steps: &[Step], output: Output) -> std::result::Result<Vec<u8>, Failure> {
    edit_joined(binary, &[Clip::whole(source)], steps, output, None, &Over::default()).await
}

/// Like `edit`, but with several clips played one after the other first (the first clip's sound and picture, then the
/// next, up to `MAX_CLIPS`). A clip may be a still picture. Every clip is brought to the size of the `frame` step, or
/// 1280x720 without one, at 30 frames with stereo sound (silence where a clip has none) so they fit together; then the
/// steps run on the whole, the layers go on top and the placed sounds under it. With no clips at all, the placed sounds
/// alone make an MP3.
pub async fn edit_joined(
    binary: &Path,
    clips: &[Clip<'_>],
    steps: &[Step],
    output: Output,
    music: Option<Music<'_>>,
    over: &Over<'_>,
) -> std::result::Result<Vec<u8>, Failure> {
    edit_timed(binary, clips, steps, output, music, over).await.map(|(bytes, _)| bytes)
}

/// `edit_joined`, and how long it waited for other edits before its own began.
pub async fn edit_timed(
    binary: &Path,
    clips: &[Clip<'_>],
    steps: &[Step],
    output: Output,
    music: Option<Music<'_>>,
    over: &Over<'_>,
) -> std::result::Result<(Vec<u8>, Duration), Failure> {
    check(steps).map_err(|error| Failure::Theirs(error.1))?;
    let layers = over.layers;
    if over.sounds.len() > MAX_SOUNDS || (music.is_some() && !over.sounds.is_empty()) {
        return Err(Failure::Theirs(format!("Give `music` or up to {MAX_SOUNDS} placed sounds, not both")));
    }
    for one in over.sounds {
        let end = one.end.unwrap_or(36_000.0);
        let numbers = [
            (one.at, 0.0, 36_000.0),
            (one.start, 0.0, 36_000.0),
            (end, 0.0, 36_000.0),
            (one.volume, 0.0, 2.0),
            (one.fade_in, 0.0, 30.0),
            (one.fade_out, 0.0, 30.0),
        ];
        if end <= one.start || numbers.into_iter().any(|(value, low, high)| within(value, low, high, "").is_err()) {
            return Err(Failure::Theirs("a placed sound's times or volume are out of range".into()));
        }
        if one.bytes.len() > MAX_BYTES || sound_kind(one.bytes).is_none() {
            return Err(Failure::Theirs("a placed sound must be an MP3, WAV, Ogg, FLAC or M4A file".into()));
        }
    }
    if layers.len() > MAX_LAYERS {
        return Err(Failure::Theirs(format!("At most {MAX_LAYERS} pictures can be laid on top")));
    }
    if !layers.is_empty() && framed(steps).is_none() {
        return Err(Failure::Theirs(
            "to lay pictures on top, give the size with a `frame` step, after any crop, resize or rotate".into(),
        ));
    }
    for layer in layers {
        let placed = [(layer.x, -1.0, 1.0), (layer.y, -1.0, 1.0), (layer.width, 0.01, 2.0)];
        let timed = [layer.start, layer.end].into_iter().flatten().map(|at| (at, 0.0, 36_000.0));
        if placed.into_iter().chain(timed).any(|(value, low, high)| within(value, low, high, "").is_err()) {
            return Err(Failure::Theirs("a picture on top is placed outside the video or its times".into()));
        }
        if layer.bytes.len() > MAX_BYTES || still_kind(layer.bytes).is_none() {
            return Err(Failure::Theirs("a picture on top must be a JPEG, PNG or WebP".into()));
        }
    }
    if over.captions.len() > MAX_CAPTIONS || (!over.captions.is_empty() && framed(steps).is_none()) {
        return Err(Failure::Theirs(format!(
            "At most {MAX_CAPTIONS} captions, and give the size with a `frame` step, after any crop, resize or rotate"
        )));
    }
    for one in over.captions {
        let numbers = [
            (one.start, 0.0, 36_000.0),
            (one.end, 0.0, 36_000.0),
            (one.x, 0.0, 1.0),
            (one.y, 0.0, 1.0),
            (one.size, 0.02, 0.4),
        ];
        let colour = one.colour.len() == 7 && one.colour.starts_with('#') && one.colour[1..].chars().all(|c| c.is_ascii_hexdigit());
        if one.end <= one.start || !colour || numbers.into_iter().any(|(value, low, high)| within(value, low, high, "").is_err()) {
            return Err(Failure::Theirs("a caption's times, place, size or colour are out of range".into()));
        }
        if one.text.trim().is_empty() || one.text.chars().count() > MAX_CAPTION_CHARS {
            return Err(Failure::Theirs(format!("a caption has 1 to {MAX_CAPTION_CHARS} letters")));
        }
    }
    let sources: Vec<&[u8]> = clips.iter().map(|clip| clip.bytes).collect();
    for clip in clips {
        let ends = clip.end.unwrap_or(36_000.0);
        if within(clip.start, 0.0, 36_000.0, "").is_err() || !ends.is_finite() || ends <= clip.start || !STILL.contains(&clip.seconds) {
            return Err(Failure::Theirs(
                "a clip must end after it starts, and a picture is shown for 0.5 to 30 seconds".into(),
            ));
        }
        let over = clip.transition.map_or(0.5, |(_, seconds)| seconds);
        let numbers = [(clip.speed, 0.25, 4.0), (clip.volume, 0.0, 2.0), (over, 0.1, 3.0)];
        if numbers.into_iter().any(|(value, low, high)| within(value, low, high, "").is_err()) || ![0, 90, 180, 270].contains(&clip.turn) {
            return Err(Failure::Theirs(
                "a clip's speed is 0.25 to 4, its volume 0 to 2, its transition 0.1 to 3 seconds and its turn 0, 90, 180 or 270".into(),
            ));
        }
    }
    let font = std::env::var("FFMPEG_FONT")
        .ok()
        .filter(|path| !path.trim().is_empty() && Path::new(path).is_file());
    if font.is_none() && steps.iter().any(|step| matches!(step, Step::Text { .. })) {
        return Err(Failure::Theirs("text on video is not set up on this server (no font)".into()));
    }
    let music = match music {
        Some(music) => {
            if output != Output::Mp4 {
                return Err(Failure::Theirs("music can only be added to an MP4".into()));
            }
            if music.bytes.is_empty() || music.bytes.len() > MAX_BYTES || !(0.0..=2.0).contains(&music.volume) {
                return Err(Failure::Theirs("that sound file is too big, or its volume is not between 0 and 2".into()));
            }
            let kind = music_kind(music.bytes).ok_or_else(|| Failure::Theirs("music must be an MP3, WAV, Ogg or M4A file".into()))?;
            Some((music, kind))
        }
        None => None,
    };
    let only_sounds = sources.is_empty() && output == Output::Mp3 && !over.sounds.is_empty();
    if only_sounds && over.sounds.iter().any(|one| one.end.is_none()) {
        return Err(Failure::Theirs("sounds without a video each need an `end`".into()));
    }
    if (sources.is_empty() && !only_sounds) || sources.len() > MAX_CLIPS {
        return Err(Failure::Theirs(format!("Send 1 to {MAX_CLIPS} videos")));
    }
    let mut kinds = Vec::new();
    for source in &sources {
        if source.is_empty() || source.len() > MAX_BYTES {
            return Err(Failure::Theirs("That video is too big".into()));
        }
        // One sound file can be cut and changed too, as long as sound is what comes out.
        let sound = if output == Output::Mp3 && sources.len() == 1 {
            sound_kind(source)
        } else {
            None
        };
        kinds.push(
            kind(source)
                .or(sound)
                .or(still_kind(source).filter(|_| output != Output::Mp3 || sources.len() > 1 || !over.sounds.is_empty()))
                .ok_or_else(|| Failure::Theirs("That file is not an MP4, MOV, WebM, MKV or GIF video, or a JPEG, PNG or WebP picture".into()))?,
        );
    }
    let asked = std::time::Instant::now();
    let _slot = slots().acquire().await.map_err(|error| Failure::Ours(error.to_string()))?;
    let waited = asked.elapsed();
    let folder = std::env::temp_dir().join(format!("ffmpeg-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&folder).await.map_err(|error| Failure::Ours(error.to_string()))?;
    let result = tokio::time::timeout(
        Duration::from_secs(SECONDS),
        inside(binary, &folder, clips, &kinds, steps, output, font.as_deref(), music, over),
    )
    .await;
    let _ = tokio::fs::remove_dir_all(&folder).await;
    result.unwrap_or(Err(Failure::Late)).map(|bytes| (bytes, waited))
}

/// One call of the program in the scratch folder: nothing handed to it but the arguments. What it printed on its
/// error channel comes back, and a failure carries the last line of it.
async fn run(binary: &Path, folder: &Path, args: Vec<String>) -> std::result::Result<String, (Failure, String)> {
    let mut command = if cfg!(unix) {
        let mut command = Command::new("nice");
        command.args(["-n", "10"]).arg(binary);
        command
    } else {
        Command::new(binary)
    };
    command
        .current_dir(folder)
        .env_clear()
        .args(args)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::piped())
        .kill_on_drop(true);
    if let Some(root) = std::env::var_os("SystemRoot") {
        command.env("SystemRoot", root);
    }
    let done = command
        .spawn()
        .map_err(|error| (Failure::Ours(format!("could not start ffmpeg: {error}")), String::new()))?
        .wait_with_output()
        .await
        .map_err(|error| (Failure::Ours(error.to_string()), String::new()))?;
    let said = String::from_utf8_lossy(&done.stderr).into_owned();
    if done.status.success() {
        return Ok(said);
    }
    let last: String = said
        .lines()
        .rev()
        .find(|line| !line.trim().is_empty())
        .unwrap_or("it could not use that")
        .chars()
        .take(300)
        .collect();
    Err((Failure::Theirs(last), said))
}

/// Silence of a known length, as an input of its own. Made inside a filter graph (`anullsrc`, `apad`) beside a file that
/// is read for its picture too, it can stop ffmpeg 7 for ever.
fn silence(seconds: f64) -> Vec<String> {
    list(&["-f", "lavfi", "-t", &format!("{seconds:.3}"), "-i", "anullsrc=r=44100:cl=stereo"])
}

fn list(args: &[&str]) -> Vec<String> {
    args.iter().map(|s| (*s).to_owned()).collect()
}

/// Brings one clip to the common size, rate and sound, writes it as `n{i}.mov` and says how long it plays: a whole number
/// of frames, for picture and sound alike.
async fn normalise(
    binary: &Path,
    folder: &Path,
    i: usize,
    container: &str,
    clip: &Clip<'_>,
    (w, h, fit): (u32, u32, Fit),
) -> std::result::Result<f64, Failure> {
    let still = still_kind(clip.bytes).is_some();
    let name = format!("src{i}");
    // With no output, the program lists what the file holds and stops with an error: only the listing is wanted.
    let listing = match run(
        binary,
        folder,
        list(&["-nostdin", "-hide_banner", "-protocol_whitelist", "file", "-f", container, "-i", &name]),
    )
    .await
    {
        Ok(said) | Err((_, said)) => said,
    };
    let sound = listing.contains("Audio:") && !still;
    let mut whole = seconds_of(&listing);
    if whole == 0.0 && !still && clip.end.is_none() {
        // What a browser records does not say how long it is; written again without being made again, it does.
        let copy = format!("copy{i}.mkv");
        let again = [
            "-nostdin",
            "-y",
            "-hide_banner",
            "-protocol_whitelist",
            "file",
            "-f",
            container,
            "-i",
            &name,
            "-c",
            "copy",
            &copy,
        ];
        run(binary, folder, list(&again)).await.map_err(|(failure, _)| failure)?;
        let listed = run(binary, folder, list(&["-nostdin", "-hide_banner", "-protocol_whitelist", "file", "-i", &copy])).await;
        whole = seconds_of(&match listed {
            Ok(said) | Err((_, said)) => said,
        });
    }
    // How long the clip plays. A piece that goes on past the end of its file plays to there.
    let piece = if still {
        clip.seconds
    } else {
        let end = clip.end.map_or(whole, |end| if whole > 0.0 { end.min(whole) } else { end });
        if end <= clip.start {
            return Err(Failure::Theirs("a clip starts after its video ends".into()));
        }
        (end - clip.start) / clip.speed
    };
    let piece = (piece.min(600.0) * 30.0).round().max(1.0) / 30.0;
    let mut video = match clip.turn {
        90 => "transpose=1,",
        180 => "hflip,vflip,",
        270 => "transpose=2,",
        _ => "",
    }
    .to_owned();
    video.push_str(&frame(w, h, fit, 0));
    if still && clip.zoom {
        // Drawn half as big again first, or the slow move shakes from pixel to pixel.
        let (bw, bh) = (even(w * 3 / 2), even(h * 3 / 2));
        let frames = (clip.seconds * 30.0).round().max(1.0);
        video = format!("{video},scale={bw}:{bh},zoompan=z='1+0.1*on/{frames}':x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':d=1:s={w}x{h}:fps=30,setsar=1");
    }
    if let Some(look) = clip.look.filter() {
        video.push_str(&format!(",format=gbrp,{look}"));
    }
    let mut heard = format!("aresample=44100,aformat=channel_layouts=stereo,volume={}", num(clip.volume));
    if clip.speed != 1.0 && !still {
        video.push_str(&format!(",setpts=PTS/{}", num(clip.speed)));
        heard.push_str(&format!(",{}", tempo(clip.speed)));
    }
    // A picture or sound that ends a little before the other is held to the end, or the next clip would come early.
    video.push_str(&format!(",fps=30,tpad=stop_mode=clone:stop_duration={piece:.3},format=yuv420p"));
    let heard = format!("[0:a:0]{heard}[own];[own][1:a]concat=n=2:v=0:a=1[a]");
    let out = format!("n{i}.mov");
    let mut args = list(&[
        "-nostdin",
        "-threads",
        "2",
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-protocol_whitelist",
        "file",
    ]);
    let (from, long) = (
        num(clip.start),
        num(if still {
            clip.seconds
        } else {
            clip.end.map_or(600.0, |end| end - clip.start)
        }),
    );
    if still {
        args.extend(list(&["-loop", "1", "-framerate", "30"]));
    } else {
        args.extend(list(&["-ss", &from]));
    }
    args.extend(list(&["-t", &long, "-f", container, "-i", &name]));
    // The silence goes on after its own sound, or stands in for it.
    args.extend(silence(piece));
    if sound {
        args.extend(list(&["-map", "0:v:0", "-filter_complex", &heard, "-map", "[a]"]));
    } else {
        args.extend(list(&["-map", "0:v:0", "-map", "1:a:0"]));
    }
    args.extend(list(&[
        // Made again after this, so quick and close to the original rather than small.
        "-vf",
        &video,
        "-c:v",
        "libx264",
        "-preset",
        "ultrafast",
        "-crf",
        "18",
        "-c:a",
        "pcm_s16le",
        "-t",
        &format!("{piece:.6}"),
        &out,
    ]));
    run(binary, folder, args).await.map_err(|(failure, _)| failure)?;
    Ok(piece)
}

/// The graph that plays the clips one after the other, each coming in the way it asks to, into `[v]` and `[a]`.
fn joining(clips: &[Clip<'_>], long: &[f64]) -> String {
    let mut graph = String::new();
    for i in 0..clips.len() {
        graph.push_str(&format!("[{i}:v]fps=30,settb=AVTB[v{i}];[{i}:a]asetpts=PTS-STARTPTS[a{i}];"));
    }
    let (mut video, mut audio, mut so_far) = ("v0".to_owned(), "a0".to_owned(), long[0]);
    for i in 1..clips.len() {
        match clips[i].transition {
            Some((way, seconds)) => {
                let over = overlap(seconds, long[i - 1], long[i]);
                graph.push_str(&format!(
                    "[{video}][v{i}]xfade=transition={}:duration={over:.6}:offset={:.6},fps=30,settb=AVTB[x{i}];[{audio}][a{i}]acrossfade=d={over:.6}[y{i}];",
                    way.filter(),
                    so_far - over
                ));
                so_far += long[i] - over;
            }
            None => {
                graph.push_str(&format!(
                    "[{video}][v{i}]concat=n=2:v=1:a=0,fps=30,settb=AVTB[x{i}];[{audio}][a{i}]concat=n=2:v=0:a=1[y{i}];"
                ));
                so_far += long[i];
            }
        }
        (video, audio) = (format!("x{i}"), format!("y{i}"));
    }
    format!("{graph}[{video}]null[v];[{audio}]anull[a]")
}

/// How long two clips overlap: never more than half of either, in whole frames. The web editor counts the same way.
fn overlap(seconds: f64, before: f64, after: f64) -> f64 {
    (seconds.min(before / 2.0).min(after / 2.0) * 30.0).floor().max(1.0) / 30.0
}

#[allow(clippy::too_many_arguments)]
async fn inside(
    binary: &Path,
    folder: &Path,
    clips: &[Clip<'_>],
    kinds: &[&str],
    steps: &[Step],
    output: Output,
    font: Option<&str>,
    music: Option<(Music<'_>, &str)>,
    over: &Over<'_>,
) -> std::result::Result<Vec<u8>, Failure> {
    let layers = over.layers;
    let ours = |error: std::io::Error| Failure::Ours(error.to_string());
    let mut container = kinds.first().copied().unwrap_or("wav");
    let alone = clips.first().filter(|only| {
        clips.len() == 1
            && still_kind(only.bytes).is_none()
            && (only.start, only.end, only.speed, only.volume, only.turn, only.look) == (0.0, None, 1.0, 1.0, 0, Look::None)
    });
    let mut kept = steps.to_vec();
    if clips.is_empty() {
        // Silence as long as the sounds, which are then mixed over it.
        let ends = over.sounds.iter().map(|one| one.at + one.end.unwrap_or(one.start) - one.start);
        let seconds = format!("{:.3}", ends.fold(0.1, f64::max).min(1200.0));
        let quiet = [
            "-nostdin",
            "-y",
            "-loglevel",
            "error",
            "-f",
            "lavfi",
            "-i",
            "anullsrc=r=8000:cl=mono",
            "-t",
            &seconds,
            "-f",
            "wav",
            "input",
        ];
        run(binary, folder, list(&quiet)).await.map_err(|(failure, _)| failure)?;
    } else if let Some(only) = alone {
        tokio::fs::write(folder.join("input"), only.bytes).await.map_err(ours)?;
    } else {
        let size = framed(steps).unwrap_or((JOIN_SIZE.0, JOIN_SIZE.1, Fit::Black));
        // The clips are made in the frame's size already.
        if !steps
            .iter()
            .any(|step| matches!(step, Step::Crop { .. } | Step::Resize { .. } | Step::Rotate { .. }))
        {
            kept.retain(|step| !matches!(step, Step::Frame { .. }));
        }
        let mut listing = String::new();
        let mut long = Vec::new();
        for (i, clip) in clips.iter().enumerate() {
            tokio::fs::write(folder.join(format!("src{i}")), clip.bytes).await.map_err(ours)?;
            long.push(normalise(binary, folder, i, kinds[i], clip, size).await?);
            listing.push_str(&format!("file 'n{i}.mov'\n"));
        }
        let mut args = list(&["-nostdin", "-y", "-hide_banner", "-loglevel", "error", "-protocol_whitelist", "file"]);
        if clips.iter().skip(1).any(|clip| clip.transition.is_some()) {
            for i in 0..clips.len() {
                args.extend(list(&["-i", &format!("n{i}.mov")]));
            }
            args.extend(list(&["-filter_complex", &joining(clips, &long), "-map", "[v]", "-map", "[a]"]));
            args.extend(list(&[
                "-c:v",
                "libx264",
                "-preset",
                "ultrafast",
                "-crf",
                "18",
                "-pix_fmt",
                "yuv420p",
                "-c:a",
                "pcm_s16le",
            ]));
        } else {
            // The pieces were all made the same way, so they are joined without being made again.
            tokio::fs::write(folder.join("list.txt"), listing).await.map_err(ours)?;
            args.extend(list(&["-f", "concat", "-safe", "1", "-i", "list.txt", "-c", "copy"]));
        }
        args.extend(list(&["-f", "mov", "input"]));
        run(binary, folder, args).await.map_err(|(failure, _)| failure)?;
        container = "mov,mp4,m4a,3gp,3g2,mj2";
    }
    let mut plan = filters(&kept, font);
    // On top of everything but the last fades, so a fade takes the words and pictures along.
    let mut top = plan.video.len();
    while top > 0 && plan.video[top - 1].starts_with("fade=") {
        top -= 1;
    }
    let across = framed(steps).map_or(JOIN_SIZE.0, |(width, ..)| width);
    for (i, layer) in layers.iter().enumerate() {
        let kind = still_kind(layer.bytes).unwrap_or("png_pipe");
        tokio::fs::write(folder.join(format!("layer{i}")), layer.bytes).await.map_err(ours)?;
        let when = match (layer.start, layer.end) {
            (None, None) => String::new(),
            (start, Some(end)) => format!(":enable='between(t,{},{})'", num(start.unwrap_or(0.0)), num(end)),
            (Some(start), None) => format!(":enable='gte(t,{})'", num(start)),
        };
        let wide = ((f64::from(across) * layer.width).round() as u32).max(2);
        plan.video.insert(
            top + i,
            format!(
                "null[lb{i}];movie=layer{i}:f={kind},scale={wide}:-1,format=rgba[lp{i}];[lb{i}][lp{i}]overlay=W*{}:H*{}:eof_action=repeat{when}",
                num(layer.x),
                num(layer.y)
            ),
        );
    }
    if !over.captions.is_empty() {
        let fonts = folder.join("fonts");
        tokio::fs::create_dir_all(&fonts).await.map_err(ours)?;
        for (name, font) in captions::FONTS {
            tokio::fs::write(fonts.join(name), font).await.map_err(ours)?;
        }
        let size = framed(steps).map_or(JOIN_SIZE, |(width, height, _)| (width, height));
        tokio::fs::write(folder.join("captions.ass"), captions::file(over.captions, size))
            .await
            .map_err(ours)?;
        plan.video.insert(top + layers.len(), "ass=captions.ass:fontsdir=fonts:shaping=complex".into());
    }
    for (file, words) in &plan.words {
        tokio::fs::write(folder.join(file), words).await.map_err(ours)?;
    }
    let listing = match run(
        binary,
        folder,
        list(&["-nostdin", "-hide_banner", "-protocol_whitelist", "file", "-f", container, "-i", "input"]),
    )
    .await
    {
        Ok(said) | Err((_, said)) => said,
    };
    let sound = listing.contains("Audio:");
    let music_args = match &music {
        Some((music, kind)) => {
            tokio::fs::write(folder.join("music"), music.bytes).await.map_err(ours)?;
            Some((*kind, music.volume))
        }
        None => None,
    };
    // Held to what fits in the largest file, less the sound and some room.
    let seconds = lasts(&kept, seconds_of(&listing)).clamp(1.0, 600.0);
    let rate = ((MAX_BYTES as f64 * 8.0 * 0.92 / seconds / 1000.0) - 140.0).clamp(300.0, 10_000.0) as u32;
    for (i, one) in over.sounds.iter().enumerate() {
        tokio::fs::write(folder.join(format!("sound{i}")), one.bytes).await.map_err(ours)?;
    }
    // Sounds alone may be longer than a video.
    let whole = if clips.is_empty() { seconds_of(&listing) } else { seconds };
    let placed = Placed::of(over.sounds, whole);
    run(binary, folder, arguments(&mut plan, container, output, music_args, sound, rate, &placed))
        .await
        .map_err(|(failure, _)| failure)?;
    let made = tokio::fs::read(folder.join(format!("output.{}", output.extension()))).await.map_err(ours)?;
    if made.is_empty() {
        return Err(Failure::Theirs("nothing was left after those steps".into()));
    }
    if made.len() > MAX_BYTES {
        return Err(Failure::Theirs("the result is over 20 MB; trim it, resize it or speed it up".into()));
    }
    Ok(made)
}

/// A voice as an MP3, how long it is, and its text in lines with when each is said.
pub struct Voice {
    pub mp3: Vec<u8>,
    pub seconds: f64,
    pub lines: Vec<Said>,
}

/// Takes the sound a speech model made of `text` (MP3, WAV, Ogg or FLAC) and makes it a file for a video.
pub async fn voice(binary: &Path, sound: &[u8], text: &str) -> std::result::Result<Voice, Failure> {
    let kind = sound_kind(sound).ok_or_else(|| Failure::Ours("that is not a sound".into()))?;
    if sound.len() > MAX_BYTES {
        return Err(Failure::Theirs("that voice is too long".into()));
    }
    let _slot = slots().acquire().await.map_err(|error| Failure::Ours(error.to_string()))?;
    let ours = |error: std::io::Error| Failure::Ours(error.to_string());
    let folder = std::env::temp_dir().join(format!("ffmpeg-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&folder).await.map_err(ours)?;
    let made = async {
        tokio::fs::write(folder.join("input"), sound).await.map_err(ours)?;
        // Told aloud (`info`), because the pauses are read from what it prints.
        let args = [
            "-nostdin",
            "-threads",
            "2",
            "-y",
            "-hide_banner",
            "-loglevel",
            "info",
            "-protocol_whitelist",
            "file",
            "-f",
            kind,
            "-i",
            "input",
            "-af",
            "silencedetect=noise=-35dB:d=0.18",
            "-vn",
            "-c:a",
            "libmp3lame",
            "-b:a",
            "128k",
            "-t",
            "600",
            "output.mp3",
        ];
        let said = run(binary, &folder, list(&args)).await.map_err(|(failure, _)| failure)?;
        let mp3 = tokio::fs::read(folder.join("output.mp3")).await.map_err(ours)?;
        Ok::<_, Failure>((mp3, said))
    };
    let made = tokio::time::timeout(Duration::from_secs(SECONDS), made).await;
    let _ = tokio::fs::remove_dir_all(&folder).await;
    let (mp3, said) = made.unwrap_or(Err(Failure::Late))?;
    // What was written, not what the file says of itself: a voice sent as it is made has no length in it.
    let seconds = written(&said);
    if mp3.is_empty() || seconds < 0.1 {
        return Err(Failure::Ours("the voice is empty".into()));
    }
    let lines = captions::timed(&captions::lines(text), seconds, &pauses(&said, seconds));
    Ok(Voice { mp3, seconds, lines })
}

/// How much was written, from the last `time=` the program prints.
fn written(said: &str) -> f64 {
    said.rsplit("time=")
        .find_map(|rest| {
            let clock = rest.split_whitespace().next()?;
            clock
                .contains(':')
                .then(|| clock.split(':').fold(0.0, |all, part| all * 60.0 + part.parse::<f64>().unwrap_or(0.0)))
        })
        .unwrap_or(0.0)
}

/// The pauses `silencedetect` tells of. One that lasts to the end may have no end of its own.
fn pauses(said: &str, seconds: f64) -> Vec<(f64, f64)> {
    let after = |line: &str, name: &str| line.split_once(name).and_then(|(_, rest)| rest.split_whitespace().next()?.parse::<f64>().ok());
    let mut all: Vec<(f64, f64)> = Vec::new();
    for line in said.lines() {
        if let Some(start) = after(line, "silence_start: ") {
            all.push((start.max(0.0), seconds));
        } else if let (Some(end), Some(last)) = (after(line, "silence_end: "), all.last_mut()) {
            last.1 = end.min(seconds);
        }
    }
    all
}

/// A video as one picture: its frames in order with the second written on each, and what a cut is chosen by.
pub struct Sheet {
    pub jpg: Vec<u8>,
    /// How long the whole video is.
    pub seconds: f64,
    /// The time between two frames of the picture.
    pub step: f64,
    /// The seconds where the picture changes at once, and where nothing is heard.
    pub cuts: Vec<f64>,
    pub quiet: Vec<(f64, f64)>,
}

/// Frames in one picture: enough to follow a minute, few enough that each can still be read.
const LOOKS: f64 = 24.0;

/// Lays the frames of a video, or of the part from `start` to `end`, out in one picture.
pub async fn look(binary: &Path, source: &[u8], start: Option<f64>, end: Option<f64>) -> std::result::Result<Sheet, Failure> {
    let container = kind(source).ok_or_else(|| Failure::Theirs("That file is not an MP4, MOV, WebM, MKV or GIF video".into()))?;
    if source.len() > MAX_BYTES {
        return Err(Failure::Theirs("That video is too big".into()));
    }
    let _slot = slots().acquire().await.map_err(|error| Failure::Ours(error.to_string()))?;
    let ours = |error: std::io::Error| Failure::Ours(error.to_string());
    let folder = std::env::temp_dir().join(format!("ffmpeg-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&folder).await.map_err(ours)?;
    let made = async {
        tokio::fs::write(folder.join("input"), source).await.map_err(ours)?;
        tokio::fs::write(folder.join("font.ttf"), captions::FONTS[0].1).await.map_err(ours)?;
        let opened = ["-nostdin", "-hide_banner", "-protocol_whitelist", "file", "-f", container];
        let listing = match run(binary, &folder, [list(&opened), list(&["-i", "input"])].concat()).await {
            Ok(said) | Err((_, said)) => said,
        };
        let seconds = seconds_of(&listing);
        let (from, to) = (start.unwrap_or(0.0), end.unwrap_or(seconds).min(seconds));
        if !from.is_finite() || !to.is_finite() || from < 0.0 || to - from < 0.1 {
            return Err(Failure::Theirs(format!("Give a `start` before the `end`, inside its {seconds:.1} seconds")));
        }
        let step = ((to - from) / LOOKS).max(0.1);
        let count = ((to - from) / step - 0.01).ceil().max(1.0) as u32;
        // Tall frames stand side by side; wide ones go in more rows.
        let tall = size_of(&listing).is_some_and(|(width, height)| height > width);
        let (columns, wide) = if tall { (8, 192) } else { (4, 384) };
        let columns = columns.min(count);
        // The part is opened at its start, so its own time begins at nothing and the true second is added back.
        let clock = format!("t+{}", num(from + 0.0005));
        let graph = format!(
            "[0:v]scale={wide}:-2,split[a][b];\
             [a]select='isnan(prev_selected_t)+gt(floor(t/{step}+0.01),floor(prev_selected_t/{step}+0.01))',\
             drawtext=fontfile=font.ttf:text='%{{eif\\:trunc({clock})\\:d}}.%{{eif\\:trunc(mod(({clock})*10\\,10))\\:d}}s':x=6:y=6:fontsize=26:fontcolor=white:box=1:boxcolor=black@0.7:boxborderw=5,\
             tile={columns}x{}:padding=4:color=white[seen];\
             [b]select='gt(scene,0.3)',showinfo[cuts]",
            count.div_ceil(columns)
        );
        let sound = listing.contains("Audio:");
        let mut args = [list(&["-y"]), list(&opened), list(&["-ss", &num(from), "-t", &num(to - from), "-i", "input"])].concat();
        args.extend(list(&[
            "-filter_complex",
            &graph,
            "-map",
            "[seen]",
            "-frames:v",
            "1",
            "-q:v",
            "4",
            "seen.jpg",
            "-map",
            "[cuts]",
        ]));
        if sound {
            args.extend(list(&["-map", "0:a:0", "-af", "silencedetect=noise=-35dB:d=0.3"]));
        }
        args.extend(list(&["-f", "null", "-"]));
        let said = run(binary, &folder, args).await.map_err(|(failure, _)| failure)?;
        let jpg = tokio::fs::read(folder.join("seen.jpg")).await.map_err(ours)?;
        let tenth = |time: f64| ((time + from) * 10.0).round() / 10.0;
        let cuts = said
            .lines()
            .filter(|line| line.contains("showinfo"))
            .filter_map(|line| line.split_once("pts_time:")?.1.split_whitespace().next()?.parse().ok())
            .map(tenth)
            .take(60)
            .collect();
        let quiet = pauses(&said, to - from).into_iter().map(|(a, b)| (tenth(a), tenth(b))).take(60).collect();
        Ok(Sheet {
            jpg,
            seconds,
            step,
            cuts,
            quiet,
        })
    };
    let made = tokio::time::timeout(Duration::from_secs(SECONDS), made).await;
    let _ = tokio::fs::remove_dir_all(&folder).await;
    made.unwrap_or(Err(Failure::Late))
}

/// The picture's size, from the line that tells of the video, turned the way it is shown.
fn size_of(listing: &str) -> Option<(u32, u32)> {
    let line = listing.lines().find(|line| line.contains("Video:"))?;
    let (width, height) = line.split([' ', ',']).find_map(|word| {
        let (width, height) = word.split_once('x')?;
        Some((width.parse::<u32>().ok()?, height.parse::<u32>().ok()?))
    })?;
    let turned = listing.contains("rotation of 90") || listing.contains("rotation of -90");
    Some(if turned { (height, width) } else { (width, height) })
}

/// The size every short is made at (9:16), the longest one may play and the most a made file may be.
pub const SHORT_SIZE: (u32, u32) = (720, 1280);
pub const SHORT_SECONDS: u32 = 60;
pub const SHORT_MAX_BYTES: usize = 15 * 1024 * 1024;

/// A video made into a short: vertical MP4, a still, and a strip of three frames for a judge to look at.
pub struct Short {
    pub video: Vec<u8>,
    pub poster: Vec<u8>,
    pub sheet: Vec<u8>,
    /// Seconds of the original (at most `SHORT_SECONDS` are kept), as the program reported; 0 if it did not say.
    pub seconds: f64,
}

/// Seconds from the `Duration: 00:00:12.34` line the program prints when it lists a file.
fn seconds_of(listing: &str) -> f64 {
    listing
        .lines()
        .find_map(|line| line.trim().strip_prefix("Duration: "))
        .and_then(|rest| rest.split(',').next())
        .map(|clock| clock.trim().split(':').fold(0.0, |all, part| all * 60.0 + part.parse::<f64>().unwrap_or(0.0)))
        .unwrap_or(0.0)
}

/// Makes any accepted video into a TikTok-style short: 720x1280 at 30 frames, the whole picture shown over a blurred
/// copy of itself (nothing is cut off), stereo sound (silence where there is none), at most a minute, set up to
/// start playing before it has all arrived. Same scratch folder, empty environment and limits as `edit`.
pub async fn vertical(binary: &Path, source: &[u8]) -> std::result::Result<Short, Failure> {
    if source.is_empty() || source.len() > MAX_BYTES {
        return Err(Failure::Theirs("That video is too big".into()));
    }
    let container = kind(source).ok_or_else(|| Failure::Theirs("That file is not an MP4, MOV, WebM, MKV or GIF video".into()))?;
    let _slot = slots().acquire().await.map_err(|error| Failure::Ours(error.to_string()))?;
    let folder = std::env::temp_dir().join(format!("ffmpeg-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&folder).await.map_err(|error| Failure::Ours(error.to_string()))?;
    let result = tokio::time::timeout(Duration::from_secs(SECONDS), short_inside(binary, &folder, source, container)).await;
    let _ = tokio::fs::remove_dir_all(&folder).await;
    result.unwrap_or(Err(Failure::Late))
}

async fn short_inside(binary: &Path, folder: &Path, source: &[u8], container: &str) -> std::result::Result<Short, Failure> {
    let ours = |error: std::io::Error| Failure::Ours(error.to_string());
    tokio::fs::write(folder.join("input"), source).await.map_err(ours)?;
    let listing = match run(
        binary,
        folder,
        list(&["-nostdin", "-hide_banner", "-protocol_whitelist", "file", "-f", container, "-i", "input"]),
    )
    .await
    {
        Ok(said) | Err((_, said)) => said,
    };
    if !listing.contains("Video:") {
        return Err(Failure::Theirs("There is no picture in that file".into()));
    }
    let sound = listing.contains("Audio:");
    let (w, h) = SHORT_SIZE;
    let graph = format!(
        "[0:v:0]split[a][b];[a]scale={w}:{h}:force_original_aspect_ratio=increase,crop={w}:{h},boxblur=24:2[back];\
         [b]scale={w}:{h}:force_original_aspect_ratio=decrease[front];[back][front]overlay=(W-w)/2:(H-h)/2,setsar=1,fps=30,format=yuv420p[v]"
    );
    let length = SHORT_SECONDS.to_string();
    let mut args = list(&[
        "-nostdin",
        "-threads",
        "2",
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-protocol_whitelist",
        "file",
        "-f",
        container,
        "-i",
        "input",
    ]);
    if sound {
        args.extend(list(&[
            "-filter_complex",
            &graph,
            "-map",
            "[v]",
            "-map",
            "0:a:0",
            "-af",
            "aresample=44100,aformat=channel_layouts=stereo",
        ]));
    } else {
        args.extend(list(&[
            "-f",
            "lavfi",
            "-i",
            "anullsrc=r=44100:cl=stereo",
            "-filter_complex",
            &graph,
            "-map",
            "[v]",
            "-map",
            "1:a:0",
            "-shortest",
        ]));
    }
    args.extend(list(&[
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "27",
        "-maxrate",
        "1800k",
        "-bufsize",
        "3600k",
        // A keyframe every second at 30 frames: playback and seeking begin within a second of the first bytes.
        "-g",
        "30",
        "-keyint_min",
        "30",
        "-sc_threshold",
        "0",
        "-c:a",
        "aac",
        "-b:a",
        "96k",
        "-t",
        &length,
        "-movflags",
        "+faststart",
        "-f",
        "mp4",
        "short.mp4",
    ]));
    run(binary, folder, args).await.map_err(|(failure, _)| failure)?;
    let (poster, sheet) = stills(binary, folder).await?;
    let video = tokio::fs::read(folder.join("short.mp4")).await.map_err(ours)?;
    if video.is_empty() {
        return Err(Failure::Theirs("nothing was left of that video".into()));
    }
    if video.len() > SHORT_MAX_BYTES {
        return Err(Failure::Theirs("that video is too heavy once made vertical; send a shorter one".into()));
    }
    Ok(Short {
        video,
        poster,
        sheet,
        seconds: seconds_of(&listing),
    })
}

/// A still from a second in (or the first frame of a shorter video) and a strip of three frames, from `short.mp4`.
async fn stills(binary: &Path, folder: &Path) -> std::result::Result<(Vec<u8>, Vec<u8>), Failure> {
    let ours = |error: std::io::Error| Failure::Ours(error.to_string());
    let still = |at: &str, name: &str, filter: &str| {
        list(&[
            "-nostdin",
            "-y",
            "-hide_banner",
            "-loglevel",
            "error",
            "-protocol_whitelist",
            "file",
            "-f",
            "mp4",
            "-ss",
            at,
            "-i",
            "short.mp4",
            "-vf",
            filter,
            "-frames:v",
            "1",
            "-q:v",
            "4",
            name,
        ])
    };
    if run(binary, folder, still("1", "poster.jpg", "scale=360:-2")).await.is_err() || !folder.join("poster.jpg").is_file() {
        run(binary, folder, still("0", "poster.jpg", "scale=360:-2"))
            .await
            .map_err(|(failure, _)| failure)?;
    }
    run(binary, folder, still("0", "sheet.jpg", "fps=1/2,scale=240:-2,tile=3x1"))
        .await
        .map_err(|(failure, _)| failure)?;
    Ok((
        tokio::fs::read(folder.join("poster.jpg")).await.map_err(ours)?,
        tokio::fs::read(folder.join("sheet.jpg")).await.map_err(ours)?,
    ))
}

/// The still and the strip of frames of a video already made by `vertical`, for judging it again.
pub async fn frames(binary: &Path, short: &[u8]) -> std::result::Result<(Vec<u8>, Vec<u8>), Failure> {
    if kind(short) != Some("mov,mp4,m4a,3gp,3g2,mj2") {
        return Err(Failure::Theirs("not an MP4".into()));
    }
    let _slot = slots().acquire().await.map_err(|error| Failure::Ours(error.to_string()))?;
    let folder = std::env::temp_dir().join(format!("ffmpeg-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&folder).await.map_err(|error| Failure::Ours(error.to_string()))?;
    let made = async {
        tokio::fs::write(folder.join("short.mp4"), short)
            .await
            .map_err(|error| Failure::Ours(error.to_string()))?;
        stills(binary, &folder).await
    };
    let result = tokio::time::timeout(Duration::from_secs(SECONDS), made).await;
    let _ = tokio::fs::remove_dir_all(&folder).await;
    result.unwrap_or(Err(Failure::Late))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn overlaps_take_half_a_clip_at_most() {
        assert_eq!(overlap(0.5, 4.0, 4.0), 0.5);
        assert_eq!(overlap(3.0, 4.0, 1.0), 0.5);
        assert_eq!(overlap(0.5, 0.05, 4.0), 1.0 / 30.0);
    }

    #[test]
    fn reads_the_duration_line() {
        assert_eq!(seconds_of("  Duration: 00:01:02.50, start: 0.0, bitrate: 1 kb/s"), 62.5);
        assert_eq!(seconds_of("nothing here"), 0.0);
    }

    /// Ten seconds, red then blue with a cut at 6 and silence after 7: seen whole, and a part of it up close.
    #[tokio::test]
    async fn a_video_is_seen_as_one_picture() {
        assert_eq!(
            size_of("Stream #0:0: Video: h264, yuv420p(tv), 1080x1920 [SAR 1:1], 30 fps"),
            Some((1080, 1920))
        );
        assert_eq!(
            size_of("Stream: Video: h264, 640x360\n displaymatrix: rotation of -90.00 degrees"),
            Some((360, 640))
        );
        let Some(binary) = std::env::var_os("FFMPEG_BIN") else { return };
        let binary = Path::new(&binary);
        let folder = std::env::temp_dir().join(format!("ff-look-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&folder).unwrap();
        let made = std::process::Command::new(binary)
            .current_dir(&folder)
            .args([
                "-y",
                "-loglevel",
                "error",
                "-f",
                "lavfi",
                "-i",
                "color=red:s=180x320:d=6:r=30",
                "-f",
                "lavfi",
                "-i",
                "color=blue:s=180x320:d=4:r=30",
            ])
            .args([
                "-f",
                "lavfi",
                "-i",
                "sine=duration=7",
                "-filter_complex",
                "[0][1]concat=n=2:v=1[v];[2]apad=whole_dur=10[a]",
                "-map",
                "[v]",
                "-map",
                "[a]",
            ])
            .args(["-pix_fmt", "yuv420p", "in.mp4"])
            .status()
            .unwrap();
        assert!(made.success());
        let source = std::fs::read(folder.join("in.mp4")).unwrap();
        let whole = look(binary, &source, None, None).await.unwrap();
        assert!(whole.jpg.starts_with(&[0xFF, 0xD8]) && (9.9..10.2).contains(&whole.seconds));
        assert_eq!(whole.cuts, [6.0]);
        assert_eq!(whole.quiet.len(), 1);
        assert!((6.9..7.2).contains(&whole.quiet[0].0), "{:?}", whole.quiet);
        // Its times are the whole video's, not the part's.
        let part = look(binary, &source, Some(5.0), Some(7.0)).await.unwrap();
        assert_eq!((part.cuts, part.step), (vec![6.0], 0.1));
        assert!(look(binary, &source, Some(8.0), Some(3.0)).await.is_err());
        assert!(look(binary, b"#EXTM3U", None, None).await.is_err());
        if let Some(keep) = std::env::var_os("KEEP_LOOK") {
            std::fs::write(keep, whole.jpg).unwrap();
        }
        let _ = std::fs::remove_dir_all(&folder);
    }

    #[test]
    fn bad_steps_are_refused() {
        assert!(check(&[Step::Trim { start: 5.0, end: Some(2.0) }]).is_err());
        assert!(check(&[Step::Speed { factor: 10.0 }]).is_err());
        assert!(check(&[Step::Rotate { degrees: 45 }]).is_err());
        assert!(
            check(&[Step::Crop {
                x: 0.8,
                y: 0.0,
                width: 0.5,
                height: 1.0
            }])
            .is_err()
        );
        assert!(check(&[Step::Volume { factor: f64::NAN }]).is_err());
        assert!(check(&vec![Step::Mute; MAX_STEPS + 1]).is_err());
        assert!(check(&[Step::Trim { start: 1.0, end: Some(3.0) }, Step::Resize { width: 640 }]).is_ok());
    }

    #[test]
    fn unknown_fields_and_ops_do_not_parse() {
        assert!(serde_json::from_str::<Step>(r#"{"op":"trim","start":1,"filter":"movie=/etc/passwd"}"#).is_err());
        assert!(serde_json::from_str::<Step>(r#"{"op":"drawtext","text":"x"}"#).is_err());
        assert!(serde_json::from_str::<Step>(r#"{"op":"trim","start":1,"end":2}"#).is_ok());
    }

    #[test]
    fn words_stay_out_of_the_filter() {
        let text = Step::Text {
            content: "50%{pwn}':x".into(),
            x: 0.5,
            y: 0.9,
            size: 0.06,
            color: "#ffcc00".into(),
            start: Some(1.0),
            end: None,
        };
        assert!(check(std::slice::from_ref(&text)).is_ok());
        let plan = filters(&[text], Some("C:\\Windows\\Fonts\\arial.ttf"));
        assert!(!plan.video[0].contains("pwn"));
        assert!(plan.video[0].contains("expansion=none") && plan.video[0].contains("C\\:/Windows/Fonts/arial.ttf"));
        assert_eq!(plan.words[0].1, "50%{pwn}':x");
        assert!(
            check(&[Step::Text {
                content: "a".into(),
                x: 0.0,
                y: 0.0,
                size: 0.5,
                color: "#fff".into(),
                start: None,
                end: None
            }])
            .is_err()
        );
        assert!(music_kind(b"#EXTM3U").is_none() && music_kind(b"ID3\x04").is_some());
    }

    #[test]
    fn only_videos_go_in() {
        assert!(kind(b"\0\0\0\x18ftypmp42\0\0\0\0mp42").is_some());
        assert!(kind(b"#EXTM3U\n#EXT-X-MEDIA:URI=\"file:///etc/passwd\"").is_none());
        assert!(kind(b"ffconcat version 1.0\nfile '/etc/passwd'").is_none());
    }

    #[test]
    fn filters_follow_the_steps() {
        let plan = filters(&[Step::Trim { start: 1.0, end: Some(4.5) }, Step::Speed { factor: 4.0 }, Step::Mute], None);
        assert_eq!(plan.video[0], "trim=start=1:end=4.5,setpts=PTS-STARTPTS");
        assert_eq!(plan.audio[1], "atempo=2,atempo=2");
        assert!(plan.mute);
        assert_eq!(tempo(0.25), "atempo=0.5,atempo=0.5");
    }

    /// Makes a short test video with the real program when `FFMPEG_BIN` is set, edits it and reads the result.
    #[tokio::test]
    async fn makes_a_real_vertical_short() {
        let Some(binary) = std::env::var_os("FFMPEG_BIN") else { return };
        let folder = std::env::temp_dir().join(format!("ff-short-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&folder).unwrap();
        let made = std::process::Command::new(&binary)
            .current_dir(&folder)
            .args([
                "-y",
                "-loglevel",
                "error",
                "-f",
                "lavfi",
                "-i",
                "testsrc=duration=4:size=640x360:rate=15",
                "-pix_fmt",
                "yuv420p",
                "wide.mp4",
            ])
            .status()
            .unwrap();
        assert!(made.success());
        let source = std::fs::read(folder.join("wide.mp4")).unwrap();
        let short = vertical(std::path::Path::new(&binary), &source).await.unwrap();
        assert_eq!(kind(&short.video), Some("mov,mp4,m4a,3gp,3g2,mj2"));
        assert!(short.poster.starts_with(&[0xFF, 0xD8]));
        assert!(short.sheet.starts_with(&[0xFF, 0xD8]));
        assert!((short.seconds - 4.0).abs() < 1.0, "{}", short.seconds);
        std::fs::write(folder.join("out.mp4"), &short.video).unwrap();
        let probe = std::process::Command::new(&binary)
            .current_dir(&folder)
            .args(["-i", "out.mp4"])
            .output()
            .unwrap();
        let text = String::from_utf8_lossy(&probe.stderr);
        assert!(text.contains("720x1280"), "{text}");
        assert!(text.contains("Audio:"), "{text}");
        let again = frames(std::path::Path::new(&binary), &short.video).await.unwrap();
        assert!(again.0.starts_with(&[0xFF, 0xD8]));
        let _ = std::fs::remove_dir_all(&folder);
    }

    #[test]
    fn pauses_and_length_are_read_from_what_it_prints() {
        let said = "[silencedetect @ 0] silence_start: -0.01\n[silencedetect @ 0] silence_end: 0.4 | silence_duration: 0.4\nsize= 1kB time=00:00:02.00 bitrate=1\n[silencedetect @ 0] silence_start: 4.5\nsize= 9kB time=00:01:05.25 bitrate=1\n";
        assert_eq!(written(said), 65.25);
        assert_eq!(pauses(said, 65.25), vec![(0.0, 0.4), (4.5, 65.25)]);
        assert_eq!(written("size= 0kB time=N/A bitrate=1"), 0.0);
    }

    /// A voice (two notes with a pause between), its lines on a real video, and a song that goes quiet under it.
    #[tokio::test]
    async fn a_voice_is_heard_over_the_music_and_read_on_the_picture() {
        let Some(binary) = std::env::var_os("FFMPEG_BIN") else { return };
        let binary = Path::new(&binary);
        let folder = std::env::temp_dir().join(format!("ff-voice-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&folder).unwrap();
        let call = |args: &[&str]| {
            let done = std::process::Command::new(binary).current_dir(&folder).args(args).output().unwrap();
            String::from_utf8_lossy(&done.stderr).into_owned()
        };
        call(&[
            "-y",
            "-f",
            "lavfi",
            "-i",
            "sine=frequency=300:duration=3",
            "-af",
            "volume='if(between(t,1.2,1.8),0,1)':eval=frame",
            "voice.wav",
        ]);
        call(&["-y", "-f", "lavfi", "-i", "sine=frequency=2000:duration=8", "song.mp3"]);
        call(&["-y", "-f", "lavfi", "-i", "color=c=blue:size=320x180", "-frames:v", "1", "blue.png"]);
        let read = |name: &str| std::fs::read(folder.join(name)).unwrap();
        let made = voice(binary, &read("voice.wav"), "Bees dance. မြန်မာ စာ ภาษาไทย").await.unwrap();
        assert!((2.9..3.2).contains(&made.seconds), "{}", made.seconds);
        assert_eq!(music_kind(&made.mp3), Some("mp3"));
        assert_eq!(made.lines[0].text, "Bees dance.");
        assert!((1.6..2.0).contains(&made.lines[1].start), "{:?}", made.lines);
        assert!(voice(binary, b"#EXTM3U", "hi").await.is_err());

        let (song, blue) = (read("song.mp3"), read("blue.png"));
        let plain = |bytes, at, end, voice| Sound {
            bytes,
            at,
            start: 0.0,
            end: Some(end),
            volume: 1.0,
            fade_in: 0.0,
            fade_out: 0.0,
            voice,
        };
        let sounds = [plain(&song, 0.0, 6.0, false), plain(&made.mp3, 2.0, made.seconds, true)];
        let captions: Vec<Caption> = made
            .lines
            .iter()
            .map(|line| Caption {
                text: line.text.clone(),
                start: line.start + 2.0,
                end: line.end + 2.0,
                x: 0.5,
                y: 0.5,
                size: 0.08,
                colour: "#ffffff".into(),
                boxed: false,
            })
            .collect();
        let clip = [Clip {
            seconds: 6.0,
            ..Clip::whole(&blue)
        }];
        let steps = [Step::Frame {
            width: 540,
            height: 960,
            fit: Fit::Crop,
        }];
        let over = Over {
            sounds: &sounds,
            captions: &captions,
            ..Over::default()
        };
        let video = edit_joined(binary, &clip, &steps, Output::Mp4, None, &over).await.unwrap();
        std::fs::write(folder.join("out.mp4"), &video).unwrap();
        // The song alone (its high note), before the voice and in the voice's own pause.
        let loud = |from: &str| {
            let said = call(&[
                "-ss",
                from,
                "-t",
                "0.3",
                "-i",
                "out.mp4",
                "-af",
                "highpass=f=1500,highpass=f=1500,volumedetect",
                "-vn",
                "-f",
                "null",
                "-",
            ]);
            said.split_once("mean_volume: ")
                .unwrap()
                .1
                .split_whitespace()
                .next()
                .unwrap()
                .parse::<f64>()
                .unwrap()
        };
        let quieter = loud("0.5") - loud("3.35");
        assert!((8.0..13.0).contains(&quieter), "{quieter} dB");
        // The picture is flat blue until a line is on it; every script draws something.
        let bytes = |at: &str| {
            call(&["-y", "-ss", at, "-i", "out.mp4", "-frames:v", "1", "-f", "image2", "-c:v", "png", "seen.png"]);
            read("seen.png").len()
        };
        let bare = bytes("1");
        for line in &captions {
            let seen = bytes(&num((line.start + line.end) / 2.0));
            assert!(seen > bare + 1000, "{}: {seen} against {bare}", line.text);
        }
        let without = edit_joined(binary, &clip, &[], Output::Mp4, None, &over).await;
        assert!(without.is_err(), "no size to place the captions by");
        let _ = std::fs::remove_dir_all(&folder);
    }

    #[tokio::test]
    async fn edits_a_real_video() {
        let Some(binary) = std::env::var_os("FFMPEG_BIN") else { return };
        let folder = std::env::temp_dir().join(format!("ff-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&folder).unwrap();
        let made = std::process::Command::new(&binary)
            .current_dir(&folder)
            .args([
                "-y",
                "-loglevel",
                "error",
                "-f",
                "lavfi",
                "-i",
                "testsrc=duration=3:size=320x240:rate=15",
                "-f",
                "lavfi",
                "-i",
                "sine=duration=3",
                "-shortest",
                "-pix_fmt",
                "yuv420p",
                "in.mp4",
            ])
            .status()
            .unwrap();
        assert!(made.success());
        let source = std::fs::read(folder.join("in.mp4")).unwrap();
        let steps = [
            Step::Trim { start: 0.5, end: Some(2.5) },
            Step::Resize { width: 160 },
            Step::Fade {
                direction: Direction::Out,
                start: 1.0,
                duration: 1.0,
            },
        ];
        for output in [Output::Mp4, Output::Gif, Output::Mp3, Output::Jpg] {
            let out = edit(Path::new(&binary), &source, &steps, output)
                .await
                .unwrap_or_else(|f| panic!("{output:?}: {f:?}"));
            assert!(!out.is_empty());
        }
        // A video with no sound edits too.
        let silent = edit(Path::new(&binary), &source, &[Step::Mute], Output::Mp4).await.unwrap();
        assert_eq!(&silent[4..8], b"ftyp");
        // Two clips, one with sound and one without, joined and then trimmed.
        let quiet = std::process::Command::new(&binary)
            .current_dir(&folder)
            .args([
                "-y",
                "-loglevel",
                "error",
                "-f",
                "lavfi",
                "-i",
                "testsrc2=duration=2:size=200x200:rate=10",
                "-pix_fmt",
                "yuv420p",
                "q.mp4",
            ])
            .status()
            .unwrap();
        assert!(quiet.success());
        let quiet = std::fs::read(folder.join("q.mp4")).unwrap();
        let joined = edit_joined(
            Path::new(&binary),
            &[Clip::whole(&source), Clip::whole(&quiet)],
            &[Step::Trim { start: 1.0, end: None }],
            Output::Mp4,
            None,
            &Over::default(),
        )
        .await
        .unwrap();
        assert_eq!(&joined[4..8], b"ftyp");
        assert!(
            edit_joined(
                Path::new(&binary),
                &[Clip::whole(&source), Clip::whole(b"#EXTM3U\n")],
                &[],
                Output::Mp4,
                None,
                &Over::default()
            )
            .await
            .is_err()
        );
        // Words on the picture when a font is named, and music under a video with and without its own sound.
        if std::env::var_os("FFMPEG_FONT").is_some_and(|f| std::path::Path::new(&f).is_file()) {
            let words = Step::Text {
                content: "Hello: 100% {x}".into(),
                x: 0.5,
                y: 0.9,
                size: 0.08,
                color: "#ffffff".into(),
                start: Some(0.5),
                end: Some(2.0),
            };
            let out = edit(Path::new(&binary), &source, &[words], Output::Mp4).await.unwrap();
            assert_eq!(&out[4..8], b"ftyp");
        }
        let tune = std::process::Command::new(&binary)
            .current_dir(&folder)
            .args(["-y", "-loglevel", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=1", "tune.mp3"])
            .status()
            .unwrap();
        assert!(tune.success());
        let tune = std::fs::read(folder.join("tune.mp3")).unwrap();
        // A song by itself: cut into sound, never into a picture.
        let cut = [Step::Trim { start: 0.2, end: Some(0.8) }];
        assert!(!edit(Path::new(&binary), &tune, &cut, Output::Mp3).await.unwrap().is_empty());
        assert!(edit(Path::new(&binary), &tune, &cut, Output::Mp4).await.is_err());
        for video in [&source, &quiet] {
            let music = Music { bytes: &tune, volume: 0.5 };
            let out = edit_joined(Path::new(&binary), &[Clip::whole(video)], &[], Output::Mp4, Some(music), &Over::default())
                .await
                .unwrap();
            assert_eq!(&out[4..8], b"ftyp");
        }
        let music = Music { bytes: &tune, volume: 0.5 };
        assert!(
            edit_joined(Path::new(&binary), &[Clip::whole(&source)], &[], Output::Gif, Some(music), &Over::default())
                .await
                .is_err()
        );
        // A short from a video, a picture and words laid on top; its real size is read back from the file.
        let still = edit(Path::new(&binary), &source, &[], Output::Jpg).await.unwrap();
        let sizes = |bytes: &[u8]| {
            std::fs::write(folder.join("check.mp4"), bytes).unwrap();
            let said = std::process::Command::new(&binary)
                .current_dir(&folder)
                .args(["-hide_banner", "-i", "check.mp4"])
                .output()
                .unwrap();
            String::from_utf8_lossy(&said.stderr).into_owned()
        };
        for (width, height, fit) in [(1080, 1920, Fit::Blur), (1920, 1080, Fit::Black), (1080, 1080, Fit::Crop)] {
            let clips = [
                Clip {
                    start: 0.5,
                    end: Some(1.5),
                    ..Clip::whole(&source)
                },
                Clip {
                    seconds: 1.0,
                    zoom: true,
                    ..Clip::whole(&still)
                },
            ];
            let layers = [Layer {
                bytes: &still,
                x: 0.1,
                y: 0.1,
                width: 0.3,
                start: Some(0.2),
                end: Some(1.0),
            }];
            let steps = [
                Step::Frame { width, height, fit },
                Step::Fade {
                    direction: Direction::Out,
                    start: 1.5,
                    duration: 0.5,
                },
            ];
            let made = edit_joined(
                Path::new(&binary),
                &clips,
                &steps,
                Output::Mp4,
                None,
                &Over {
                    layers: &layers,
                    ..Over::default()
                },
            )
            .await
            .unwrap();
            let said = sizes(&made);
            assert!(said.contains(&format!("{width}x{height}")), "{said}");
            assert!((1.9..2.2).contains(&seconds_of(&said)), "{said}");
            let one = edit_joined(
                Path::new(&binary),
                &[Clip::whole(&source)],
                &steps,
                Output::Mp4,
                None,
                &Over {
                    layers: &layers,
                    ..Over::default()
                },
            )
            .await
            .unwrap();
            assert!(sizes(&one).contains(&format!("{width}x{height}")));
        }
        // Without a size there is nothing to place a picture by.
        let lost = Layer {
            bytes: &still,
            x: 0.0,
            y: 0.0,
            width: 0.5,
            start: None,
            end: None,
        };
        assert!(
            edit_joined(
                Path::new(&binary),
                &[Clip::whole(&source)],
                &[],
                Output::Mp4,
                None,
                &Over {
                    layers: &[lost],
                    ..Over::default()
                }
            )
            .await
            .is_err()
        );
        // Three scenes with every transition between them: each its own speed, turn, loudness and look. The first is
        // 1.5 s, the second 2 and the third 1, and each transition of 0.5 s takes that much off.
        let small = [Step::Frame {
            width: 320,
            height: 180,
            fit: Fit::Black,
        }];
        let late = Sound {
            bytes: &tune,
            at: 2.0,
            start: 0.1,
            end: Some(0.9),
            volume: 0.8,
            fade_in: 0.2,
            fade_out: 0.2,
            voice: false,
        };
        let ways = [
            Transition::Dissolve,
            Transition::Black,
            Transition::White,
            Transition::Slide,
            Transition::Rise,
            Transition::Wipe,
            Transition::Circle,
        ];
        let looks = [Look::None, Look::Mono, Look::Warm, Look::Cool, Look::Vivid, Look::Vintage, Look::None];
        for (way, look) in ways.into_iter().zip(looks) {
            let scenes = [
                Clip {
                    speed: 2.0,
                    turn: 90,
                    volume: 0.5,
                    look,
                    ..Clip::whole(&source)
                },
                Clip {
                    start: 1.0,
                    end: Some(2.0),
                    speed: 0.5,
                    transition: Some((way, 0.5)),
                    ..Clip::whole(&source)
                },
                Clip {
                    seconds: 1.0,
                    transition: Some((way, 3.0)),
                    look,
                    ..Clip::whole(&still)
                },
            ];
            let over = Over {
                sounds: std::slice::from_ref(&late),
                ..Over::default()
            };
            for output in [Output::Mp4, Output::Mp3] {
                let made = edit_joined(Path::new(&binary), &scenes, &small, output, None, &over).await.unwrap();
                let said = sizes(&made);
                assert!(
                    (3.4..3.65).contains(&seconds_of(&said)) && said.contains("Audio:"),
                    "{way:?} {output:?}: {said}"
                );
            }
        }
        // Longer and bigger, with everything at once: a short clip does not fill the queues that a real one does.
        let scenes = [
            Clip {
                speed: 0.5,
                ..Clip::whole(&source)
            },
            Clip {
                speed: 0.25,
                transition: Some((Transition::Circle, 0.5)),
                ..Clip::whole(&source)
            },
        ];
        let big = [Step::Frame {
            width: 720,
            height: 1280,
            fit: Fit::Blur,
        }];
        let layers = [Layer {
            bytes: &still,
            x: 0.1,
            y: 0.1,
            width: 0.3,
            start: None,
            end: None,
        }];
        let over = Over {
            layers: &layers,
            sounds: std::slice::from_ref(&late),
            ..Over::default()
        };
        let made = edit_joined(Path::new(&binary), &scenes, &big, Output::Mp4, None, &over).await.unwrap();
        assert!((17.3..17.7).contains(&seconds_of(&sizes(&made))));
        // Sounds with no video at all.
        let over = Over {
            sounds: std::slice::from_ref(&late),
            ..Over::default()
        };
        let heard = edit_joined(Path::new(&binary), &[], &[], Output::Mp3, None, &over).await.unwrap();
        assert!((2.7..3.0).contains(&seconds_of(&sizes(&heard))));
        assert!(edit_joined(Path::new(&binary), &[], &[], Output::Mp4, None, &over).await.is_err());
        let list = Sound { bytes: b"#EXTM3U", ..late };
        let over = Over {
            sounds: &[list],
            ..Over::default()
        };
        assert!(
            edit_joined(Path::new(&binary), &[Clip::whole(&source)], &[], Output::Mp4, None, &over)
                .await
                .is_err()
        );
        let _ = std::fs::remove_dir_all(&folder);
    }
}
