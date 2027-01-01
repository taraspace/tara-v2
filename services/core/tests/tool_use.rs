//! How well Tara finds and gets her tools, measured over the real catalog. `CASES` holds what she really searched for (from
//! saved chats), everyday tasks in English, Burmese and Thai, and things no tool does. Run with `--nocapture` for the table.
use std::sync::Arc;

use serde_json::{Value, json};
use sqlx::PgPool;
use tara_auth::{Algorithm, Auth, DecodingKey, Jwt};
use tara_chat::{Kit, ToolSpec, Tools, tool_catalog};
use tara_cloud::{Config, Servers};
use tara_core::{App, chat_tools::ChatTools, observe::Observer, tools::Registry};
use tara_gateway::{Gateway, build_providers, parse_routing};
use tara_platform::Platform;
use tara_spaces::{Spaces, Storage};
use tokio::sync::Semaphore;

fn sealed(name: &str) -> Option<String> {
    match name {
        "CONNECTORS_KEY" => Some(format!("{}=", "A".repeat(43))),
        "MCP_CUSTOM" => Some("1".into()),
        _ => None,
    }
}

/// Tara's tools with every service this repo can switch on without a network, so the list is the one people get.
async fn tools() -> ChatTools {
    let db = PgPool::connect_lazy("postgres://nobody@127.0.0.1:1/none").unwrap();
    let folder = || Storage::Folder(std::env::temp_dir());
    let client = reqwest::Client::new();
    let auth = Auth::new(
        db.clone(),
        client.clone(),
        Jwt::fixed("test", Algorithm::HS256, DecodingKey::from_secret(b"test-only-secret-test-only-secret")),
    );
    let app = Arc::new(App {
        registry: Registry::new(Vec::new()).unwrap(),
        api_key: "development-key-123".into(),
        observer: Observer::default(),
        slots: Semaphore::new(4),
    });
    let routing = parse_routing(include_str!("../../../config/routes.json")).unwrap();
    let providers = build_providers(&routing.providers, None, |name| {
        if name == "BULK_BASE_URL" {
            return Some("http://127.0.0.1:1/v1".into());
        }
        (!name.ends_with("_BASE_URL") && !name.ends_with("_REGION")).then(|| "provider-key".into())
    })
    .unwrap();
    let gateway = Arc::new(Gateway::new(db.clone(), auth.clone(), client.clone(), routing, providers));
    let connectors = tara_connectors::Connectors::new(db.clone(), auth.clone(), sealed);
    let secrets = tara_secrets::Secrets::new(db.clone(), auth.clone(), |_| None);
    let servers = Servers::new(
        db.clone(),
        client.clone(),
        Config::read(|name| name.starts_with("LIGHTSAIL_").then(|| "http://127.0.0.1:1".into())),
    );
    let sandboxes = tara_sandboxes::Sandboxes::new(
        db.clone(),
        auth.clone(),
        client.clone(),
        tara_sandboxes::Config::read(|name| (name == "E2B_API_KEY").then(|| "key".into())),
    );
    let spaces = Spaces::new(db.clone(), auth.clone(), folder(), b"file addresses");
    ChatTools {
        app,
        gateway: gateway.clone(),
        db: db.clone(),
        sandboxes: sandboxes.clone(),
        spaces: spaces.clone(),
        attachments: tara_attachments::Attachments::new(db.clone(), auth.clone(), folder()),
        bulk: tara_bulk::Bulk::new(
            gateway.clone(),
            spaces.clone(),
            tara_attachments::Attachments::new(db.clone(), auth.clone(), folder()),
        ),
        mcp: tara_mcp::Mcp::new(db.clone(), auth.clone(), sealed),
        servers,
        people: tara_people::People::new(db.clone()),
        messages: tara_messages::Messages::new(db.clone()),
        calendar: tara_calendar::Calendar::new(db.clone()),
        reviews: tara_reviews::Reviews::new(db.clone()),
        gather: tara_gather::Gather::new(db.clone()),
        leaderboard: tara_leaderboard::Leaderboard::new(db.clone()),
        markets: tara_markets::Markets::new(db.clone(), client.clone(), |_| None),
        tipitaka: tara_tipitaka::Tipitaka::new(|_| Some("postgres://nobody@127.0.0.1:1/none".into())),
        myanmar: tara_myanmar::Myanmar::new(|_| Some("http://127.0.0.1:1".into())),
        projects: tara_projects::Projects::without_looking(db.clone()),
        notes: tara_notes::Notes::new(db.clone()),
        factory: tara_factory::Factory::new(db.clone(), "test", "http://127.0.0.1:1"),
        fellows: tara_fellows::Fellows::new(db.clone(), "test"),
        skills: tara_skills::Skills::new(db.clone()),
        design: tara_design::Design::new(db.clone(), None),
        interpreter: tara_interpreter::Interpreter::new(db.clone(), gateway.clone(), None),
        unslop: tara_unslop::Unslop::new(db.clone(), gateway.clone(), folder(), spaces, None, None),
        ads: tara_ads::Ads::new(db.clone()),
        argus: tara_argus::Argus::new(None, folder(), gateway.clone(), None),
        lsi: tara_lsi::Lsi::new(None),
        nexteditor: tara_nexteditor::Nexteditor::new(None),
        astrology: tara_astrology::Astrology,
        code: tara_code::Code::new(db.clone(), sandboxes, folder(), connectors.clone(), secrets.clone()),
        platform: Platform::new(db.clone(), client, auth.clone(), gateway),
        connectors,
        secrets,
        auth,
    }
}

/// What was searched for, and the tools that do it: any one of them is a hit. None: nothing does it, and saying so is the
/// right answer.
const CASES: &[(&str, &[&str])] = &[
    // Real searches.
    ("tipitaka_read read tipitaka section", &["tipitaka_read"]),
    ("tipitaka search and read suttas", &["tipitaka_search", "tipitaka_read"]),
    ("tipitaka search pali canon", &["tipitaka_search"]),
    ("which YBS bus goes from Hledan to Sule", &["yangon_bus_route"]),
    ("stops of bus 36 in Yangon", &["yangon_bus_line", "yangon_bus_stops"]),
    ("Burmese proverb meaning", &["myanmar_library"]),
    ("ဘတ်စ်ကား လမ်းကြောင်း", &["yangon_bus_route"]),
    ("connector tools for Notion, list connected services", &["connector_tools", "list_connectors"]),
    ("connector tools available services", &["connector_tools", "list_connectors"]),
    ("reviews search entities read", &["search_entities", "search_reviews"]),
    ("mcp tools list servers read call", &["mcp_servers", "mcp_tools"]),
    ("start sandbox run shell commands stop sandbox for web investigation", &["start_sandbox"]),
    (
        "HTTP fetch website URL inspect web page files download terminal shell command",
        &["run_command"],
    ),
    ("start sandbox create new sandbox environment", &["start_sandbox"]),
    (
        "start a sandbox terminal run commands HTTP requests inspect web target save output",
        &["start_sandbox", "run_command"],
    ),
    ("edit video file trim join music captions ffmpeg", &["edit_video_file"]),
    ("narrate voiceover words in my voice sound for video", &["narrate"]),
    ("copy move file from one Space to another", &["copy_space_file"]),
    ("Spaces files move copy delete list files in a space", &["copy_space_file"]),
    ("move file between spaces copy file to space", &["copy_space_file"]),
    ("file manager rename delete move copy storage", &["copy_space_file"]),
    ("copy file duplicate between Spaces storage", &["copy_space_file"]),
    ("add existing file to a Space attach file to space", &["copy_space_file"]),
    ("generate image into a space", &["generate_image"]),
    ("edit video join clips audio", &["edit_video_file"]),
    ("narrate text to speech voice", &["narrate"]),
    ("make video from picture animate image", &["edit_video_file"]),
    ("blender 3d model render", &["edit_video_file"]),
    // Everyday tasks.
    ("send a message to a friend", &["send_message"]),
    ("add an event to my calendar", &["create_event"]),
    ("remind me tomorrow", &["add_task", "create_event"]),
    ("what is on my schedule today", &["plan_day", "list_calendar", "list_tasks"]),
    ("bitcoin price", &["market_prices", "market_coin"]),
    ("run python code", &["run_command", "start_sandbox"]),
    ("tarafold formula from numbers", &["run_command", "start_sandbox"]),
    ("install packages and run tests", &["run_command", "start_sandbox"]),
    ("new code project", &["create_code_project"]),
    ("deploy a server", &["create_server"]),
    ("translate to Thai", &["interpreter_translate_text"]),
    ("write a review", &["post_review", "save_draft"]),
    ("start a call", &["start_call", "meet_someone"]),
    ("schedule a daily job for my fellow", &["add_fellow_task"]),
    ("find research findings", &["lsi_search"]),
    ("make a logo", &["create_design", "generate_image"]),
    ("crop my photo", &["edit_picture_file"]),
    ("delete a file from sandbox or read its log", &["run_command", "read_sandbox_file"]),
    // Burmese and Thai.
    ("ဗီဒီယို ဖြတ်", &["edit_video_file"]),
    ("ပုံ ဆွဲပေး", &["generate_image", "create_design"]),
    ("ပြက္ခဒိန် ထည့်", &["create_event"]),
    ("ဘာသာပြန်", &["interpreter_translate_text"]),
    ("မက်ဆေ့ ပို့", &["send_message"]),
    ("ตัดวิดีโอ", &["edit_video_file"]),
    ("สร้างรูปภาพ", &["generate_image", "create_design"]),
    ("เพิ่มนัดในปฏิทิน", &["create_event"]),
    ("แปลภาษา", &["interpreter_translate_text"]),
    ("ส่งข้อความ", &["send_message"]),
    ("classify thousands of rows in a csv", &["bulk_run", "bulk_sample"]),
    ("extract fields from customer messages in bulk", &["bulk_run", "bulk_sample"]),
    ("etl pipeline from postgres", &["bulk_run", "bulk_sample"]),
    // Nothing does these.
    ("shop perfume products for sale", &[]),
    ("perfume fragrance scent cologne", &[]),
    ("order food delivery", &[]),
    ("book a flight", &[]),
    ("print a document on my printer", &[]),
    ("turn on the lights at home", &[]),
    ("bank transfer money", &[]),
    ("repair my car engine", &[]),
];

/// Written before the search was changed and not used to tune it.
const HELD_BACK: &[(&str, &[&str])] = &[
    ("turn this csv into a chart with pandas", &["run_command", "start_sandbox"]),
    ("add subtitles to my clip", &["edit_video_file", "narrate"]),
    ("make a youtube short", &["edit_video_file", "narrate"]),
    ("rename a file", &["copy_space_file"]),
    ("compare two csv files", &["show_table"]),
    ("show the difference between two tables", &["show_table"]),
    ("put this photo in another space", &["copy_space_file"]),
    ("remove the background noise and trim the audio", &["edit_video_file"]),
    ("resize a picture", &["edit_picture_file", "edit_image", "adjust_picture"]),
    ("tell Koko I will be late", &["send_message"]),
    ("reply to a message", &["reply_message"]),
    (
        "cancel my meeting tomorrow",
        &["update_event", "answer_event", "answer_meeting", "stop_meeting"],
    ),
    ("ethereum chart last month", &["market_chart", "market_ohlc", "market_history"]),
    ("commit and open a pull request", &["commit_code_project", "open_code_pull_request"]),
    ("search github issues", &["connector_tools", "connector_read"]),
    ("restart my VPS", &["power_server"]),
    ("send an email from my domain", &["email_send"]),
    ("read a buddhist scripture in pali", &["tipitaka_read", "tipitaka_search"]),
    ("speak this text aloud", &["narrate"]),
    ("hire an AI worker that posts daily", &["create_fellow", "add_fellow_task"]),
    ("create a postgres database", &["databases_create"]),
    ("store an api key safely", &["ask_for_secret", "list_secrets"]),
    ("ဖိုင် ရွှေ့", &["copy_space_file"]),
    ("ကုဒ် run", &["run_command", "start_sandbox"]),
    ("ราคาบิทคอยน์", &["market_prices"]),
    ("แก้ไขรูป", &["edit_picture_file", "edit_image", "adjust_picture"]),
    ("buy concert tickets", &[]),
    ("call a taxi", &[]),
    ("pay my electricity bill", &[]),
    ("measure my heart rate", &[]),
];

#[derive(Default, Debug)]
struct Score {
    first: usize,
    found: usize,
    /// One `load_tools` call with these words puts a right tool in Tara's list.
    one_step: usize,
    real: usize,
    refused: usize,
    none: usize,
}

fn names(result: &Value) -> Vec<String> {
    result["matches"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|card| Some(card["name"].as_str()?.to_owned()))
        .collect()
}

fn measure(catalog: &[ToolSpec], kits: &[Kit], cases: &[(&str, &[&str])]) -> Score {
    let mut score = Score::default();
    for (query, wanted) in cases {
        let result = tool_catalog::search_result(catalog, kits, &[], &[], &json!({"query": query}), true).unwrap();
        let got = names(&result);
        let at = got.iter().position(|name| wanted.contains(&name.as_str()));
        if wanted.is_empty() {
            score.none += 1;
            score.refused += usize::from(got.is_empty());
        } else {
            score.real += 1;
            if let Ok(loaded) = tool_catalog::load_result(catalog, kits, &[], &[], "x", &json!({"need": query}), true) {
                let loaded = loaded["loaded"].as_array().unwrap();
                score.one_step += usize::from(loaded.iter().any(|name| wanted.iter().any(|tool| name == tool)));
            }
            score.first += usize::from(at == Some(0));
            score.found += usize::from(at.is_some());
        }
        println!(
            "{:>4}  {query}  ->  {}",
            if wanted.is_empty() {
                if got.is_empty() { "ok".into() } else { "NO".to_owned() }
            } else {
                at.map_or("MISS".into(), |at| (at + 1).to_string())
            },
            got.join(", ")
        );
    }
    println!("{score:?}, {} tools", catalog.len());
    score
}

#[tokio::test]
async fn tools_are_found() {
    // SAFETY: the only test of this file, before it starts anything that reads the environment.
    unsafe { std::env::set_var("FFMPEG_BIN", "ffmpeg") };
    let tools = tools().await;
    let (catalog, kits) = (tools.list(), tools.kits());
    for tool in &catalog {
        let of: Vec<&str> = kits.iter().filter(|kit| kit.names.contains(&tool.name)).map(|kit| kit.name).collect();
        // Always offered, so in no kit.
        let alone = ["open_app", "close_app", "web_search"].contains(&tool.name.as_str());
        assert_eq!(of.len(), usize::from(!alone), "{} is in the kits {of:?}: put it in one, in kits.rs", tool.name);
    }
    let mut areas: std::collections::BTreeMap<&str, Vec<&str>> = Default::default();
    for tool in &catalog {
        areas.entry(&tool.area).or_default().push(&tool.name);
    }
    for (area, names) in areas {
        println!("{area} ({}): {}", names.len(), names.join(" "));
    }
    // Every step of every chat pays for this much before anyone has said a word. Something bigger belongs in a kit, or in its guide.
    let pinned = tools.pinned().unwrap();
    let sent: usize = catalog
        .iter()
        .filter(|tool| pinned.contains(&tool.name))
        .map(|tool| tool.name.len() + tool.description.len() + tool.input_schema.to_string().len())
        .sum();
    // How Tara talks (`voice.rs`) comes first and has a budget of its own: it cannot wait in a kit.
    let brief = tools.brief().unwrap();
    let voice = brief.find("You are Tara, working inside Taraspace.").expect("the brief after the voice");
    let brief = brief.len() - voice;
    println!("always sent: {sent} bytes of tools, {voice} of voice, {brief} of brief");
    assert!(
        sent < 6_000 && voice < 4_000 && brief < 6_000,
        "{sent} bytes of tools, {voice} of voice, {brief} of brief"
    );
    // A guide is told with its kit, so it names no kit's guide twice and each has one that exists.
    for kit in &kits {
        assert!(kit.guide.is_empty() || !tools.brief().unwrap().contains(kit.guide), "{}", kit.name);
    }
    for (name, told) in [
        ("sandbox", "tarafold"),
        ("messages", "find_people"),
        ("research", "lsi_novelty"),
        ("video", "see_video"),
        ("data", "bulk_sample"),
    ] {
        assert!(kits.iter().find(|kit| kit.name == name).unwrap().guide.contains(told), "{name}");
    }
    let tuned = measure(&catalog, &kits, CASES);
    println!("held back:");
    let held = measure(&catalog, &kits, HELD_BACK);
    // Before kits it was 30 of 50 and 10 of 24, two steps each, and 1 of 12 honest refusals. A change that loses ground fails here.
    assert!(tuned.found >= 48 && tuned.one_step >= 48 && tuned.refused >= 7, "{tuned:?}");
    assert!(held.found >= 21 && held.one_step >= 21 && held.refused >= 3, "{held:?}");
}

#[tokio::test]
async fn a_long_command_in_the_background_is_waited_for_where_it_runs() {
    use tara_chat::Tools;
    let tools = tools().await;
    let given = json!({"sandboxId": "s", "command": "make"});
    // What is offered as slow is a real tool.
    for name in [
        "run_command",
        "check_command",
        "connector_act",
        "connector_read",
        "mcp_call",
        "mcp_read",
        "bulk_run",
    ] {
        assert!(tools.slow(name) && tools.list().iter().any(|tool| tool.name == name), "{name}");
    }
    assert!(!tools.slow("send_message"));
    let (name, next) = tools.rest("run_command", &given, &json!({"running": true, "job": "t-c"})).unwrap();
    assert_eq!(
        (name.as_str(), &next["job"], &next["sandboxId"], &next["stop"]),
        ("check_command", &json!("t-c"), &json!("s"), &json!(false))
    );
    assert!(tools.rest("run_command", &given, &json!({"exitCode": 0})).is_none(), "it has ended");
    assert!(
        tools.rest("connector_act", &given, &json!({"running": true, "job": "x"})).is_none(),
        "words of another service"
    );
    let (name, stop) = tools.stopping("run_command", &given, "t:c").unwrap();
    assert_eq!((name.as_str(), &stop["job"], &stop["stop"]), ("check_command", &json!("t-c"), &json!(true)));
    // Only what joins its own work may be made again after a crash.
    let colab = |id: &str| json!({"connector": "colab", "tool": "execute_code", "arguments": {"executionId": id}});
    assert!(tools.again("run_command", &given) && tools.again("connector_act", &colab("e1")));
    assert!(!tools.again("connector_act", &colab("")) && !tools.again("connector_act", &json!({"connector": "github", "tool": "create_issue"})));
    assert!(!tools.again("run_on_server", &given));
}
