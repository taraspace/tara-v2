//! What Tara can do with artifacts. A chat has no system prompt, so the descriptions carry the guidance.
//! Every write remembers the call that made it, so running a call again after a crash saves nothing twice.
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::PgPool;
use uuid::Uuid;

use crate::{
    data::{self, Summary},
    rules::{self, ENTRY_FILE, Edit, Files},
};

pub struct Spec {
    pub name: &'static str,
    pub description: &'static str,
    pub input_schema: Value,
}

const CREATE: &str = r#"Build something the person can see and play with: a React page, tool or game. It runs live in the panel beside the chat and is saved to their Bag. Use it whenever they want to build, play or see something. Afterwards say in one or two lines what you built and how to use it; never paste the code into the chat.

Layout. Small builds are one file, `code`, the source of App.jsx with `export default function App() {...}`. Bigger builds are a project in `files`: App.jsx stays the entry, plus components/*.jsx, lib/*.js and *.css (loaded globally), importing each other with relative paths. Keep every file short enough to rewrite in one go; add to a big project one file per call with create_artifact_file. Send exactly one of `code` or `files`.

Rules. Use React hooks and Tailwind classes. Only react, react-dom, recharts, tone, tara/beat, tara/mic, @builderstack/react, three, three/addons/..., @dimforge/rapier3d-compat, @dimforge/rapier2d-compat and cannon-es can be imported. For charts import from recharts (LineChart, AreaChart, BarChart, ComposedChart, Line, Area, Bar, XAxis, YAxis, Tooltip, Legend, CartesianGrid, ReferenceLine, ResponsiveContainer): wrap a chart in <ResponsiveContainer width="100%" height={...}> inside a parent with a set height, and give it data as arrays of objects; there is no network, so the data is written into the code or taken from what the person gave you. No network calls, no external images or models, no localStorage: draw with CSS, emoji, inline SVG or canvas. It must work on phones and desktops: design for 375px wide first and grow with sm:/md:/lg:, no sideways scrolling, toolbars that wrap onto a new row instead of cutting words with ..., 44px tap targets, 14px text or larger, pointer events for mouse and touch, `touch-action: none` on canvases, never rely on hover, fill the frame with h-full/min-h-full. Games work by keyboard and touch.

Icons and sound. When the person asks for icons, animated icons, sound icons, or describes buttons or menus that need icons, use builderstack from `@builderstack/react` instead of plain emoji or hand-drawn SVG for standard actions. Import `{ IconDefs, IconProvider, Bell, Search, ... } from "@builderstack/react"`, render `<IconDefs />` once at the top of the app, and wrap the app in `<IconProvider style="linear" hover sound size={24}>` (drop `sound` only if they do not want sound, and drop `hover` if icons should move only on press; sound stays silent until the first tap or click and reduced motion is respected). Put icons inside buttons or links so pressing plays their move and sound; use `label="..."` only when the icon is the button's only content, and `still` to turn one off. Free icons: Add, AddUser, ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Attach, Back, Bag, Battery, Bell, Bookmark, Bug, Calendar, Camera, Card, Cart, Chat, Chevron, Clipboard, Clock, Close, Cloud, Code, Comment, Copy, Delete, Dollar, Done, Download, Edit, Expand, Eye, File, Filter, Flag, Folder, Gear, Gift, Globe, Grid, Headphones, Heart, Help, Home, Idea, Image, Inbox, Info, Key, Laptop, Like, Link, List, Loading, Location, Lock, Magic, Mail, Map, Menu, Microphone, Mobile, More, Music, Mute, NextTrack, Note, Notification, Open, Phone, Play, Power, Redo, Remove, Rocket, Save, Search, Send, Settings, Share, Shield, SignIn, SignOut, SoundOn, Star, Stop, Sync, Tag, Team, Terminal, Theme, Timer, Undo, Upload, User, Video, Wallet, Warning and WiFi. Every country flag is exported by name too (for example Thailand, UnitedStates). There is no network, so use only these bundled free icons; for anything else use an emoji or inline SVG.

Microphone. Never call getUserMedia (the preview frame has no origin and cannot ask). For anything that listens, `import { startMic, stopMic } from "tara/mic"`: call startMic(onChunk, onError) from a tap or click; onChunk gets 16 kHz mono Float32Array pieces (1024 samples each) captured by the page after the person grants the mic there; call stopMic when done and on unmount. Show the error from onError when listening cannot start.

3D. Import three (r170) and add-ons such as three/addons/controls/OrbitControls.js. Create the renderer in a useEffect on a ref; put the mount element in a `relative overflow-hidden` box with the canvas pinned `position:absolute;inset:0;width:100%;height:100%;display:block`; size it with a ResizeObserver; on cleanup stop the loop, disconnect and dispose.

Game physics. For real physics in a game use Rapier: `import RAPIER from "@dimforge/rapier3d-compat"` (3D, with three) or `"@dimforge/rapier2d-compat"` (2D, on a canvas), or cannon-es (`import * as CANNON from "cannon-es"`, 3D, simpler). Rapier must be started first: `await RAPIER.init()` once (inside an async function in useEffect), then `new RAPIER.World({ x: 0, y: -9.81, z: 0 })` (2D: `{ x: 0, y: -9.81 }`), add bodies with `world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(...))` and colliders with `world.createCollider(RAPIER.ColliderDesc.cuboid(...), body)`, call `world.step()` once per frame and copy `body.translation()` and `body.rotation()` into the three meshes or the canvas drawing. Keep a fixed time step, stop the loop and call `world.free()` on cleanup. Never load other engines or assets from a URL.

Beats and music. Write only the song, never an interface: `import { BeatStudio } from "tara/beat"; export default function App() { return <BeatStudio songs={[song]} />; }`. A song is {name, genre, bpm (60-200), swing (0-0.6), kit ("808"|"909"|"lofi"|"electro"), steps: {kick, snare, clap, hat, openhat, perc}, bass: {sound, notes}, chords: {sound, notes}, lead: {sound, notes}, fx: {pump, space, delay, filter} (each 0-1), lyrics}. It is 1, 2, 4 or 8 bars of 16 steps, set by its longest line; shorter lines repeat. Drum lines are strings of x (hit), X (accent) and . (rest), 16 per bar. notes are step:note pairs counted from 0, like "0:A1 3:A1 16:F1", a chord joined with + ("0:A3+C4+E4"); bass in octaves 1-2, chords 3-4, lead 4-5; a note rings until the next. Bass sounds: 808, sub, acid, reese, pluck. Chord and lead sounds: piano, epiano, organ, keys, pad, pluck, bell, saw. Pick a key and a chord progression first, let the bass follow the roots with rhythm, give the lead a short motif with space. For something to sing, use 8 bars, a stepwise melody within an octave, and your own lyrics (never an existing song's), one line per bar with chords in brackets. Give one to three songs. Only for an interface the studio lacks (a piano keyboard, a DJ deck, game sound) use `import * as Tone from "tone"`: call `await Tone.start()` from a tap, create synths once and keep them in a ref, pass the scheduled time to every trigger, and dispose of everything on unmount."#;

fn object(properties: Value, required: &[&str]) -> Value {
    json!({"type": "object", "properties": properties, "required": required, "additionalProperties": false})
}

pub fn specs() -> Vec<Spec> {
    let id = json!({"type": "string", "format": "uuid"});
    let path = json!({"type": "string", "description": "Like components/Board.jsx, lib/game.js or styles.css."});
    let note = json!({"type": "string", "maxLength": rules::MAX_NOTE_CHARS, "description": "One line on what changed and why."});
    vec![
        Spec {
            name: "create_artifact",
            description: CREATE,
            input_schema: object(
                json!({
                    "title": {"type": "string", "maxLength": rules::MAX_TITLE_CHARS, "description": "A short name, like 'Snake game'."},
                    "code": {"type": "string", "description": "The full source of App.jsx."},
                    "files": {"type": "object", "additionalProperties": {"type": "string"}, "description": "Path to full source; must include App.jsx."},
                }),
                &["title"],
            ),
        },
        Spec {
            name: "create_artifact_file",
            description: "Add one new file to an existing artifact: a UI piece in components/*.jsx, logic in lib/*.js or styles in *.css, imported with relative paths. Saves a new version.",
            input_schema: object(
                json!({"artifactId": id, "path": path, "code": {"type": "string", "description": "The full source of the new file."}, "note": note}),
                &["artifactId", "path", "code", "note"],
            ),
        },
        Spec {
            name: "edit_artifact",
            description: "Change an artifact the person has. Send small search-and-replace edits; each oldText must match its file exactly once, so call read_artifact first if you are not sure of the code. Use rewrite (with rewritePath for a file other than App.jsx) only when most of a file changes. Send edits or rewrite, not both. Every change saves a new version the person can restore. If they report an error, read the code, find the cause and fix it here.",
            input_schema: object(
                json!({
                    "artifactId": id,
                    "note": note,
                    "edits": {"type": "array", "maxItems": 20, "items": object(
                        json!({"path": {"type": "string", "description": "App.jsx when left out."}, "oldText": {"type": "string"}, "newText": {"type": "string"}}),
                        &["oldText", "newText"],
                    )},
                    "rewrite": {"type": "string", "description": "The full new source of one file."},
                    "rewritePath": {"type": "string"},
                }),
                &["artifactId", "note"],
            ),
        },
        Spec {
            name: "read_artifact",
            description: "Read the current code of one of the person's artifacts. Pass path to read a single file of a project.",
            input_schema: object(json!({"artifactId": id, "path": path}), &["artifactId"]),
        },
        Spec {
            name: "list_artifacts",
            description: "List the artifacts (pages and games) saved in the person's Bag, newest first.",
            input_schema: object(json!({}), &[]),
        },
        Spec {
            name: "delete_artifact_file",
            description: "Remove one file from an artifact. It fails while other files import it, so fix those first. App.jsx cannot be removed. Saves a new version, so the file can be brought back.",
            input_schema: object(json!({"artifactId": id, "path": path, "note": note}), &["artifactId", "path", "note"]),
        },
    ]
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Create {
    title: String,
    code: Option<String>,
    files: Option<Files>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct OneFile {
    artifact_id: Uuid,
    path: String,
    code: String,
    note: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Change {
    artifact_id: Uuid,
    note: String,
    edits: Option<Vec<Replace>>,
    rewrite: Option<String>,
    rewrite_path: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Replace {
    path: Option<String>,
    old_text: String,
    new_text: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Read {
    artifact_id: Uuid,
    path: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Remove {
    artifact_id: Uuid,
    path: String,
    note: String,
}

fn parse<T: serde::de::DeserializeOwned>(arguments: Value) -> Result<T, String> {
    serde_json::from_value(arguments).map_err(|error| format!("The input is wrong: {error}"))
}

fn saved(artifact: Summary) -> Value {
    json!({"artifactId": artifact.id, "title": artifact.title, "version": artifact.version})
}

/// Runs one of `specs` for `account`. `once` names this call. The error is what Tara is told.
pub async fn call(db: &PgPool, account: Uuid, name: &str, arguments: Value, once: &str) -> Result<Value, String> {
    let once = Some(once);
    let failed = |error: tara_db::Error| error.1;
    match name {
        "create_artifact" => {
            let input: Create = parse(arguments)?;
            let files = match (input.code, input.files) {
                (Some(code), None) => Files::from([(ENTRY_FILE.to_owned(), code)]),
                (None, Some(files)) => files,
                _ => return Err("Send either code or files, not both.".into()),
            };
            data::create(db, account, &input.title, &files, "tara", once).await.map(saved).map_err(failed)
        }
        "create_artifact_file" => {
            let input: OneFile = parse(arguments)?;
            rules::check_path(&input.path)?;
            data::change(db, account, input.artifact_id, &input.note, "tara", once, |mut files| {
                if files.contains_key(&input.path) {
                    return Err(format!("{} already exists. Change it with edit_artifact.", input.path));
                }
                files.insert(input.path, input.code);
                Ok(files)
            })
            .await
            .map(saved)
            .map_err(failed)
        }
        "edit_artifact" => {
            let input: Change = parse(arguments)?;
            let edits: Vec<Edit> = input
                .edits
                .unwrap_or_default()
                .into_iter()
                .map(|edit| Edit {
                    path: edit.path.unwrap_or_else(|| ENTRY_FILE.into()),
                    old: edit.old_text,
                    new: edit.new_text,
                })
                .collect();
            if edits.is_empty() == input.rewrite.is_none() {
                return Err("Send either edits or rewrite, not both.".into());
            }
            if input.rewrite.is_none() && input.rewrite_path.is_some() {
                return Err("rewritePath needs a rewrite.".into());
            }
            let path = input.rewrite_path.unwrap_or_else(|| ENTRY_FILE.into());
            data::change(db, account, input.artifact_id, &input.note, "tara", once, |mut files| match input.rewrite {
                Some(source) => {
                    let Some(file) = files.get_mut(&path) else {
                        return Err(format!("There is no file {path}. Add it with create_artifact_file."));
                    };
                    *file = source;
                    Ok(files)
                }
                None => rules::apply_edits(files, &edits),
            })
            .await
            .map(saved)
            .map_err(failed)
        }
        "read_artifact" => {
            let input: Read = parse(arguments)?;
            let artifact = data::read(db, account, input.artifact_id, None).await.map_err(failed)?;
            let paths: Vec<String> = artifact.files.keys().cloned().collect();
            let mut files = artifact.files;
            if let Some(path) = input.path {
                if !files.contains_key(&path) {
                    return Err(format!("There is no file {path}. Files: {}.", paths.join(", ")));
                }
                files.retain(|name, _| *name == path);
            }
            Ok(json!({"title": artifact.summary.title, "version": artifact.shown, "paths": paths, "files": files}))
        }
        "list_artifacts" => {
            let artifacts = data::list(db, account, false).await.map_err(failed)?;
            Ok(json!({ "artifacts": artifacts }))
        }
        "delete_artifact_file" => {
            let input: Remove = parse(arguments)?;
            if input.path == ENTRY_FILE {
                return Err(format!("The entry {ENTRY_FILE} cannot be removed."));
            }
            data::change(db, account, input.artifact_id, &input.note, "tara", once, |mut files| {
                if files.remove(&input.path).is_none() {
                    return Err(format!("There is no file {}.", input.path));
                }
                Ok(files)
            })
            .await
            .map(saved)
            .map_err(failed)
        }
        _ => Err("No such tool".into()),
    }
}
