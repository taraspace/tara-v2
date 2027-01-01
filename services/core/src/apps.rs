//! Orbit's contract with its apps. An app lists its actions once: a name, what goes in, and whether the person says
//! yes first. Tara calls them as tools (`chat_tools`); the CLI and other programs call them here. An action opens
//! no window: it answers with its result and, after a change, with what a screen should show.
//!
//! The list holds only short summaries, so it stays small as apps grow; one app's actions are asked for by name.
//! An app joins with a line in `APPS`, a kind in `Kind`, and its specs and its run in `Apps`.
use std::{sync::Arc, time::Instant};

use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, Path, Query, State},
    http::HeaderMap,
    routing::{get, post},
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tara_astrology::Astrology;
use tara_audit::Audit;
use tara_auth::Auth;
use tara_calendar::Calendar;
use tara_cloud::Servers;
use tara_db::{Error, Result, StatusCode, bad};
use tara_design::Design;
use tara_factory::Factory;
use tara_fellows::Fellows;
use tara_gather::Gather;
use tara_leaderboard::Leaderboard;
use tara_lsi::Lsi;
use tara_markets::Markets;
use tara_messages::Messages;
use tara_myanmar::Myanmar;
use tara_nexteditor::Nexteditor;
use tara_notes::Notes;
use tara_people::People;
use tara_platform::Platform;
use tara_projects::Projects;
use tara_realtime::Realtime;
use tara_reviews::Reviews;
use tara_skills::Skills;
use tara_spaces::Spaces;
use tara_streams::Streams;
use tara_tarafold::Tarafold;
use tara_tipitaka::Tipitaka;
use uuid::Uuid;

use crate::{App, MAX_BODY_BYTES, observe::Outcome};

/// Sent with `yes` by a caller who has the person's yes for an action that needs it.
const CONFIRM: &str = "tara-confirm";
const MAX_KEY_CHARS: usize = 100;

/// What search looks through and a list shows.
#[derive(Serialize)]
struct Manifest {
    app: &'static str,
    name: &'static str,
    description: &'static str,
    keywords: &'static [&'static str],
}

/// Apps with something that may need the person. It reaches them through their buddy and in no other way: no badge,
/// pop-up or sound of its own. Each has its place in `tara_buddy::SOURCES`. Every app in `APPS` is in one of these two
/// lists; `scripts/app-lint.ts` checks it.
pub const NEEDS_THE_PERSON: &[&str] = &["messages", "fellows"];
/// Apps where nothing waits for the person, or not yet through the buddy.
pub const NEEDS_NOBODY: &[&str] = &[
    "spaces",
    "servers",
    "deployments",
    "people",
    "calendar",
    "reviews",
    "leaderboard",
    "code",
    "secrets",
    "markets",
    "tipitaka",
    "myanmar",
    "projects",
    "brain",
    "notes",
    "skills",
    "audit",
    "nexteditor",
    "astrology",
    "interpreter",
    "unslop",
    "ads",
    "argus",
    "lsi",
    "video",
    "design",
    "tarafold",
    "gather",
    "live",
    "support",
    "announcements",
    "storage",
    "databases",
    "runners",
    "email",
    "recs",
    "distributor",
    "factory",
];

const APPS: &[Manifest] = &[
    Manifest {
        app: "spaces",
        name: "Spaces",
        description: "Places to hold things and share them",
        keywords: &["share", "files", "page", "folder", "publish", "invite", "upload"],
    },
    Manifest {
        app: "servers",
        name: "Servers",
        description: "Rent Linux servers that stay on, or connect your own VPS",
        keywords: &["server", "vps", "hosting", "deploy", "docker", "ssh", "lightsail", "cloud"],
    },
    Manifest {
        app: "deployments",
        name: "Deployments",
        description: "One-click open-source apps on your own server, with domains and secrets",
        keywords: &[
            "deploy",
            "one click",
            "docker",
            "domain",
            "self-host",
            "cpanel",
            "wordpress",
            "n8n",
            "ghost",
            "install",
            "app store",
        ],
    },
    Manifest {
        app: "people",
        name: "People",
        description: "Your profile and the members you can find",
        keywords: &["profile", "handle", "find", "member", "block"],
    },
    Manifest {
        app: "messages",
        name: "Messages",
        description: "Write to other members",
        keywords: &["message", "inbox", "chat", "send", "reply", "dm"],
    },
    Manifest {
        app: "calendar",
        name: "Calendar",
        description: "Events, invitations and your tasks",
        keywords: &["calendar", "event", "meeting", "invite", "schedule", "task", "todo", "planner"],
    },
    Manifest {
        app: "reviews",
        name: "Reviews",
        description: "What members think of hotels, food, products, crypto and more",
        keywords: &["review", "rating", "stars", "hotel", "food", "product", "crypto", "token", "recommend"],
    },
    Manifest {
        app: "leaderboard",
        name: "Leaderboard",
        description: "Who does the most on Taraspace, and your own place",
        keywords: &["leaderboard", "rank", "ranking", "score", "top", "most active"],
    },
    Manifest {
        app: "code",
        name: "Code",
        description: "Coding projects on a Linux machine of your size, kept as a snapshot, on GitHub or paused",
        keywords: &["code", "project", "build", "app", "website", "program", "repository", "github", "develop"],
    },
    Manifest {
        app: "secrets",
        name: "Secrets",
        description: "Your vault: API keys, passwords, tokens and SSH keys Tara uses without seeing",
        keywords: &["secret", "vault", "password", "api key", "token", "ssh", "credential", "key"],
    },
    Manifest {
        app: "markets",
        name: "Markets",
        description: "Live crypto prices, charts and coins you follow, to study with Tara",
        keywords: &[
            "crypto",
            "coin",
            "price",
            "bitcoin",
            "ethereum",
            "market",
            "chart",
            "trade",
            "coingecko",
            "token",
            "watchlist",
        ],
    },
    Manifest {
        app: "tipitaka",
        name: "Tipiṭaka",
        description: "Read, search and study the Pali canon and its commentaries, in Roman, Myanmar or Thai letters",
        keywords: &["tipitaka", "buddhism", "pali", "sutta", "vinaya", "abhidhamma", "dhamma", "study"],
    },
    Manifest {
        app: "myanmar",
        name: "Myanmar",
        description: "Yangon bus routes and stops (YBS), and Burmese proverbs, recipes, farming guides, festivals, prayers and holidays",
        keywords: &[
            "bus",
            "ybs",
            "yangon",
            "route",
            "transport",
            "burma",
            "burmese",
            "proverb",
            "recipe",
            "holiday",
            "festival",
        ],
    },
    Manifest {
        app: "projects",
        name: "Projects",
        description: "A directory of things members made: list yours, find others to try",
        keywords: &[
            "project",
            "directory",
            "showcase",
            "demo",
            "submit",
            "list",
            "link",
            "app",
            "game",
            "tool",
            "share",
        ],
    },
    Manifest {
        app: "brain",
        name: "Brain",
        description: "Everything you have done with Tara, connected: your chats and the tools each used, as a map and a timeline",
        keywords: &["brain", "map", "graph", "history", "sessions", "memory", "constellation"],
    },
    Manifest {
        app: "notes",
        name: "Notes",
        description: "Your own notes, and the reports Tara writes for you",
        keywords: &["note", "write", "report", "research", "document", "save"],
    },
    Manifest {
        app: "fellows",
        name: "Fellows",
        description: "Agents that run on a schedule, in seconds, cron with a time zone, or once, and work in their own chat on your credit",
        keywords: &[
            "fellow",
            "schedule",
            "cron",
            "agent",
            "repeat",
            "every",
            "remind",
            "alert",
            "watch",
            "recurring",
        ],
    },
    Manifest {
        app: "skills",
        name: "Skills",
        description: "Reusable instructions from skills.sh and GitHub that Tara reads and follows when a task fits",
        keywords: &["skill", "skills", "instructions", "install", "prompt", "playbook", "workflow"],
    },
    Manifest {
        app: "audit",
        name: "Site audit",
        description: "Paste a website's link and see how a visitor's way through it holds up: what search engines see, whether the contact, offer and next step can be found, and what is broken",
        keywords: &[
            "audit",
            "website",
            "site",
            "seo",
            "flow",
            "conversion",
            "check",
            "homepage",
            "landing",
            "contact",
        ],
    },
    Manifest {
        app: "nexteditor",
        name: "NextEditor courses",
        description: "Live search of NextEditor's course catalog (narrated coding and career lessons, many in Burmese) to find what to study; each course and lesson opens on nexteditor.dev",
        keywords: &[
            "learn", "study", "course", "lesson", "tutorial", "class", "teach", "coding", "career", "burmese", "myanmar", "playlist",
        ],
    },
    Manifest {
        app: "astrology",
        name: "Astrology",
        description: "Burmese astrology (Myanmar date, birth weekday sign, Mahabote house, marked days), Vedic and Western birth charts, life periods and marriage matching, worked out exactly and for free",
        keywords: &[
            "baydin",
            "ဗေဒင်",
            "ဇာတာ",
            "မဟာဘုတ်",
            "ดูดวง",
            "horoscope",
            "zodiac",
            "birth",
            "chart",
            "kundli",
            "mahabote",
            "myanmar",
            "burmese",
            "calendar",
        ],
    },
    Manifest {
        app: "interpreter",
        name: "Interpreter",
        description: "Interpret Thai, English and Burmese, or English with an Indian language: record or type, and a model writes down the exact words, translates them and labels who spoke, kept as projects on your credit",
        keywords: &[
            "interpret",
            "translate",
            "transcribe",
            "thai",
            "burmese",
            "english",
            "hindi",
            "tamil",
            "bengali",
            "speech",
            "voice",
            "language",
        ],
    },
    Manifest {
        app: "unslop",
        name: "Unslop",
        description: "Short vertical videos: every upload is made 9:16, scored by an AI judge on your credit, and shown in a feed ranked by that score and what members like",
        keywords: &["video", "short", "shorts", "reels", "tiktok", "feed", "watch", "stream", "upload", "clip"],
    },
    Manifest {
        app: "ads",
        name: "Tara Ads",
        description: "Advertise on Tara with your credit (pay per click, per 1,000 views or per action) and earn from ads shown on your own placement; staff check creators' payment profiles and pay payouts",
        keywords: &[
            "ads",
            "advertise",
            "advertising",
            "campaign",
            "promote",
            "marketing",
            "cpc",
            "cpm",
            "creator",
            "payout",
            "earn",
            "sponsor",
        ],
    },
    Manifest {
        app: "argus",
        name: "ARGUS",
        description: "Watch places with pictures: a model reads each one on your credit, notes what it sees and raises alerts for you to approve or dismiss",
        keywords: &["monitor", "inspect", "camera", "picture", "defect", "alert", "vision", "watch"],
    },
    Manifest {
        app: "lsi",
        name: "LSI",
        description: "A public research library: 1,600+ findings that answer open questions. Search it, check an idea is new, read a finding, add a question or publish one",
        keywords: &[
            "research",
            "paper",
            "study",
            "science",
            "finding",
            "literature",
            "novelty",
            "question",
            "hypothesis",
            "publish",
            "scholar",
        ],
    },
    Manifest {
        app: "video",
        name: "Video",
        description: "Make videos and Shorts from your clips, pictures, words and music, and edit them",
        keywords: &[
            "video",
            "movie",
            "clip",
            "short",
            "reel",
            "tiktok",
            "slideshow",
            "trim",
            "cut",
            "join",
            "subtitle",
            "caption",
            "music",
            "ffmpeg",
            "gif",
            "mp4",
        ],
    },
    Manifest {
        app: "design",
        name: "Design",
        description: "Vector artwork, posters and logos you can ask Tara to draw and change",
        keywords: &["design", "draw", "vector", "logo", "poster", "art", "illustration", "svg", "png", "image"],
    },
    Manifest {
        app: "tarafold",
        name: "Tarafold",
        description: "Find equations in your own numbers (a CSV), how far to trust them, and the next settings to try",
        keywords: &["data", "csv", "equation", "analysis", "analyze", "experiment", "optimize", "model", "fit"],
    },
    Manifest {
        app: "gather",
        name: "Gather",
        description: "Video calls and meeting people: now, planned meetings, drop-ins and your circle",
        keywords: &["meet", "call", "video", "room", "gather", "talk"],
    },
    Manifest {
        app: "live",
        name: "Live",
        description: "Stream live from your phone or screen, watch members live, and replay the recordings",
        keywords: &["live", "stream", "broadcast", "video", "record", "replay", "camera", "screen"],
    },
    Manifest {
        app: "support",
        name: "Support",
        description: "Ask Tara's team for help, and answer as staff",
        keywords: &["support", "help", "ticket", "problem", "contact"],
    },
    Manifest {
        app: "announcements",
        name: "Announcements",
        description: "News, releases and maintenance from Tara",
        keywords: &["announcement", "news", "release", "maintenance", "update"],
    },
    Manifest {
        app: "storage",
        name: "Storage",
        description: "Private S3-compatible buckets, paid by the month",
        keywords: &["storage", "bucket", "s3", "files", "object", "backup"],
    },
    Manifest {
        app: "databases",
        name: "Databases",
        description: "Managed Postgres, billed for the hours it runs",
        keywords: &["database", "postgres", "sql", "neon", "db"],
    },
    Manifest {
        app: "runners",
        name: "Runners",
        description: "GitHub Actions jobs on fresh machines, billed by the minute",
        keywords: &["runner", "ci", "github", "actions", "build", "ec2"],
    },
    Manifest {
        app: "email",
        name: "Email",
        description: "Send and receive email from your own domains",
        keywords: &["email", "mail", "smtp", "ses", "domain", "send"],
    },
    Manifest {
        app: "recs",
        name: "Recommendations",
        description: "Similar items, search and picks for your own users",
        keywords: &["recommend", "recommendations", "similar", "search", "personalize", "vector"],
    },
    Manifest {
        app: "distributor",
        name: "Distributor",
        description: "Resell Tara credit: apply, buy stock at a discount, send credit and make vouchers; anyone can redeem a voucher",
        keywords: &[
            "distributor",
            "resell",
            "reseller",
            "voucher",
            "redeem",
            "stock",
            "wholesale",
            "credit",
            "topup",
        ],
    },
    Manifest {
        app: "factory",
        name: "Tara Factory",
        description: "Build private Orbit apps from files, lint/compile them, use them yourself and publish them for others",
        keywords: &["factory", "builder", "orbit app", "publish", "vibe code", "app builder"],
    },
];

#[derive(Clone, Copy)]
pub(crate) enum Kind {
    Spaces,
    Servers,
    Deployments,
    People,
    Messages,
    Calendar,
    Reviews,
    Gather,
    Live,
    Leaderboard,
    Notes,
    Fellows,
    Skills,
    Brain,
    Interpreter,
    Unslop,
    Ads,
    Tarafold,
    Design,
    Lsi,
    Argus,
    Audit,
    Nexteditor,
    Astrology,
    Markets,
    Tipitaka,
    Myanmar,
    Projects,
    Code,
    Secrets,
    Distributor,
    Video,
    Factory,
    Platform,
}

/// One action of any app.
pub(crate) struct Action {
    /// The tool's name in a chat.
    pub(crate) tool: &'static str,
    action: &'static str,
    pub(crate) description: String,
    pub(crate) input_schema: Value,
    pub(crate) ask_first: bool,
}

/// Every word typed must be somewhere in the app's name, description or keywords.
fn search(query: &str) -> Vec<&'static Manifest> {
    let words: Vec<String> = query.split_whitespace().map(str::to_lowercase).collect();
    APPS.iter()
        .filter(|app| {
            let text = format!("{} {} {} {}", app.app, app.name, app.description, app.keywords.join(" ")).to_lowercase();
            words.iter().all(|word| text.contains(word.as_str()))
        })
        .collect()
}

/// Orbit apps that have a screen on the web, those that live only there included.
pub const SCREENS: &[&str] = &[
    "models",
    "audit",
    "nexteditor",
    "astrology",
    "lsi",
    "markets",
    "tipitaka",
    "myanmar",
    "projects",
    "secrets",
    "code",
    "connectors",
    "artifacts",
    "messages",
    "calendar",
    "reviews",
    "leaderboard",
    "spaces",
    "notes",
    "fellows",
    "skills",
    "brain",
    "gather",
    "live",
    "bag",
    "shop",
    "pictures",
    "images",
    "paint",
    "local-ai",
    "argus",
    "interpreter",
    "unslop",
    "ads",
    "noise",
    "settings",
    "servers",
    "deployments",
    "support",
    "announcements",
    "storage",
    "databases",
    "runners",
    "email",
    "recs",
    "distributor",
    "video",
];

/// What a screen opens: an Orbit app, and the thing in it. A program without a screen can ignore it.
#[derive(Debug, PartialEq, Serialize)]
pub struct Show {
    pub app: &'static str,
    pub id: String,
    /// Absent after a change. `open` or `close` when that is all that was asked.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub action: Option<&'static str>,
}

/// Tara's hand on Orbit: opening an app (and so switching to it) and closing one. They change no data, only what a
/// screen shows, so they are chat tools and not actions of any app.
pub struct ScreenTool {
    pub name: &'static str,
    pub description: &'static str,
    pub input_schema: Value,
}

pub fn screen_tools() -> [ScreenTool; 2] {
    let app = json!({"type": "string", "enum": SCREENS});
    [
        ScreenTool {
            name: "open_app",
            description: "Show an Orbit app on the person's screen, or switch to it. id selects one thing in it: a Space's address, a conversation, a reviewed thing, a note or an artifact. For a picture in this chat use app images with id `picture` for the newest one (theirs or yours), `picture:2` for the one before it, and so on, or `picture:FILE_ID` for one you saved. It works on a phone too, where it covers the chat: only when they ask. Opening reads nothing: use the app's own tools for that.",
            input_schema: json!({"type": "object", "properties": {"app": app, "id": {"type": "string", "maxLength": 120}}, "required": ["app"], "additionalProperties": false}),
        },
        ScreenTool {
            name: "close_app",
            description: "Close an Orbit app on the person's screen; on a phone the chat is shown again. For an open picture, close images.",
            input_schema: json!({"type": "object", "properties": {"app": app}, "required": ["app"], "additionalProperties": false}),
        },
    ]
}

/// The answer to one of `screen_tools`; the screen itself learns of it from `show`.
pub fn screen_run(arguments: &Value) -> std::result::Result<Value, String> {
    match arguments["app"].as_str() {
        Some(app) if SCREENS.contains(&app) => Ok(json!({"app": app, "note": "Done where the person has Orbit on screen (the web). A terminal has none."})),
        _ => Err("There is no such app.".into()),
    }
}

/// The longest `adjust_picture` steps the editor is sent.
pub const MAX_SHOWN_STEPS: usize = 4000;

/// Only changes show something; reading and listing leave the screen alone. An app with no screen yet shows nothing.
pub fn show(tool: &str, arguments: &Value, result: &Value) -> Option<Show> {
    if matches!(tool, "open_app" | "close_app") {
        let app = SCREENS.iter().copied().find(|app| arguments["app"] == *app)?;
        let id = arguments["id"].as_str().filter(|_| tool == "open_app").unwrap_or("").into();
        let action = Some(if tool == "open_app" { "open" } else { "close" });
        return Some(Show { app, id, action });
    }
    // A table, or several compared: the screen gets what the tool checked, as `table:{...}`.
    if tool == "show_table" {
        let view = result["view"].is_object().then(|| result["view"].to_string())?;
        return Some(Show {
            app: "spaces",
            id: format!("table:{view}"),
            action: Some("open"),
        })
        .filter(|show| show.id.len() <= MAX_SHOWN_STEPS);
    }
    // A page running on a machine: the Code app opens on it, as `preview:SANDBOX:PORT`.
    if tool == "preview_sandbox" {
        let sandbox = arguments["sandboxId"].as_str()?;
        let port = arguments["port"].as_u64()?;
        return Some(Show {
            app: "code",
            id: format!("preview:{sandbox}:{port}"),
            action: None,
        });
    }
    let (app, id) = match tool {
        "create_space" => ("spaces", result["space"]["slug"].as_str()),
        "update_space" | "set_space_access" => ("spaces", result["slug"].as_str()),
        "write_space_page" => ("spaces", arguments["space"].as_str()),
        "copy_space_file" => ("spaces", result["spaceSlug"].as_str()),
        // A file kept from a machine: its Space opens, where pictures show.
        "save_sandbox_file" | "copy_from_server" | "finish_picture" | "edit_video_file" | "bulk_run" => ("spaces", result["spaceSlug"].as_str()),
        "send_message" | "reply_message" => ("messages", result["threadId"].as_str()),
        // A declined conversation is gone, so there is nothing to open.
        "update_conversation" if arguments["action"] != "decline" => ("messages", result["threadId"].as_str()),
        "create_event" | "update_event" | "answer_event" => ("calendar", result["eventId"].as_str()),
        "add_task" | "update_task" => ("calendar", result["taskId"].as_str()),
        // Many tasks at once: the calendar itself is what to look at.
        "schedule_tasks" => ("calendar", Some("")),
        // A taken-down or hidden review has no page to look at: the list of one's own does.
        "post_review" | "publish_draft" => ("reviews", result["item"].as_str()),
        "update_entity" => ("reviews", result["entity"]["slug"].as_str()),
        "update_review" if result["status"] == "live" => ("reviews", result["item"].as_str()),
        "update_review" => ("reviews", Some("")),
        "set_leaderboard_name" => ("leaderboard", Some("")),
        "start_call" => ("gather", result["code"].as_str()),
        "start_stream" => ("live", result["stream"]["id"].as_str()),
        "end_stream" | "archive_stream" => ("live", Some("")),
        // The queue is watched on Gather's screen; a match both took up has a call to name.
        "meet_someone" | "accept_match" => ("gather", Some(result["code"].as_str().unwrap_or(""))),
        "save_meeting_profile" | "answer_meeting" | "host_open_meeting" | "change_open_meeting" => ("gather", Some("")),
        "create_server" | "connect_server" | "disconnect_server" | "power_server" | "set_server_access" | "set_server_firewall" => ("servers", Some("")),
        "create_code_project" | "close_code_project" => ("code", result["id"].as_str()),
        "open_code_project" | "start_website" | "save_code_project" => {
            // Its page, when it has one that answers.
            if let (Some(sandbox), Some(port), Some(true)) = (result["sandboxId"].as_str(), result["page"]["port"].as_u64(), result["page"]["ready"].as_bool())
            {
                return Some(Show {
                    app: "code",
                    id: format!("preview:{sandbox}:{port}"),
                    action: None,
                });
            }
            ("code", result["project"]["id"].as_str().or(result["id"].as_str()))
        }
        "archive_code_project" => ("code", Some("")),
        // The paste form, filled in: `new:NAME:kind`. The value goes from there to the core, never into the chat.
        // Tara drew in a design: the Images app opens on it and follows it live.
        "create_design" | "edit_design" | "undo_design" => {
            // Left out when Tara lets the design be named for her.
            let name = arguments["name"]
                .as_str()
                .or(result["name"].as_str())
                .filter(|name| tara_design::name_ok(name).is_ok())?;
            return Some(Show {
                app: "images",
                id: format!("design:{name}"),
                action: None,
            });
        }
        // Exact steps for the picture open in the editor, which runs them there.
        "adjust_picture" => {
            let steps = arguments["steps"].as_array().filter(|steps| !steps.is_empty())?;
            return Some(Show {
                app: "images",
                id: format!("steps:{}", serde_json::to_string(steps).ok().filter(|text| text.len() <= MAX_SHOWN_STEPS)?),
                action: None,
            });
        }
        // Pictures Tara makes herself show in the reply; one that went into a design shows there, live.
        "generate_image" | "edit_image" if result["design"].is_string() => {
            return Some(Show {
                app: "images",
                id: format!("design:{}", result["design"].as_str()?),
                action: None,
            });
        }
        // The picture open in the editor is only there, so the editor runs the tool, as the person, at once.
        "edit_image" if result["editor"].is_object() => {
            return Some(Show {
                app: "images",
                id: format!("ai:{}", result["editor"]),
                action: None,
            });
        }
        "generate_image" | "edit_image" => return None,
        "ask_for_secret" => {
            return Some(Show {
                app: "secrets",
                id: format!("new:{}:{}", result["name"].as_str()?, result["kind"].as_str()?),
                action: None,
            });
        }
        "make_ssh_key" | "archive_secret" => ("secrets", Some("")),
        "market_watch" => ("markets", result["id"].as_str()),
        "submit_project" | "update_project" if result["status"] == "live" => ("projects", result["projectId"].as_str()),
        "submit_project" | "update_project" => ("projects", Some("")),
        "feature_project" => ("projects", result["projectId"].as_str()),
        "write_note" => ("notes", result["noteId"].as_str()),
        "unslop_upload" | "unslop_rate" | "unslop_hide" => ("unslop", result["id"].as_str()),
        "interpreter_create_project" => ("interpreter", result["projectId"].as_str()),
        "interpreter_translate_text"
        | "interpreter_change_project"
        | "interpreter_correct_piece"
        | "interpreter_remove_piece"
        | "interpreter_undo_piece"
        | "interpreter_name_project" => ("interpreter", result["projectId"].as_str()),
        "argus_create_project" | "argus_change_project" => ("argus", result["projectId"].as_str()),
        "argus_review_alert" => ("argus", result["projectId"].as_str()),
        "update_note" if result["archived"] == true => ("notes", Some("")),
        "update_note" => ("notes", result["noteId"].as_str()),
        _ => return None,
    };
    Some(Show {
        app,
        id: id?.into(),
        action: None,
    })
}

#[derive(Clone)]
pub(crate) struct Apps {
    pub(crate) app: Arc<App>,
    pub(crate) auth: Auth,
    pub(crate) services: Services,
}

/// What does the work of each app.
#[derive(Clone)]
pub struct Services {
    /// Models, for the actions here that ask one on the person's credit.
    pub gateway: Arc<tara_gateway::Gateway>,
    pub spaces: Spaces,
    pub servers: Servers,
    pub deployments: tara_deployments::Deployments,
    pub people: People,
    pub messages: Messages,
    pub calendar: Calendar,
    pub reviews: Reviews,
    pub gather: Gather,
    /// Live streams from a phone or screen, recorded to the files bucket.
    pub streams: Streams,
    pub leaderboard: Leaderboard,
    pub notes: Notes,
    /// User-built Orbit apps: projects, lint/compile, publish, install and the Bun runner.
    pub factory: Factory,
    /// Agents that run on a schedule.
    pub fellows: Fellows,
    /// Skills installed from public GitHub repositories, found through skills.sh.
    pub skills: Skills,
    pub brain: tara_brain::Brain,
    /// Hears and translates Thai, English and Burmese on the member's credit.
    pub interpreter: tara_interpreter::Interpreter,
    pub unslop: tara_unslop::Unslop,
    pub ads: tara_ads::Ads,
    pub tarafold: Tarafold,
    pub design: Design,
    /// The research library, in its own database.
    pub lsi: Lsi,
    /// Pictures read by a model into observations and alerts, in its own database.
    pub argus: tara_argus::Argus,
    /// Site audits: fixed checks over a site's own pages, free.
    pub audit: Audit,
    /// NextEditor's public course catalog, read live and kept a few minutes.
    pub nexteditor: Nexteditor,
    pub astrology: Astrology,
    pub markets: Markets,
    pub tipitaka: Tipitaka,
    /// Yangon's buses and a small library, read live from a public site and kept a day.
    pub myanmar: Myanmar,
    pub projects: Projects,
    pub code: tara_code::Code,
    /// What akmrouter sold, carried over raw: support, announcements, storage, databases, runners, email, recs.
    pub platform: Platform,
    /// Resellers of credit, and vouchers any member redeems.
    pub distributors: tara_distributors::Distributors,
    /// The person's sign-ins to outside services (GitHub, Vercel), whose MCP servers Tara calls.
    pub connectors: tara_connectors::Connectors,
    /// The member's vault. Values go in only through its own routes, never an action.
    pub secrets: tara_secrets::Secrets,
    /// Where screens learn that something changed. Not an app: it has no actions.
    pub live: Realtime,
}

/// Who may run an app's actions: a session or a Taraspace key reaches every app; a Gateway key reaches a free app
/// unless its scopes leave out `orbits.apps.<app>`, and a paid app only when that scope is named on it. No API key
/// reaches the vault.
async fn app_caller(auth: &Auth, headers: &HeaderMap, app: &str) -> Result<tara_auth::User> {
    let scope = format!("{}{app}", tara_auth::APPS_SCOPE_PREFIX);
    let user = if tara_auth::PAID_APPS.contains(&app) {
        auth.gateway_paid(headers, &scope).await?
    } else {
        auth.gateway_scoped(headers, Some(&scope)).await?
    };
    if user.via == tara_auth::Via::Key && tara_auth::KEYLESS_APPS.contains(&app) {
        return Err(Error(StatusCode::FORBIDDEN, "Sign in to do this; API keys cannot".into()));
    }
    Ok(user)
}

/// Sessions and Taraspace keys reach every app; Gateway keys as `app_caller` says.
pub fn router(app: Arc<App>, auth: Auth, services: Services) -> Router {
    Router::new()
        .route("/v1/apps", get(list))
        .route("/v1/apps/{app}", get(describe))
        .route("/v1/apps/{app}/{action}", post(run))
        .layer(DefaultBodyLimit::max(MAX_BODY_BYTES))
        .with_state(Apps { app, auth, services })
}

#[derive(Deserialize)]
struct Search {
    #[serde(default)]
    q: String,
}

async fn list(State(apps): State<Apps>, headers: HeaderMap, Query(query): Query<Search>) -> Result<Json<Value>> {
    apps.auth.gateway_scoped(&headers, Some(tara_auth::SCOPE_ORBITS_MANIFEST)).await?;
    let mut found: Vec<Value> = search(&query.q)
        .into_iter()
        .filter(|app| app.app != "tarafold" || apps.services.tarafold.available())
        .map(|app| json!(app))
        .collect();
    let words: Vec<String> = query.q.split_whitespace().map(str::to_lowercase).collect();
    for app in apps.services.factory.published() {
        let text = format!(
            "{} {} {} {}",
            app.id,
            app.manifest.name,
            app.manifest.description,
            app.manifest.keywords.join(" ")
        )
        .to_lowercase();
        if words.iter().all(|word| text.contains(word.as_str())) {
            found.push(json!({
                "app": app.id,
                "name": app.manifest.name,
                "description": app.manifest.description,
                "keywords": app.manifest.keywords,
            }));
        }
    }
    Ok(Json(json!({"apps": found})))
}

/// Each crate has its own `Spec` with these fields.
macro_rules! actions {
    ($specs:expr) => {
        $specs
            .into_iter()
            .map(|spec| Action {
                tool: spec.name,
                action: spec.action,
                description: spec.description.into(),
                input_schema: spec.input_schema,
                ask_first: spec.ask_first,
            })
            .collect()
    };
}

impl Apps {
    /// The app with this id and its actions.
    pub(crate) fn actions(&self, app: &str) -> Result<(Kind, Vec<Action>)> {
        let services = &self.services;
        Ok(match app {
            "spaces" => (Kind::Spaces, actions!(services.spaces.specs())),
            // Listed even when no server can be bought: a person can still see what they have.
            "servers" => (Kind::Servers, actions!(services.servers.specs())),
            "deployments" => (Kind::Deployments, actions!(services.deployments.specs())),
            "people" => (Kind::People, actions!(services.people.specs())),
            "messages" => (Kind::Messages, actions!(services.messages.specs())),
            "calendar" => (Kind::Calendar, actions!(services.calendar.specs())),
            "reviews" => (Kind::Reviews, actions!(services.reviews.specs())),
            "gather" => (Kind::Gather, actions!(services.gather.specs())),
            "live" => (Kind::Live, actions!(services.streams.specs())),
            "leaderboard" => (Kind::Leaderboard, actions!(services.leaderboard.specs())),
            "notes" => (Kind::Notes, actions!(services.notes.specs())),
            "fellows" => (Kind::Fellows, actions!(services.fellows.specs())),
            "skills" => (Kind::Skills, actions!(services.skills.specs())),
            "brain" => (Kind::Brain, actions!(services.brain.specs())),
            "interpreter" => (Kind::Interpreter, actions!(services.interpreter.specs())),
            "unslop" => (Kind::Unslop, actions!(services.unslop.specs())),
            "ads" => (Kind::Ads, actions!(services.ads.specs())),
            // Off without its program: Tara runs the engine in a sandbox instead (`TARAFOLD` in chat_tools.rs).
            "tarafold" if services.tarafold.available() => (Kind::Tarafold, actions!(services.tarafold.specs())),
            "design" => (Kind::Design, actions!(services.design.specs())),
            "lsi" => (Kind::Lsi, actions!(services.lsi.specs())),
            "argus" => (Kind::Argus, actions!(services.argus.specs())),
            "audit" => (Kind::Audit, actions!(services.audit.specs())),
            "nexteditor" => (Kind::Nexteditor, actions!(services.nexteditor.specs())),
            "astrology" => (Kind::Astrology, actions!(services.astrology.specs())),
            "markets" => (Kind::Markets, actions!(services.markets.specs())),
            "tipitaka" => (Kind::Tipitaka, actions!(services.tipitaka.specs())),
            "myanmar" => (Kind::Myanmar, actions!(services.myanmar.specs())),
            "projects" => (Kind::Projects, actions!(services.projects.specs())),
            "code" => (Kind::Code, actions!(services.code.specs())),
            "secrets" => (Kind::Secrets, actions!(services.secrets.specs())),
            "video" => (Kind::Video, actions!(crate::video_app::specs())),
            "factory" => (Kind::Factory, actions!(services.factory.specs())),
            "distributor" => (Kind::Distributor, actions!(services.distributors.specs())),
            app if tara_platform::actions::APPS.contains(&app) => (Kind::Platform, actions!(services.platform.specs(app))),
            _ => return Err(Error(StatusCode::NOT_FOUND, "There is no such app".into())),
        })
    }
}

async fn describe(State(apps): State<Apps>, headers: HeaderMap, Path(id): Path<String>) -> Result<Json<Value>> {
    apps.auth.gateway_scoped(&headers, Some(tara_auth::SCOPE_ORBITS_MANIFEST)).await?;
    let Some(manifest) = APPS.iter().find(|app| app.app == id) else {
        if let Some(found) = apps.services.factory.describe(&id) {
            return Ok(Json(found));
        }
        return Err(Error(StatusCode::NOT_FOUND, "There is no such app".into()));
    };
    let actions: Vec<Value> = apps
        .actions(&id)?
        .1
        .into_iter()
        .map(|spec| json!({"name": spec.action, "description": spec.description, "input_schema": spec.input_schema, "ask_first": spec.ask_first}))
        .collect();
    let mut answer = json!(manifest);
    answer["actions"] = json!(actions);
    Ok(Json(answer))
}

/// Runs one action, for the apps screen and for `/mcp` alike. Only `Platform` reads the request's headers.
impl Apps {
    pub(crate) async fn perform(&self, kind: Kind, headers: &HeaderMap, user: Uuid, tool: &str, arguments: Value, once: &str) -> Result<Value> {
        let services = &self.services;
        let started = Instant::now();
        let result = match kind {
            Kind::Spaces => services.spaces.run(user, tool, arguments, once).await,
            Kind::Servers => services.servers.run(user, tool, arguments, once).await,
            Kind::Deployments => services.deployments.run(user, tool, arguments, once).await,
            Kind::People => services.people.run(user, tool, arguments).await,
            Kind::Messages => services.messages.run(user, tool, arguments, once).await,
            Kind::Calendar => services.calendar.run(user, tool, arguments, once).await,
            Kind::Reviews => services.reviews.run(user, tool, arguments, once).await,
            Kind::Gather => services.gather.run(user, tool, arguments, once).await,
            Kind::Live => services.streams.run(user, tool, arguments, once).await,
            Kind::Leaderboard => services.leaderboard.run(user, tool, arguments).await,
            Kind::Notes => services.notes.run(user, tool, arguments, once).await,
            Kind::Fellows => services.fellows.run(user, tool, arguments).await,
            Kind::Skills => services.skills.run(user, tool, arguments, once).await,
            Kind::Brain => services.brain.run(user, tool, arguments).await,
            Kind::Interpreter => services.interpreter.run(user, tool, arguments, once).await,
            Kind::Unslop => services.unslop.run(user, tool, arguments, once).await,
            Kind::Ads => services.ads.run(user, tool, arguments, once).await,
            Kind::Tarafold => services.tarafold.run(user, tool, arguments, once).await,
            Kind::Design => services.design.run(user, tool, arguments, once).await,
            Kind::Lsi => services.lsi.run(user, tool, arguments, once).await,
            Kind::Argus => services.argus.run(user, tool, arguments, once).await,
            Kind::Audit => services.audit.run_action(user, tool, arguments, once).await,
            Kind::Nexteditor => services.nexteditor.run(user, tool, arguments).await,
            Kind::Astrology => services.astrology.run(user, tool, arguments),
            Kind::Markets => services.markets.run(user, tool, arguments).await,
            Kind::Tipitaka => services.tipitaka.run(tool, arguments).await,
            Kind::Myanmar => services.myanmar.run(tool, arguments).await,
            Kind::Projects => services.projects.run(user, tool, arguments, once).await,
            Kind::Code => services.code.run(user, tool, arguments, once).await,
            Kind::Secrets => services.secrets.run(user, tool, arguments).await,
            Kind::Video => crate::video_app::run(&services.gateway, &services.spaces, user, tool, arguments, once).await,
            Kind::Factory => services.factory.run(user, tool, arguments, once).await,
            Kind::Distributor => services.distributors.run(user, tool, arguments, once).await,
            Kind::Platform => services.platform.run(headers, tool, arguments, once).await,
        };
        // As in chat: that it ran and how it went, never what went in or came out.
        let outcome = if result.is_ok() { Outcome::Ok } else { Outcome::Failed };
        self.app.observer.call(once, tool, outcome, started.elapsed());
        result
    }
}

async fn run(State(apps): State<Apps>, Path((app, action)): Path<(String, String)>, headers: HeaderMap, Json(arguments): Json<Value>) -> Result<Json<Value>> {
    let user = app_caller(&apps.auth, &headers, &app).await?;
    if !arguments.is_object() {
        return Err(bad("Arguments must be a JSON object"));
    }
    let Ok((kind, actions)) = apps.actions(&app) else {
        return run_registry(&apps, &app, &action, &headers, user.id, arguments).await;
    };
    let spec = actions
        .into_iter()
        .find(|spec| spec.action == action)
        .ok_or_else(|| Error(StatusCode::NOT_FOUND, "There is no such action".into()))?;
    let header = |name: &str| headers.get(name).and_then(|value| value.to_str().ok());
    // Such a task acts with all the person can do, which is more than any key holds.
    let acts = |task: &Value| task["mayAct"] == true;
    if app == "fellows"
        && user.via == tara_auth::Via::Key
        && (acts(&arguments["task"]) || arguments["tasks"].as_array().is_some_and(|tasks| tasks.iter().any(acts)))
    {
        return Err(Error(
            StatusCode::FORBIDDEN,
            "A task that may act without asking is made by the person, signed in, not with an API key".into(),
        ));
    }
    // Not a lock: the caller already holds the person's sign-in. It stops a change being made without meaning to.
    if spec.ask_first && header(CONFIRM) != Some("yes") {
        return Err(Error(StatusCode::PRECONDITION_REQUIRED, "This needs the person's yes first".into()));
    }
    // The same key on a second try makes nothing twice.
    let once = match header("idempotency-key") {
        Some(key) if key.is_empty() || key.chars().count() > MAX_KEY_CHARS => return Err(bad("That idempotency key is too long or empty")),
        Some(key) => format!("app:{}:{key}", user.id),
        None => format!("app:{}", Uuid::new_v4()),
    };
    let _slot = apps
        .app
        .slots
        .try_acquire()
        .map_err(|_| Error(StatusCode::TOO_MANY_REQUESTS, "Busy, try again shortly".into()))?;
    let result = apps.perform(kind, &headers, user.id, spec.tool, arguments.clone(), &once).await;
    let result = result?;
    let mut answer = json!({"result": result});
    if let Some(show) = show(spec.tool, &arguments, &answer["result"]) {
        answer["show"] = json!(show);
    }
    Ok(Json(answer))
}

/// Runs one action of a user-built Factory app (published in `core.app` and installed for the caller).
async fn run_registry(apps: &Apps, app: &str, action: &str, headers: &HeaderMap, user: Uuid, arguments: Value) -> Result<Json<Value>> {
    let Some(published) = apps.services.factory.find(app) else {
        return Err(Error(StatusCode::NOT_FOUND, "There is no such app".into()));
    };
    let _ = published;
    let Some(tool) = apps
        .services
        .factory
        .tool_list()
        .into_iter()
        .find(|tool| tool.app == app && (tool.action == action || tool.name == action))
    else {
        return Err(Error(StatusCode::NOT_FOUND, "There is no such action".into()));
    };
    let header = |name: &str| headers.get(name).and_then(|value| value.to_str().ok());
    if tool.ask_first && header(CONFIRM) != Some("yes") {
        return Err(Error(StatusCode::PRECONDITION_REQUIRED, "This needs the person's yes first".into()));
    }
    let once = match header("idempotency-key") {
        Some(key) if key.is_empty() || key.chars().count() > MAX_KEY_CHARS => return Err(bad("That idempotency key is too long or empty")),
        Some(key) => format!("app:{user}:{key}"),
        None => format!("app:{}", Uuid::new_v4()),
    };
    let _slot = apps
        .app
        .slots
        .try_acquire()
        .map_err(|_| Error(StatusCode::TOO_MANY_REQUESTS, "Busy, try again shortly".into()))?;
    let started = Instant::now();
    let result = apps.services.factory.run_app(user, app, &tool.action, arguments, &once).await;
    let outcome = if result.is_ok() { Outcome::Ok } else { Outcome::Failed };
    apps.app.observer.call(&once, &tool.name, outcome, started.elapsed());
    let (value, show) = result?;
    let computed = show.or_else(|| {
        tool.show
            .as_deref()
            .and_then(|path| tara_app_kit::show_id(&value, path))
            .map(|id| json!({"app": app, "id": id}))
    });
    let mut answer = json!({"result": value});
    if let Some(show) = computed {
        answer["show"] = show;
    }
    Ok(Json(answer))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn search_needs_every_word() {
        let found = |query: &str| search(query).iter().map(|app| app.app).collect::<Vec<_>>();
        assert_eq!(
            found(""),
            [
                "spaces",
                "servers",
                "deployments",
                "people",
                "messages",
                "calendar",
                "reviews",
                "leaderboard",
                "code",
                "secrets",
                "markets",
                "tipitaka",
                "myanmar",
                "projects",
                "brain",
                "notes",
                "fellows",
                "skills",
                "audit",
                "nexteditor",
                "astrology",
                "interpreter",
                "unslop",
                "ads",
                "argus",
                "lsi",
                "video",
                "design",
                "tarafold",
                "gather",
                "live",
                "support",
                "announcements",
                "storage",
                "databases",
                "runners",
                "email",
                "recs",
                "distributor",
                "factory"
            ]
        );
        assert_eq!(found("inbox"), ["messages"]);
        assert_eq!(found("vps"), ["servers"]);
        assert_eq!(found("SHARE files"), ["spaces"]);
        assert!(found("share rockets").is_empty());
    }

    #[test]
    fn tara_opens_and_closes_only_real_screens() {
        let shown = |app, id: &str, action| {
            Some(Show {
                app,
                id: id.into(),
                action: Some(action),
            })
        };
        let call = |tool: &str, arguments: Value| show(tool, &arguments, &screen_run(&arguments).unwrap_or_default());
        assert_eq!(call("open_app", json!({"app": "notes", "id": "n1"})), shown("notes", "n1", "open"));
        assert_eq!(call("open_app", json!({"app": "settings"})), shown("settings", "", "open"));
        assert_eq!(call("close_app", json!({"app": "paint", "id": "x"})), shown("paint", "", "close"));
        assert_eq!(call("open_app", json!({"app": "bank"})), None);
        let table = show("show_table", &json!({}), &json!({"view": {"space": "s"}, "note": "x"}));
        assert_eq!(table, shown("spaces", r#"table:{"space":"s"}"#, "open"));
        assert_eq!(show("show_table", &json!({}), &json!({"error": "No such file"})), None);
        assert!(screen_run(&json!({"app": "bank"})).is_err());
        // Every app with a screen of its own can be opened; these have none yet.
        for app in APPS.iter().filter(|app| !["people", "tarafold", "design", "factory"].contains(&app.app)) {
            assert!(SCREENS.contains(&app.app), "{}", app.app);
        }
        assert_eq!(show("write_note", &json!({}), &json!({"noteId": "n2"})).unwrap().id, "n2");
        let page = show(
            "preview_sandbox",
            &json!({"sandboxId": "0b1c", "port": 8080}),
            &json!({"url": "https://8080-x.e2b.app"}),
        )
        .unwrap();
        assert_eq!((page.app, page.id.as_str()), ("code", "preview:0b1c:8080"));
        // Saving shows the page once it works; a broken one, or none, is the project alone.
        let saved = |page: Value| {
            show("save_code_project", &json!({}), &json!({"id": "p1", "sandboxId": "0b1c", "page": page}))
                .unwrap()
                .id
        };
        assert_eq!(saved(json!({"port": 3000, "ready": true})), "preview:0b1c:3000");
        assert_eq!(saved(json!({"port": 3000, "ready": false, "log": "Build Error"})), "p1");
        assert_eq!(saved(Value::Null), "p1");
        assert_eq!(show("update_note", &json!({}), &json!({"noteId": "n2", "archived": true})).unwrap().id, "");
    }

    #[test]
    fn only_changes_show_something() {
        let space = |id: &str| {
            Some(Show {
                app: "spaces",
                id: id.into(),
                action: None,
            })
        };
        assert_eq!(
            show("create_space", &json!({"name": "Wall"}), &json!({"space": {"slug": "wall"}})),
            space("wall")
        );
        assert_eq!(show("update_space", &json!({"space": "wall"}), &json!({"slug": "wall"})), space("wall"));
        assert_eq!(show("set_space_access", &json!({"space": "wall"}), &json!({"slug": "wall"})), space("wall"));
        assert_eq!(show("write_space_page", &json!({"space": "wall"}), &json!({"fileId": "x"})), space("wall"));
        let look = show("adjust_picture", &json!({"steps": [{"op": "exposure", "stops": 0.5}]}), &json!({})).unwrap();
        assert_eq!((look.app, look.id.as_str()), ("images", r#"steps:[{"op":"exposure","stops":0.5}]"#));
        let ran = show("edit_image", &json!({}), &json!({"editor": {"tool": "background"}})).unwrap();
        assert_eq!((ran.app, ran.id.as_str()), ("images", r#"ai:{"tool":"background"}"#));
        assert_eq!(show("generate_image", &json!({}), &json!({"design": "poster"})).unwrap().id, "design:poster");
        assert_eq!(show("generate_image", &json!({}), &json!({"fileId": "f"})), None, "the reply shows it");
        assert_eq!(show("read_space", &json!({"space": "wall"}), &json!({"slug": "wall"})), None);
        assert_eq!(show("list_spaces", &json!({}), &json!({"spaces": []})), None);
        let thread = Some(Show {
            app: "messages",
            id: "t1".into(),
            action: None,
        });
        assert_eq!(show("send_message", &json!({}), &json!({"threadId": "t1"})), thread);
        assert_eq!(show("reply_message", &json!({}), &json!({"threadId": "t1"})), thread);
        assert_eq!(show("update_conversation", &json!({"action": "accept"}), &json!({"threadId": "t1"})), thread);
        assert_eq!(show("update_conversation", &json!({"action": "decline"}), &json!({"threadId": "t1"})), None);
        assert_eq!(show("read_messages", &json!({}), &json!({"threadId": "t1"})), None);
        let calendar = |id: &str| {
            Some(Show {
                app: "calendar",
                id: id.into(),
                action: None,
            })
        };
        assert_eq!(show("create_event", &json!({}), &json!({"eventId": "e1"})), calendar("e1"));
        assert_eq!(show("add_task", &json!({}), &json!({"taskId": "k1"})), calendar("k1"));
        assert_eq!(show("schedule_tasks", &json!({}), &json!({"scheduled": 2})), calendar(""));
        assert_eq!(show("plan_day", &json!({}), &json!({"saved": false})), None);
        let reviews = |id: &str| {
            Some(Show {
                app: "reviews",
                id: id.into(),
                action: None,
            })
        };
        assert_eq!(show("post_review", &json!({}), &json!({"item": "food-x"})), reviews("food-x"));
        assert_eq!(
            show("update_review", &json!({}), &json!({"item": "food-x", "status": "live"})),
            reviews("food-x")
        );
        assert_eq!(show("update_review", &json!({}), &json!({"item": "food-x", "status": "archived"})), reviews(""));
        assert_eq!(show("report_review", &json!({}), &json!({"reported": true})), None);
        let gather = |id: &str| {
            Some(Show {
                app: "gather",
                id: id.into(),
                action: None,
            })
        };
        assert_eq!(show("start_call", &json!({}), &json!({"code": "abc-def-ghj"})), gather("abc-def-ghj"));
        assert_eq!(show("meet_someone", &json!({}), &json!({"status": "waiting"})), gather(""));
        assert_eq!(show("create_artifact", &json!({}), &json!({})), None);
    }
}
