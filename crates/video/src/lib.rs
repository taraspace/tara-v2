//! Video editing with `ffmpeg` (`FFMPEG_BIN`): fixed, range-checked steps on one video file, in a scratch folder of
//! its own with no environment and no network, for the seconds a call takes. No filter text, path or link ever comes
//! from a caller: every step is a name and numbers, and the filter graph is built here. No model is called, so it
//! costs nothing, and the same steps on the same video give the same edit. Videos are never logged or kept here;
//! the caller reads the file from the person's own Space and saves the result back.
#![forbid(unsafe_code)]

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
pub const MAX_CLIPS: usize = 5;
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

/// What comes out.
#[derive(Deserialize, Clone, Copy, Debug, PartialEq, Default)]
#[serde(rename_all = "lowercase")]
pub enum Output {
    /// H.264 and AAC in an MP4, the one that plays everywhere.
    #[default]
    Mp4,
    /// A looping picture, at most 480 pixels wide and 15 frames a second.
    Gif,
    /// Only the sound, as MP3.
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

/// The whole argument list for one run (input `input`, result `output.<ext>`). With `music` (demuxer name and
/// loudness) a sound file `music` is played under an MP4, looped to the video's length; `sound` says the video has
/// its own sound.
pub fn arguments(plan: &mut Plan, container: &str, output: Output, music: Option<(&str, f64)>, sound: bool) -> Vec<String> {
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
    let (video, audio, mute) = (&mut plan.video, &plan.audio, plan.mute);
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
                "26",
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
            if !audio.is_empty() {
                put(&["-af", &audio.join(",")]);
            }
            put(&["-vn", "-c:a", "libmp3lame", "-b:a", "128k", "-t", "600", "output.mp3"]);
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
    edit_joined(binary, &[source], steps, output, None).await
}

/// Like `edit`, but with several clips played one after the other first (the first clip's sound and picture, then the
/// next, up to `MAX_CLIPS`). Every clip is brought to 1280x720 at 30 frames with stereo sound (silence where a clip has
/// none) so they fit together; then the steps run on the whole.
pub async fn edit_joined(binary: &Path, sources: &[&[u8]], steps: &[Step], output: Output, music: Option<Music<'_>>) -> std::result::Result<Vec<u8>, Failure> {
    check(steps).map_err(|error| Failure::Theirs(error.1))?;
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
    if sources.is_empty() || sources.len() > MAX_CLIPS {
        return Err(Failure::Theirs(format!("Send 1 to {MAX_CLIPS} videos")));
    }
    let mut kinds = Vec::new();
    for source in sources {
        if source.is_empty() || source.len() > MAX_BYTES {
            return Err(Failure::Theirs("That video is too big".into()));
        }
        kinds.push(kind(source).ok_or_else(|| Failure::Theirs("That file is not an MP4, MOV, WebM, MKV or GIF video".into()))?);
    }
    let _slot = slots().acquire().await.map_err(|error| Failure::Ours(error.to_string()))?;
    let folder = std::env::temp_dir().join(format!("ffmpeg-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&folder).await.map_err(|error| Failure::Ours(error.to_string()))?;
    let result = tokio::time::timeout(
        Duration::from_secs(SECONDS),
        inside(binary, &folder, sources, &kinds, steps, output, font.as_deref(), music),
    )
    .await;
    let _ = tokio::fs::remove_dir_all(&folder).await;
    result.unwrap_or(Err(Failure::Late))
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

fn list(args: &[&str]) -> Vec<String> {
    args.iter().map(|s| (*s).to_owned()).collect()
}

/// Brings one clip to the common size, rate and sound and writes it as `n{i}.mp4`.
async fn normalise(binary: &Path, folder: &Path, i: usize, container: &str) -> std::result::Result<(), Failure> {
    let (w, h) = JOIN_SIZE;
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
    let sound = listing.contains("Audio:");
    let video = format!("scale={w}:{h}:force_original_aspect_ratio=decrease,pad={w}:{h}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30,format=yuv420p");
    let out = format!("n{i}.mp4");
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
        &name,
    ]);
    if sound {
        args.extend(list(&[
            "-map",
            "0:v:0",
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
            "-map",
            "0:v:0",
            "-map",
            "1:a:0",
            "-shortest",
        ]));
    }
    args.extend(list(&[
        "-vf", &video, "-c:v", "libx264", "-preset", "veryfast", "-crf", "26", "-c:a", "aac", "-b:a", "128k", "-t", "600", &out,
    ]));
    run(binary, folder, args).await.map(|_| ()).map_err(|(failure, _)| failure)
}

#[allow(clippy::too_many_arguments)]
async fn inside(
    binary: &Path,
    folder: &Path,
    sources: &[&[u8]],
    kinds: &[&str],
    steps: &[Step],
    output: Output,
    font: Option<&str>,
    music: Option<(Music<'_>, &str)>,
) -> std::result::Result<Vec<u8>, Failure> {
    let ours = |error: std::io::Error| Failure::Ours(error.to_string());
    let mut container = kinds[0];
    if sources.len() == 1 {
        tokio::fs::write(folder.join("input"), sources[0]).await.map_err(ours)?;
    } else {
        let mut listing = String::new();
        for (i, source) in sources.iter().enumerate() {
            tokio::fs::write(folder.join(format!("src{i}")), source).await.map_err(ours)?;
            normalise(binary, folder, i, kinds[i]).await?;
            listing.push_str(&format!("file 'n{i}.mp4'\n"));
        }
        tokio::fs::write(folder.join("list.txt"), listing).await.map_err(ours)?;
        // The pieces were all made the same way, so they are joined without being made again.
        run(
            binary,
            folder,
            list(&[
                "-nostdin",
                "-y",
                "-hide_banner",
                "-loglevel",
                "error",
                "-protocol_whitelist",
                "file",
                "-f",
                "concat",
                "-safe",
                "1",
                "-i",
                "list.txt",
                "-c",
                "copy",
                "-f",
                "mp4",
                "input",
            ]),
        )
        .await
        .map_err(|(failure, _)| failure)?;
        container = "mov,mp4,m4a,3gp,3g2,mj2";
    }
    let mut plan = filters(steps, font);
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
    run(binary, folder, arguments(&mut plan, container, output, music_args, sound))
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
    fn reads_the_duration_line() {
        assert_eq!(seconds_of("  Duration: 00:01:02.50, start: 0.0, bitrate: 1 kb/s"), 62.5);
        assert_eq!(seconds_of("nothing here"), 0.0);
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
            &[&source, &quiet],
            &[Step::Trim { start: 1.0, end: None }],
            Output::Mp4,
            None,
        )
        .await
        .unwrap();
        assert_eq!(&joined[4..8], b"ftyp");
        assert!(edit_joined(Path::new(&binary), &[&source, b"#EXTM3U\n"], &[], Output::Mp4, None).await.is_err());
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
        for video in [&source, &quiet] {
            let music = Music { bytes: &tune, volume: 0.5 };
            let out = edit_joined(Path::new(&binary), &[video], &[], Output::Mp4, Some(music)).await.unwrap();
            assert_eq!(&out[4..8], b"ftyp");
        }
        let music = Music { bytes: &tune, volume: 0.5 };
        assert!(edit_joined(Path::new(&binary), &[&source], &[], Output::Gif, Some(music)).await.is_err());
        let _ = std::fs::remove_dir_all(&folder);
    }
}
