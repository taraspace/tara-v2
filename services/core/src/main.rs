#![forbid(unsafe_code)]

use std::{env, sync::Arc, time::Duration};

use tara_auth::{Auth, Jwt};
use tara_calendar::Calendar;
use tara_chat::{Chat, Limits, Live};
use tara_cloud::{Config as ServerConfig, Servers};
use tara_core::{App, account::Account, apps::Services, chat_tools::ChatTools, full_router, observe::Observer, tools::Registry};
use tara_fellows::Fellows;
use tara_gateway::{Gateway, build_providers, parse_routing};
use tara_gather::{Gather, Video};
use tara_leaderboard::Leaderboard;
use tara_messages::Messages;
use tara_notes::Notes;
use tara_people::People;
use tara_platform::Platform;
use tara_realtime::Realtime;
use tara_reviews::Reviews;
use tara_sandboxes::{Config as SandboxConfig, Sandboxes};
use tara_skills::Skills;
use tara_spaces::{Spaces, Storage};
use tara_streams::Streams;
use tokio::sync::Semaphore;
use tracing_subscriber::EnvFilter;

fn var(name: &str) -> Option<String> {
    env::var(name).ok().filter(|value| !value.is_empty())
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    // A PDF is read in a process of its own (`tara_pdf::run` starts it); it needs nothing else of the server.
    if env::args().nth(1).as_deref() == Some(tara_pdf::WORKER) {
        return Ok(tara_pdf::worker()?);
    }
    // Local development only; a server sets real variables and has neither file.
    let _ = dotenvy::from_filename(concat!(env!("CARGO_MANIFEST_DIR"), "/.env.local"));
    tracing_subscriber::fmt()
        .with_env_filter(EnvFilter::try_from_default_env().unwrap_or_else(|_| "info,tower_http=debug".into()))
        .init();

    let database_url = var("DATABASE_URL").ok_or("set DATABASE_URL")?;
    let connections = var("CORE_DB_CONNECTIONS").and_then(|value| value.parse().ok()).unwrap_or(20);
    let db = tara_db::connect(&database_url, connections).await?;
    // Only ARGUS's own database, leaving Tara's alone.
    if env::args().nth(1).as_deref() == Some("migrate-argus") {
        let url = var("ARGUS_DATABASE_URL").ok_or("set ARGUS_DATABASE_URL")?;
        tara_argus::migrate(&tara_db::connect(&url, 2).await?).await?;
        println!("argus migrations applied");
        return Ok(());
    }
    if env::args().nth(1).as_deref() == Some("migrate") {
        tara_db::migrate(&db).await?;
        println!("core migrations applied");
        // ARGUS has its own database, migrated here only when it is set.
        if let Some(url) = var("ARGUS_DATABASE_URL") {
            tara_argus::migrate(&tara_db::connect(&url, 2).await?).await?;
            println!("argus migrations applied");
        }
        return Ok(());
    }
    // `tara-core profile [turn, chat or parent id] [--last N]`: how long each part of recent replies took.
    if env::args().nth(1).as_deref() == Some("profile") {
        let args: Vec<String> = env::args().skip(2).collect();
        let last = args
            .iter()
            .position(|arg| arg == "--last")
            .and_then(|at| args.get(at + 1))
            .and_then(|n| n.parse().ok())
            .unwrap_or(10);
        let of = args.iter().find_map(|arg| arg.parse().ok());
        print!("{}", tara_chat::report(&db, of, last).await.map_err(|error| error.1)?);
        return Ok(());
    }
    // Where HQ's pages are served from. Without it HQ is off.
    let hq_origin = var("HQ_ORIGIN").map(|origin| origin.trim_end_matches('/').to_string());
    if env::args().nth(1).as_deref() == Some("hq") {
        let (Some("add-owner"), Some(email)) = (env::args().nth(2).as_deref(), env::args().nth(3)) else {
            return Err("usage: tara-core hq add-owner <email>".into());
        };
        let origin = hq_origin.ok_or("set HQ_ORIGIN")?;
        let invite = tara_hq::add_owner(&db, &origin, &email).await.map_err(|e| e.1)?;
        println!("{} is an owner.", invite.email);
        if let Some(mail) = tara_hq::Mail::new(var("RESEND_API_KEY"), var("RESEND_FROM_EMAIL"), var("RESEND_FROM_NAME")) {
            println!(
                "{}",
                if mail.invite(&invite).await {
                    "The link was also emailed to them."
                } else {
                    "The email could not be sent; use the link below."
                }
            );
        }
        println!("Register a passkey within {} minutes:\n\n  {}\n", invite.expires_in_minutes, invite.link);
        println!("Keep this link to yourself: whoever opens it first becomes this person in HQ.");
        return Ok(());
    }

    let api_key = var("CORE_API_KEY").ok_or("set CORE_API_KEY")?;
    if api_key.len() < 16 {
        return Err("CORE_API_KEY needs at least 16 characters".into());
    }
    let apps = match var("CORE_APPS_FILE") {
        Some(path) => serde_json::from_str(&std::fs::read_to_string(&path)?)?,
        None => Vec::new(),
    };
    let slots = var("CORE_MAX_CALLS").and_then(|value| value.parse().ok()).unwrap_or(256);
    let app = Arc::new(App {
        registry: Registry::new(apps)?,
        api_key: api_key.clone(),
        observer: Observer::default(),
        slots: Semaphore::new(slots),
    });

    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(180))
        // A model call that finds an open connection skips TCP and TLS: from Asia to us-east-1 that is most of a second.
        .pool_idle_timeout(Duration::from_secs(300))
        .tcp_keepalive(Duration::from_secs(30))
        .redirect(reqwest::redirect::Policy::none())
        .build()?;
    let sandbox_client = client.clone();
    let server_client = client.clone();
    let storage_client = client.clone();
    let video_client = client.clone();
    let jwks = var("AUTH_JWKS_URL").unwrap_or_else(|| "http://127.0.0.1:4871/api/auth/jwks".into());
    let auth = Auth::new(db.clone(), client.clone(), Jwt::remote(jwks));
    let routing_path = var("ROUTING_CONFIG").unwrap_or_else(|| "config/routes.json".into());
    let routing = parse_routing(&std::fs::read_to_string(&routing_path).map_err(|e| format!("cannot read {routing_path}: {e}"))?)?;
    let providers = build_providers(&routing.providers, var("PROVIDERS").as_deref(), var)?;
    let gateway = Arc::new(Gateway::new(db.clone(), auth.clone(), client, routing, providers));
    // Routes and prices live in the database; the file only adds what is new. HQ's changes are taken up here.
    gateway.sync_routes().await?;
    tracing::info!("{} models can be served", gateway.catalog().len());
    let routed = gateway.clone();
    tokio::spawn(async move {
        let mut every = tokio::time::interval(Duration::from_secs(30));
        loop {
            every.tick().await;
            if let Err(error) = routed.reload_routes().await {
                tracing::error!(%error, "could not reload the routes");
            }
        }
    });

    // Returns credit held by requests that died before settling.
    let reconciler = db.clone();
    tokio::spawn(async move {
        let mut every = tokio::time::interval(Duration::from_secs(600));
        loop {
            every.tick().await;
            match tara_wallet::refund_stale(&reconciler).await {
                Ok(0) => {}
                Ok(count) => tracing::warn!(count, "refunded stale holds"),
                Err(error) => tracing::error!(error = %error.1, "could not refund stale holds"),
            }
        }
    });

    if let Some(origin) = hq_origin {
        // A port of its own, kept off the public internet.
        let bind = var("CORE_HQ_BIND").unwrap_or_else(|| "127.0.0.1:4872".into());
        let counts = app.clone();
        let hq = tara_hq::Hq {
            db: db.clone(),
            origin,
            address_header: var("CORE_HQ_IP_HEADER"),
            tools: Arc::new(move || serde_json::to_value(counts.observer.snapshot()).unwrap_or_default()),
            mail: tara_hq::Mail::new(var("RESEND_API_KEY"), var("RESEND_FROM_EMAIL"), var("RESEND_FROM_NAME")),
        };
        let listener = tokio::net::TcpListener::bind(&bind).await?;
        tracing::info!("HQ listening on {bind}");
        tokio::spawn(async move {
            if let Err(error) = axum::serve(listener, tara_hq::router(hq)).await {
                tracing::error!(%error, "HQ stopped");
            }
        });
    }

    // Chats: replies are made here, whether or not the person who asked is still connected.
    let redis_url = var("REDIS_URL").ok_or("set REDIS_URL")?;
    let mut limits = Limits::default();
    if let Some(n) = var("CHAT_PER_ACCOUNT").and_then(|value| value.parse().ok()) {
        limits.per_account = n;
    }
    if let Some(n) = var("CHAT_PER_COPY").and_then(|value| value.parse().ok()) {
        limits.per_copy = n;
    }
    let live = Live::connect(&redis_url).await.map_err(|error| format!("cannot reach Redis: {error}"))?;
    // Sandboxes are off without E2B_API_KEY. The clean-up runs either way, to settle what is still open.
    let sandboxes = Sandboxes::new(db.clone(), auth.clone(), sandbox_client, SandboxConfig::read(var));
    if !sandboxes.available() {
        tracing::warn!("sandboxes are off: set E2B_API_KEY");
    }
    tokio::spawn(sandboxes.clone().watch());
    let secrets = tara_secrets::Secrets::new(db.clone(), auth.clone(), var);
    // Servers are off without the LIGHTSAIL_* keys: nothing is made, charged or deleted.
    let servers = Servers::new(db.clone(), server_client, ServerConfig::read(var)).with_secrets(secrets.clone());
    if !servers.available() {
        tracing::warn!("servers are off: set LIGHTSAIL_ACCESS_KEY_ID and LIGHTSAIL_SECRET_ACCESS_KEY");
    }
    tokio::spawn(servers.clone().watch());
    // Takes back what is left of promotion credit once its time ends.
    tokio::spawn(tara_promotions::watch(db.clone()));
    tokio::spawn(tara_chat::genius_watch(db.clone()));
    // Without storage, Spaces work but take no files.
    let storage = Storage::read(storage_client, var);
    if matches!(storage, Storage::Off) {
        tracing::warn!("Spaces take no files: set SPACES_R2_* or SPACES_DIR");
    }
    // Streaming needs the video server and R2 (the video server writes the recording there itself).
    let streams = Streams::new(db.clone(), storage.clone()).with_video(tara_streams::Video::read(reqwest::Client::new(), var));
    // Every copy of the core has the same key, so each accepts the file addresses the others signed.
    let spaces = Spaces::new(db.clone(), auth.clone(), storage.clone(), format!("space-files:{}", app.api_key).as_bytes());
    // Pings between members go through Redis; if it is down screens reload when looked at, and nothing is pushed.
    let live_updates = Realtime::connect(&var("REDIS_URL").ok_or("set REDIS_URL")?).await;
    let (people, messages) = (People::new(db.clone()), Messages::new(db.clone()).with_live(live_updates.clone()));
    let calendar = Calendar::new(db.clone()).with_live(live_updates.clone());
    let reviews = Reviews::new(db.clone());
    // Without the LiveKit variables codes and the queue work, but no call can be joined.
    let video = Video::read(video_client, var);
    if video.is_none() {
        tracing::warn!("calls are off: set LIVEKIT_URL, LIVEKIT_API_KEY and LIVEKIT_API_SECRET");
    }
    let gather = Gather::new(db.clone()).with_video(video);
    // The day's matching round, and closing proposals nobody answered. One copy of the core does each day's.
    let rounds = gather.clone();
    tokio::spawn(async move {
        let mut every = tokio::time::interval(std::time::Duration::from_secs(15 * 60));
        loop {
            every.tick().await;
            match rounds.tick().await {
                Ok(Some(round)) => tracing::info!(proposed = round.proposed, candidates = round.candidates, "matching round"),
                Ok(None) => {}
                Err(error) => tracing::error!(error = %error.1, "the matching round failed"),
            }
        }
    });
    let notes = Notes::new(db.clone());
    let factory_core_url = var("FACTORY_CORE_URL").unwrap_or_else(|| format!("http://{}", var("CORE_BIND").unwrap_or_else(|| "127.0.0.1:4870".into())));
    let factory = tara_factory::Factory::new(db.clone(), &app.api_key, factory_core_url);
    tokio::spawn(factory.clone().watch());
    let fellows = Fellows::new(db.clone(), var("FELLOWS_MODEL").unwrap_or_else(|| tara_fellows::DEFAULT_MODEL.into()))
        .with_served({
            let gateway = gateway.clone();
            move |model| gateway.models().iter().any(|served| served["id"] == model)
        })
        .with_live(live_updates.clone())
        .with_teams(tara_teams::Open::from_env());
    tokio::spawn(fellows.clone().watch());
    let skills = Skills::new(db.clone());
    let brain = tara_brain::Brain::new(db.clone());
    // The interpreter hears and translates through Tara Gateway on the member's credit; `INTERPRETER_MODEL` may name another route.
    let interpreter = tara_interpreter::Interpreter::new(db.clone(), gateway.clone(), var("INTERPRETER_MODEL")).with_auth(auth.clone());
    // Unslop: short vertical videos made by `ffmpeg` (FFMPEG_BIN), kept in Spaces storage and judged by a model on the uploader's credit.
    let unslop = tara_unslop::Unslop::new(
        db.clone(),
        gateway.clone(),
        storage.clone(),
        spaces.clone(),
        var("FFMPEG_BIN").map(Into::into),
        var("UNSLOP_MODEL"),
    )
    .with_auth(auth.clone())
    .with_secret(format!("unslop-links:{api_key}").into_bytes());
    let ads = tara_ads::Ads::new(db.clone()).with_auth(auth.clone());
    // The `tarafold` program (TARAFOLD_BIN) does the work; without it the app is off and not listed.
    let tarafold = tara_tarafold::Tarafold::new(db.clone(), var("TARAFOLD_BIN").map(|path| tara_tarafold::program(path.into())));
    tokio::spawn(tarafold.clone().work());
    // Designs are kept in the person's own files; the pictures they show and the files they become are in Spaces.
    let design = tara_design::Design::new(db.clone(), Some(spaces.clone()));
    // LSI is the one app with its own database: `LSI_DATABASE_URL`, a separate Neon project. It is never migrated from here.
    let lsi = match var("LSI_DATABASE_URL") {
        Some(url) => Some(
            tara_db::connect(&url, 5)
                .await
                .map_err(|error| format!("cannot reach the LSI database: {error}"))?,
        ),
        None => {
            tracing::warn!("LSI is off: set LSI_DATABASE_URL");
            None
        }
    };
    let lsi = tara_lsi::Lsi::new(lsi);
    // ARGUS has its own database too (`ARGUS_DATABASE_URL`), migrated by `tara-core migrate`. Without it the app is listed, and off.
    let argus_db = match var("ARGUS_DATABASE_URL") {
        Some(url) => Some(
            tara_db::connect(&url, 5)
                .await
                .map_err(|error| format!("cannot reach the ARGUS database: {error}"))?,
        ),
        None => {
            tracing::warn!("ARGUS is off: set ARGUS_DATABASE_URL");
            None
        }
    };
    let argus = tara_argus::Argus::new(argus_db, storage.clone(), gateway.clone(), var("ARGUS_MODEL")).with_auth(auth.clone());
    tokio::spawn(argus.clone().work());
    // The deep audit (ten screenshots, speed, a model's review, $10 of the member's credit) needs FIRECRAWL_API_KEY and file storage; PAGESPEED_API_KEY only lifts Google's limit.
    let audit = tara_audit::Audit::new(db.clone(), &app.api_key).with_deep(tara_audit::Deep {
        gateway: gateway.clone(),
        firecrawl: var("FIRECRAWL_API_KEY"),
        pagespeed: var("PAGESPEED_API_KEY"),
        model: var("AUDIT_MODEL").unwrap_or_else(|| "muse-spark-1.3".into()),
        client: reqwest::Client::new(),
        storage: storage.clone(),
    });
    let nexteditor = tara_nexteditor::Nexteditor::new(var("NEXTEDITOR_BASE"));
    let distributors = tara_distributors::Distributors::new(db.clone());
    let platform = Platform::new(db.clone(), reqwest::Client::new(), auth.clone(), gateway.clone());
    platform.start();
    let connectors = tara_connectors::Connectors::new(db.clone(), auth.clone(), var);
    let leaderboard = Leaderboard::new(db.clone());
    let deployments = tara_deployments::Deployments::new(db.clone(), servers.clone(), secrets.clone());
    let markets = tara_markets::Markets::new(db.clone(), reqwest::Client::new(), var);
    markets.start();
    let projects = tara_projects::Projects::new(db.clone());
    let tipitaka = tara_tipitaka::Tipitaka::new(var);
    let myanmar = tara_myanmar::Myanmar::new(var);
    // Code projects run on sandboxes and keep snapshots in the same storage as Spaces, under `code/`.
    let code = tara_code::Code::new(db.clone(), sandboxes.clone(), storage.clone(), connectors.clone(), secrets.clone()).with_deployments(deployments.clone());
    let chat = Chat::new(
        db.clone(),
        auth.clone(),
        gateway.clone(),
        live,
        Arc::new(ChatTools {
            app: app.clone(),
            gateway: gateway.clone(),
            db: db.clone(),
            sandboxes: sandboxes.clone(),
            spaces: spaces.clone(),
            attachments: tara_attachments::Attachments::new(db.clone(), auth.clone(), storage.clone()),
            bulk: tara_bulk::Bulk::new(
                gateway.clone(),
                spaces.clone(),
                tara_attachments::Attachments::new(db.clone(), auth.clone(), storage.clone()),
            ),
            mcp: tara_mcp::Mcp::new(db.clone(), auth.clone(), var),
            servers: servers.clone(),
            people: people.clone(),
            messages: messages.clone(),
            calendar: calendar.clone(),
            reviews: reviews.clone(),
            gather: gather.clone(),
            leaderboard: leaderboard.clone(),
            markets: markets.clone(),
            tipitaka: tipitaka.clone(),
            myanmar: myanmar.clone(),
            projects: projects.clone(),
            notes: notes.clone(),
            factory: factory.clone(),
            fellows: fellows.clone(),
            skills: skills.clone(),
            design: design.clone(),
            interpreter: interpreter.clone(),
            unslop: unslop.clone(),
            ads: ads.clone(),
            argus: argus.clone(),
            lsi: lsi.clone(),
            nexteditor: nexteditor.clone(),
            astrology: tara_astrology::Astrology,
            code: code.clone(),
            platform: platform.clone(),
            connectors: connectors.clone(),
            secrets: secrets.clone(),
            auth: auth.clone(),
        }),
        limits,
    )
    .with_realtime(live_updates.clone());
    tokio::spawn(tara_chat::brain_watch(chat.clone()));
    let worker = tokio::spawn(tara_chat::work(chat.clone()));
    let models = gateway.clone();

    let address = var("CORE_BIND").unwrap_or_else(|| "127.0.0.1:4870".into());
    let listener = tokio::net::TcpListener::bind(&address).await?;
    tracing::info!("core listening on {address}");
    let stopping = chat.clone();
    axum::serve(
        listener,
        full_router(
            app,
            Account { db, auth },
            gateway,
            chat,
            sandboxes,
            Services {
                gateway: models,
                spaces,
                deployments,
                servers,
                people,
                messages,
                calendar,
                reviews,
                gather,
                streams,
                leaderboard,
                markets,
                tipitaka,
                myanmar,
                projects,
                notes,
                factory,
                fellows,
                skills,
                brain,
                interpreter,
                unslop,
                ads,
                tarafold,
                design,
                lsi,
                argus,
                audit,
                code,
                nexteditor,
                astrology: tara_astrology::Astrology,
                distributors,
                platform,
                connectors,
                secrets,
                live: live_updates,
            },
            // Where people and other agents reach the site: MCP tokens are issued for `{this}/mcp`.
            storage,
            var("WEB_ORIGIN").unwrap_or_else(|| "http://localhost:3000".into()),
        ),
    )
    .with_graceful_shutdown(async move {
        stop_signal().await;
        stopping.shut_down();
    })
    .await?;
    worker.await?;
    Ok(())
}

/// Ctrl+C, or the SIGTERM a deploy sends.
async fn stop_signal() {
    #[cfg(unix)]
    {
        let mut term = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()).expect("can listen for SIGTERM");
        tokio::select! {
            _ = tokio::signal::ctrl_c() => {}
            _ = term.recv() => {}
        }
    }
    #[cfg(not(unix))]
    let _ = tokio::signal::ctrl_c().await;
}
