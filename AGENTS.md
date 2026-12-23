# Tara v2: guide for agents

Read this, `RULE.md` and `docs/plan.md` before the first change. **`RULE.md` is how every change travels**
(branch, check, pull request, merge, delete). Agents follow it and tell the person what comes next.

## Docs site is scratch — do not trust it

The public docs (`apps/web/content/docs/`, served at `/docs`) are **not accurate**. They are still being
written: scratch pages sketched from product ideas, structure experiments, and drafts that have not been
checked against the code. Do not read them as a source of truth, do not copy facts, limits, prices, or
behaviour from them into code, tests, or other docs, and do not "fix" code to match them. The code in
`crates/`, `services/`, `apps/`, and `packages/` is the truth; `docs/plan.md` and this file describe
intent. The docs will be rewritten and verified against the code over time — until a page has been
checked that way, treat everything under `/docs` as a placeholder.

## Green before push

Every CI run costs money and time, and a red run is one nobody can build on. So **a branch is pushed only when
everything CI will run on it already passes on this machine**, and a PR is green on its first run.

1. Run `scripts/check.sh` (`bun run check`): it runs what CI will run for what changed against `origin/main` and
   stops at the first failure. Fix what fails; never push to "see what CI says", and never re-run a red job hoping it
   passes. The pre-push hook (`.githooks/pre-push`, turned on by `bun install`, or `git config core.hooksPath
   .githooks`) runs it on every push; `--no-verify` only when the user says so.
2. Review the PR yourself before opening it: read the whole diff as a reviewer would (stray files, debug output,
   unrelated changes, a migration that breaks the code before it, a route with no refusal test), and fill in the
   PR template's checklist truthfully. A PR from someone else is reviewed against the same list before it is merged.
3. Push once, open the PR, and confirm its checks are green before saying it is done.
4. If CI fails anyway, find why it differed from your machine and fix that cause (a missing local check, an unpinned
   version), not just the one line.

What CI runs, and the local command for it:

| You touched | CI runs | Run here first |
|---|---|---|
| `apps/`, `packages/`, `services/api` | `web`, `web-build`, `apps-build` | `bun run lint`, `bun run typecheck`, `bun run test`, `bun run build` |
| `crates/`, `services/core`, `Cargo.lock` | `core-lint`, `core-test` | `cargo fmt --all --check`, `cargo clippy --all-targets --locked -- -D warnings`, `cargo test` (with `TEST_DATABASE_URL` and `TEST_REDIS_URL` for the DB tests) |
| an engine folder (`pentool/`, `tarafold/`, `taraference/`, `taralab/`, `ringos/`) | that engine's workflow | `scripts/check-engines.sh` (only the engines changed against `origin/main`; name them to pick) |
| `.github/workflows/rust-engine.yml` or `rust-toolchain.toml` | every engine's workflow | `scripts/check-engines.sh` (it checks all five then) |
| anything | `security` (secret scan) | never commit a secret; `.env*` files stay out |

Rust is pinned in `rust-toolchain.toml` (CI and every machine use the same one). A new Rust brings new lints, so
it is moved only on purpose, in its own PR, after every check above passes on it. Each engine keeps its own
`rustfmt.toml`; the root's `max_width = 160` is for our crates only. Touch shared workflow files only when needed:
a change there runs every engine's checks.
CI runs the engines on Ubuntu, so a crate that needs a Linux system library gets it through the `apt` input in its engine workflow, and this Windows machine cannot catch a missing one: when adding such a dependency, add the package there too.

## Never wait on a deploy

**Always check, never wait.** Every deploy and CI run is still checked and its result reported, but **only in the
background**: no `sleep`, no watch command that holds the reply, no polling loop. Start the check as a background
command, carry on with the next piece of work or end the turn, and report the result when it arrives. Until then say
"not deployed yet" or "checks still running"; never say either passed before it has.

## Build server is throwaway

Cargo on the 16-thread dev laptop freezes it, so the full check may run on a rented machine instead. It is **only
for a run, never kept**: create it (DigitalOcean `doctl`, `s-8vcpu-16gb-amd` in `sgp1`, Ubuntu 24.04, name
`tara-build`, tag `tara-build`) when the person asks, send the branch with `git bundle` (no push needed; CI does not
run on a branch push, only on `main` and pull requests), run `scripts/check.sh` there in the background, and
**delete the machine as soon as the check is done** (`doctl compute droplet delete tara-build --force`), then
confirm `doctl compute droplet list` is empty. A machine left running bills by the hour; say so if one is found. Never
copy `.env*` files or real keys to it; its database tests use a throwaway Postgres on the machine itself, never Neon
or production. Use no AWS for this (the person said so). The person uses it only now and then.

## Layout

`apps/web` (Next.js, screens only), `apps/hq` (staff screens, its own deployment, see `docs/hq.md`), `apps/cli` (CLI and TUI), `packages/ui` (`@tara/ui`: tokens, primitives, brand and the chat's drawing, shared by web and desktop), `apps/desktop` (Tauri, see Desktop; its Rust shell is its own
Cargo workspace), `services/api` (Better Auth and booking, TypeScript), `services/core` (the Rust server),
`packages/sdk` (the client every app uses), `pentool/`, `tarafold/`, `taraference/` and `ringos/` and `taralab/` (engines copied in from their own repos, `pentoolgg` at `f38511c`,
`tarafold` at `4939fc6`, `taraference` at `b110b0c` and `ringos` at `fd86aad`; `taralab` has no recorded commit (Elastic-2.0, its own notes in `taralab/AGENTS.md`): each its own Cargo workspace with its own CI, `pentool.yml`,
`tarafold.yml`, `taraference.yml`, `ringos.yml` and `taralab.yml` over the shared `rust-engine.yml`, run only when its folder changes, while
`ci.yml` skips such pushes; `crates/design` and `crates/tarafold` still call the first two as programs, `PENTOOL_BIN`
and `TARAFOLD_BIN`; taraference, the CUDA and wgpu inference engine `tarafer`, is not called by the core yet and its CI
runs only the GGUF reader's tests, since the engines need a GPU; `taraference/crates/web` builds it for browsers, header and tokenizer anywhere and Qwen2 text on WebGPU, see `taraference/web/wasm/README.md`; RingOS's kernel builds only for UEFI, so its CI lints and tests the rest), `config/routes.json` (providers, and the first routes and prices; the database holds them after that).
`ml/` is the **ML lab** (Python; see ML lab below). `tarac/` is **Tarac**, Tara's C-native training stack (see Tarac below; plain C11, its own `build.sh`, not in the Bun or Cargo workspaces).
`doorway/` is **Tara Doorway** (brought in from `localtoprod` with its history): reach your own computer from a browser, with a terminal, files and the screen, end-to-end encrypted. `doorway/agent` is a Rust program on the computer (its own Cargo workspace) and `doorway/web` a Bun relay and page. It still runs on its own relay; moving the relay into the core, an Orbit screen and Tara's use of it are not built yet. The labels `localtoprod/v1` and `localtoprod-update-v1`, the releases it updates from and its settings folder keep the old name so installed agents keep working.

The core is split into crates, one job each: `crates/db` (connection, `core` migrations, errors), `crates/auth`
(who is calling: sign-in tokens and API keys), `crates/wallet` (the only code that writes credit),
`crates/gateway` (model calls and their billing), `crates/chat` (chats and the jobs that make replies), `crates/artifacts` (the small apps people and Tara make), `crates/sandboxes` (Linux machines that run code, billed by the second), `crates/spaces` (places that hold files behind a door), `crates/attachments` (big files attached to a message), `crates/people` (profiles, finding members, blocks), `crates/messages` (conversations between members), `crates/calendar` (events, invitations, tasks), `crates/reviews` (what members wrote about places and things), `crates/gather` (calls, and meeting someone now), `crates/notes` (a person's own written pages), `crates/mcp` (MCP servers a member adds themselves), `crates/audit` (the site audit), `crates/leaderboard` (who does the most), `crates/video` (video editing with ffmpeg), `crates/foryou` (For You: the task-shaped bundle of tools, context and skills an agent or person sees, `docs/foryou.md`; contract only so far), `crates/cloud` (what is rented from a cloud provider and sold on: Servers), `crates/deployments` (Tara Deployment: one-click open-source apps on a person's Server), `crates/hq` (staff, roles, audit log), `services/core` (server, tools, account routes). A new area
gets its own crate when it exists, not before.

The direction is one public API in the Rust core, with TypeScript kept only for Better Auth. So a product feature
goes in its own crate in the core, never in `services/api` or a web route; booking, which is still in `services/api`,
is to move. Apps are screens.
Next.js here is version 16: read `node_modules/next/dist/docs/` before routing or data work.

## Android (LinguaLocal)

`apps/android` is the LinguaLocal Android app (Kotlin, Jetpack Compose; live interpreter for Thai, English and Burmese),
copied in from `Documents/lingualocal` at `203ea2e`, **as it was**: it still talks to Firebase AI Logic (Gemini), not the
core, and runs Silero VAD, CAM++ speaker and language-ID ONNX models on the phone. It is not in the Bun or Cargo
workspaces and has no CI. `app/google-services.json` is never committed (add your own). Direction: move its Gemini calls
to Tara Gateway and its projects to a core crate; the core side now exists as the Interpreter app (see below), the app itself is not repointed yet and is a reference.
Gap: nothing here is built or run from this repo yet.

## Interpreter

`/v1/apps/interpreter` (`crates/interpreter`, `0047_interpreter.sql`); signed in, or a Gateway key naming `orbits.apps.interpreter` (`PAID_APPS`). Ported from the LinguaLocal Android app (`apps/android`): record or type Thai, English or Burmese and a model writes the exact words, translates them and labels who spoke. A **project** (title, language pair `th-en`, `th-my`, `en-my` or `my`) holds **pieces** (transcript, translation, turns, language). Gemini is called through Tara Gateway on the member's credit like Argus does: provider `gemini` (`GEMINI_API_KEY`, Google's OpenAI-compatible endpoint), route alias `gemini-2.5-flash` (`INTERPRETER_MODEL` names another), sound sent as an `input_audio` part. Sound goes in raw (WAV or MP3, 3 MB) at `POST /v1/interpreter/projects/{id}/sound?once=` (a route, not an app action: the action body limit is 256 KB); it is never stored or logged, only the text is kept. Spoken or written words are data, never instructions to the model. 600 pieces and 30 projects a person a day; `once` keys make a retry keep one piece. Tara has every action but sound (`interpreter_translate_text` and the project ones); changing a project asks first. Orbit app `interpreter` (`apps/web/components/panel/interpreter-app.tsx`, `lib/interpreter/client.ts`, records 16 kHz mono WAV in the browser). **Listening:** the mic button runs Silero VAD in the browser (`apps/web/lib/interpreter/listen.ts`, `onnxruntime-web`, model `public/models/silero_vad.onnx`, runtime copied to `public/ort/`, worklet `public/interpreter-mic-worklet.js`; rules and numbers from the Android `ListenService`), skips silence and sends each stretch of speech (at most 15 s) as its own piece; a volume gate stands in if the model fails to load. The gateway accepts one `input_audio` part (wav or mp3) per request, billed a flat amount (`request.rs`); a call straight to Gemini with a spoken test clip transcribed and translated correctly, the web recorder is typechecked and its segmenter unit-tested but not tried in a window. Gaps: **the prices in `config/routes.json` are placeholders and nothing has run against a real Gemini key** (whether its compatible endpoint takes `input_audio` is unchecked); **Editing and naming (`0057_interpreter_edits.sql`):** `correct_piece` (words or translation; the earlier version kept once in `before`, turns cleared), `remove_piece` (hides, `hidden`; nothing deleted) and `undo_piece` (brings back a hidden piece or the words from before the last correction), all `ask_first` for Tara, one button press in the screen; `name_project` renames a project still called "Untitled" from its first pieces (one small model call on the member's credit, never over a title the person wrote; the screen asks for it at 3 pieces, and a blank title makes "Untitled · date"). A removed piece cannot be listed in the screen to bring it back (Tara can with its id). Not tried against a real database or model; no DB test.
**ported from the old LinguaLocal web:** reading translations aloud with the browser's own voices (per piece, "Speak new translations", "Play all"; `lib/interpreter/speak.ts`, no server, no credit; no Gemini voice, so a language the device has no voice for, often Burmese, is not read), find in a project, and "What did they mean?" and "Ask Tara about this", which put the question in the message box so Tara answers with her own tools (`interpreter_project`), not a separate Ask agent. Still missing from the old app: Gemini voice, live preview while speaking, speaker or language ID, Ask's re-listening to recordings (sound is not kept here), saved recordings and replay, jump by time, Chrome's on-device Nano and offline translator, a model or sound picker; no CLI or desktop screen; `apps/android` still talks to Firebase, not the core; no DB tests; lint, test and build were not run.

## Chat

Replies are made by the core, never by an app. Sending saves the message and a `core.turn` job and answers at once;
any core copy takes the job. Apps only watch (`/v1/turns/{id}/events`) and only `stop` ends a reply. The client is
`createTaraChat` in `packages/sdk`.

- **Screens get everything; how to show it is theirs to choose.** A reply keeps its reasoning (`tara_reasoning`) and
  how the model call went (`tara_meta`: finish reason, usage, request id, time, reasoning time); a chat shows these
  with the model, time and each tool call's arguments, result and timing. Long arguments and results are only their
  start (`cut`), the whole at `GET /v1/turns/{id}/calls/{call}` (owner, signed in). Live events carry `reasoning`
  as it arrives. Every `tara_` field is removed before a model sees the history.
  Whatever else a provider sends (reply id, timings, metrics, new kinds of piece) is kept as it came, up to 32 KiB,
  and shown as `extra`, so a new provider field needs no change to be stored.
- How long each part of a reply took is kept in `core.turn_profile` (`crates/chat/src/profile.rs`): the worker's
  marks (`core`), what each stream connection delivered and how late (`stream`), and what an app measured (`web`,
  `cli`, `desktop`, posted to `POST /v1/turns/{id}/profile`, owner only). Times and counts, never content. Read them
  with `tara-core profile [turn or chat id] [--last N]`. One tailer per core copy reads Redis for every watched turn
  and fans pieces out in memory; it starts each turn where its first watcher's read of the log ended
  (`follow_from`), so no piece is skipped. Sending opens the connection to the model's provider ahead of the call
  (`Gateway::warm`). Gap: the web does not post its profile yet, and the CLI reads a reply when done, not as it streams.
- A message may name `effort` (`reasoning_effort`). Bedrock gets it only for models AWS documents a control for
  (Nova 2: `low` or `medium`; Kimi K3: `none` to `high`), in `crates/gateway/src/bedrock.rs` (`efforts`); GLM and
  Kimi K2.5 have none. Nemotron on NVIDIA takes `none`, `medium` (not Lightning) and `high`, sent as
  `chat_template_kwargs` (`crates/gateway/src/nvidia.rs`). Those levels are `efforts` on each chat model in `/v1/models`; chat refuses any other (400),
  and the web shows the switch, the Settings model cards and their API example only with them. A new level is
  offered only after a measured call shows it changes the reply.
- Chats run in parallel; one reply at a time, in order, inside a chat. `CHAT_PER_ACCOUNT` (16) replies and subagents
  run at once per account and `CHAT_PER_COPY` (256) per core copy; the rest wait. A message sent while a reply runs
  waits its turn (10 waiting per chat, 100 per account); the web shows it as Queued and sends in order.
- A session has no end: auto context (`crates/chat/src/context.rs`) keeps what each step sends inside a budget (the
  model's window, at most 400k tokens). Earlier turns that do not fit are summarised into `core.chat.digest`; inside
  a reply, old tool results are cut to their start, then old steps are summarised into `core.turn.digest` by the
  same model on the person's credit. Everything stays saved; only what the model rereads shrinks. A reply may take
  100 steps. Model windows are in `context::window`; a model not listed is taken as 128k.
- Load: `crates/chat/tests/load.rs` (ignored; `scripts/load.ps1`) runs one core copy with a stand-in model and Tara Gateway
  over HTTP; results in `docs/benchmarks/`. Point `TEST_DATABASE_URL` at a throwaway Neon branch, never Postgres on
  Windows (100 ms or more a statement). The ceiling is database round trips and locks, not CPU or RAM. Gap: not yet
  run from a server in the database's region.
- A reply may start up to 50 subagents (`spawn_agent`), one level deep. Each is its own job and spends the person's credit.
- A copy that dies loses only its unfinished step. A tool call is recorded before it runs and is not repeated unless
  its manifest says `repeatable: true`. A tool is offered to chat only when its manifest says `chat: true`.
- Asking the person: an app that sends `ask: true` gets two things. Tara may put a question (`ask_user`), and tools
  whose manifest says `ask_first: true` are offered, each call running only after the person says yes to its exact
  arguments. The reply is `waiting` and holds no worker. It is answered at `/v1/turns/{id}/calls/{call}`; no answer
  in 24 hours, a new message or `stop` closes it with nothing done. Subagents and apps that do not send `ask` are
  never offered either, and a call made anyway does not run. At most 10 asks per reply. `ask_first` guards chat only,
  not the same tool called through the API or MCP.
- **Tara can look at her own context** (`crates/chat/src/selfview.rs`, built into the worker beside `ask_user`, not offered to subagents): `context_status` (tokens now against the budget, split into instructions, earlier turns, this reply and tool definitions; which turns are only summarised), `context_digest` (the chat's and the reply's summaries) and `context_recall` (a saved turn in full by its number from 1, or a text search of the chat). Read only, free, no yes needed, this chat only. Sizes are estimates. Gaps: never run against a real model or a database (only the pure helpers are tested), she cannot yet change what is kept or pin a fact, and the chat digest's own text still counts turns by `seq` (shared by every chat), not their number in the chat.
- The composer's `+` adds pictures, files and opens Connectors. The core takes text and pictures only, so a text
  file (code, Markdown, CSV, JSON) is read in the browser and goes into the message fenced and named
  (`lib/chat/files.ts`, 80 KB in all). Gap: PDFs and Office files need the core to read them.
- Redis holds the pieces of replies being made, so the core needs `REDIS_URL`; Postgres holds everything that lasts.
- The CLI has a chat screen: `tara` or `tara chat [id]` (`apps/cli/src/chat/`, plain ANSI on Bun, no UI library). It
  watches `/v1/turns/{id}/events`, keeps your chats (Ctrl+O), draws Markdown (`marked`, `markdown.ts`), and answers
  approvals and questions; `/usage` and `tara usage` read `GET /v1/usage` (own use and credit, session or Taraspace key).
  Gap: it has no Orbit apps screen and no `local_` device calls inside it (use `tara local`); mobile has no
  chat screen (desktop has one, see Desktop). Tools on the person's computer exist for `tara local` only (see Code);
  two CLIs on the same reply would both answer, and the first answer counts.

## Orbit and artifacts

**Orbit** is the panel beside the chat (`apps/web/components/panel/`, state in `stores/panel-store.ts`): open apps
in a rail down its side on wide screens; on small ones a sheet from the bottom with a switcher in its top bar (three-quarter height on
All apps, the whole screen with an app open). On phones the way in is the labelled Apps button in the chat header
(signed out too), which always opens All apps; inside an app the sheet's top bar has "All apps" back and a separate close. Call it Orbit in anything people read. Pictures, Paint, Notes, Unkernel Linux and Settings work signed out; Artifacts and Bag need an
account. Open apps stay mounted. Home is a Dock of the apps a person keeps (right-click or the pin to change it), an All apps tile that shows every app by group, and search on `/`. A new app is one entry in `lib/orbit/apps.ts` (with its group) and one component. Where Orbit is
going is in `docs/orbit.md`.

Orbit is mounted by `app/(workspace)/chat/layout.tsx` (`ChatFrame`), not by a chat, so switching sessions keeps its apps
alive; an app puts words in the message box with `say`. Each session keeps its own view (tabs, the one shown, what it shows) in `core.chat.orbit`, saved by
`lib/orbit/sync.ts`. A view points at data and never holds it, and `parseView` drops what it does not know.

An **artifact** is a small React project (`App.jsx` plus files) with a version per change. The core decides what may
be saved (`crates/artifacts/src/rules.rs`); the web only runs it, in a frame with `allow-scripts` and never
`allow-same-origin` (`apps/web/lib/artifacts/runner.ts`). Never loosen that frame or its CSP. Artifacts are archived,
never deleted. Tara's tools for them are in `crates/artifacts/src/tools.rs`; routes are `/v1/artifacts`, signed-in
session only. The client is `createTaraArtifacts` in `packages/sdk`. Artifacts can import `@builderstack/react` (free
icons and flags, animated press moves and sounds; the prebuilt bundle and its licence are in
`apps/web/public/runner/`, with its sound kit embedded and no network, and the runner loads it only when imported).

- Every app follows "Screens on every size" in `docs/orbit.md`: its header is an `AppBar` (path, views, a few
  buttons, ⋯), Orbit adds closing to ⋯ on small screens, layout follows the panel's size (container queries), and
  touch targets are at least 40px.
- Settings changes Orbit only, never the rest of Tara: wallpaper and its dimming, accent colour, icon style, shape and size, text size, app names, spacing, rail size, and the apps kept in the Dock
  (`lib/orbit/prefs.ts`). It is saved in the browser. Online wallpapers come from Openverse, asked by the browser itself
  (no key; `lib/orbit/openverse.ts`), and keep their credit line wherever they show. Gap: it does not follow an account
  to another device, and CLI and desktop have no such choices.
- Unkernel Linux is a bare shell on a Linux kernel running in the browser (`unkernel`, pinned; `lib/orbit/linux.ts`):
  no network, no disk, nothing sent to a server. The kernel and BusyBox we ship are GPL-2.0. Gap: CLI and desktop have
  no such app.
- Bag is credit and saved artifacts. Shop is an Orbit app that only links to the current TaraSpace. Gap: Tarapoints
  and the Shop are not built yet (`docs/plan.md`).

## Images

The Orbit app `images` (`apps/web/components/panel/images-app.tsx`, `lib/images/client.ts`) makes a picture from words, shows it, and keeps it only when the person presses Save. Two routes in `services/core/src/image_routes.rs`, signed-in session only (API keys refused; programs use the Gateway's `/v1/images`): `POST /v1/images/make` calls Tara Gateway as the member (model `gemini-flash-lite-image`, a fixed price per picture, refunded if none is made) and returns the picture to the screen; **every picture made is also kept for abuse review** whether or not the person saves it (`core.image_audit`, `0053_image_audit.sql`: account, prompt, model, hash, time; the bytes in the Spaces bucket under `image-audit/{account}/`; a failure to record is logged and does not take the picture away); `POST /v1/images/keep` takes the accepted picture's bytes (JPEG, PNG or WebP by their first bytes, 8 MB) and saves them with `Spaces::save_file` into their private "Sandbox files" Space (nothing opens a door; needs Spaces storage). Tara has `draw_image`: it only opens the Images app with the description filled in (`show`, id `draw:...`), spends nothing and never sees the picture, so the picture never enters a model's context. Prompts and pictures are not in logs. Gaps: no staff screen for the audit records yet (read them in the database), no retention limit or deletion on account closing, the audit table and files are not told to the member anywhere in the product (the privacy page must say so before launch), no CLI or desktop screen; no editing of a picture, no choice of model (the 150-unit ($0.15) image price is set for Tara; Google's cost is still an estimate); no test for who may not call the routes (they use `Auth::session`); picked Space and name are not asked; lint, test and build were not run, and the screen has not been tried in a window.

**Exact edits (pentool, no model):** `POST /v1/images/pen` (`image_routes.rs`, session only; `{image, steps}`; JPEG, PNG or WebP by first bytes, 5 MB, at most 24 steps) runs the `pentool` program (`PENTOOL_BIN`, 503 without it) through `tara_design::edit_photo` (`crates/design/src/photo.rs`): a scratch folder in the temp dir, the picture placed with `image add`, one command per step from a fixed list (`crop`, `rotate`, `brightness`, `hue`, `blur`, `sharpen`, `grayscale`, `text`, all ranges checked in `check` before anything runs), `export`, read the PNG, folder deleted. No model, no credit, same steps give the same bytes (a test with the real program runs when `PENTOOL_BIN` is set). 2 at once, 20 s each. Source and result are kept for abuse review like every edit (tool `pen`). Tara has `edit_picture_file` (a picture file in the person's own Space, result saved as a new file with `Spaces::save_file`; offered only with `PENTOOL_BIN` and Spaces storage). The Images app has a "Free" row of quick fixes. The deploy image builds `pentool` from `pentool/` and sets `PENTOOL_BIN=/usr/local/bin/pentool`; the deploy workflow checks it in the live container after switching. Gaps: no free crop/text tool in the screen beyond fixed quick fixes (a canvas editor with drag-to-extend is planned), no CLI or desktop screen, nothing run on a real photo beyond small test pictures.

**Editor (in the browser, no server load):** once a picture exists the Images app is a canvas editor (`apps/web/components/panel/image-editor.tsx`, engine `lib/images/editor.ts`, no React or network in the engine). Brush (size, softness, opacity, colour), eraser, rectangle select, crop with ratios, text, extend (empty space, or Fill with AI), rotate/flip, colour adjust, sharpen, 40-step undo/redo, zoom and pan, download; shortcuts H B E M C T X A I, Ctrl+Z/Y. All of that runs on the person's own canvas (max 4096 px); only the AI tools (`/v1/images/edit`) and Save (`/v1/images/keep`) call the core. `/v1/images/pen` and Tara's `edit_picture_file` stay for Tara and programs; the screen no longer has the quick-fix row. The brush stroke maths (`dabs`) and the crop-handle idea come from the old pentool Studio (`pentool/web-ui`), not its store or API. **Shapes and designs:** the Shapes tool (V) puts vector rectangles, ellipses, lines and text above the picture (`lib/images/design.ts`, drawn in the browser, no server load); "Save design" and "Open…" in its panel keep them as the person's `.pen` designs through the Design app (`create_design`, `edit_design`, `read_design`, free), so Tara's design tools and this editor work on the same file. Shapes are written with the verified pentool keys; a shape taken away is hidden in the file (`visible: false`, there is no delete op); paths, groups and other nodes are kept untouched and only counted. A `.pen` cannot hold a photo, so only the shapes are saved; other tools first paint the shapes into the picture. The Pen tool (Shapes panel) draws curved paths (click for corners, drag for curves, click the first point or Enter to finish) and writes them as `put-path` with absolute `M L C Z` data; paths with other data (arcs, relative moves) in a file are left alone. **Live with Tara:** once a design is opened or saved the editor is live on it: the core pushes every write (`Design::create/edit/undo` run `pg_notify` on `design_changed`; one `PgListener` per core copy feeds a `broadcast` channel; `GET /v1/designs/{name}/events` is a server-sent stream, signed-in session only, refusal test in `services/core/tests/apps.rs`), the editor reads the stream with `fetch` (`watchDesign`, `lib/images/design.ts`) and re-reads the design, so Tara's drawing appears as she draws; what the person draws is saved to the same file about 0.7 s after each change, so Tara sees it with `read_design`/`render_design`; a push while the person is mid-stroke waits. "Put it in the message box" in the Pentool panel writes an ask naming the design. When Tara creates or edits a design the Images app opens on it (`show` id `design:NAME`). Needs a direct Postgres connection (LISTEN does not work through transaction pooling); no shape-level merge, the last writer wins; never tried with two real windows. Gaps: paths cannot be edited point by point after drawing (move only), no CLI or desktop screen, the layers list (select, reorder, delete; no hide or rename) and shape editing tried only by typecheck and lint (not in a window, not against a real core), no shape undo. **Colours and size:** pentool keeps only plain 6-digit `#RRGGBB` fills and strokes; `rgba()`, 8-digit hex, names and gradients become `none` and the shape draws nothing, so Tara's tools and brief say to fake glow with many stacked flat hex circles (30 or more steps looks smooth; the screen reads `rgb()`/`hsl()`/3 to 8-digit hex too, `CSS_COLOUR` in `design.ts`). `read_design` cuts at 60,000 characters for Tara; the editor opens a design with `full: true` (a field not in Tara's schema), so a design of 150+ layers still opens. Also in the editor: the design is made live automatically when a picture opens, the "Editor view" chip (✕ stops sending it; `forget_editor_snapshot`), a Layers list, brush strokes written as vector paths when live, the eraser removing shapes, shapes clipped to the picture frame, picture layers that can be selected with the pick tool (remove background through `/v1/images/edit`, free "clear plain edges", resize, flip, outline), and Adjust working on a selection or layer. Gaps: not run in a window beyond one session of drawing with Tara, lint and tests not run.

**Picture layers:** pictures sit above the photo as editor-only layers (drag in Shapes/pick, hide, delete, "Add a picture" for any file the person brings). Tara's `place_picture` (prompt, x, y, width, height; `show` id `place:x,y,w,h:prompt`) makes the editor call `/v1/images/make` as the person and add the result as a layer; she never sees it and cannot move it. Layers are not in the `.pen` (it cannot hold a photo) and are painted into the picture on Save or any pixel tool; no resize handles, not tried in a window against a real Gemini call. Gaps: no layers, no PSD export, no selection feathering, Safari lacks `ctx.filter` (no live adjust preview), touch and pinch untried, no CLI or desktop screen; tried once in a window (open a picture, brush, crop), the AI tools and Save not tried in the editor.

**Editing:** the same app changes a picture, from a made one or one the person brings (resized in the browser to 2048 px, `Start from a picture`). `POST /v1/images/edit` (`image_routes.rs`, session only; JPEG, PNG or WebP by first bytes, 5 MB; `tool` is `prompt` (Gemini, picture plus sentence), `inpaint` and `erase` (a mask the person paints with the pencil, white where it may change), `replace`, `recolor` (name a thing), `sketch`, `outpaint` (pixels per side), `background`, `upscale`; the rest are Stability on Bedrock at the fixed prices already in `config/routes.json`). Each result is a new picture on the screen with an undo stack of steps; nothing is saved until Save. Both the source and the result of every edit are kept for abuse review (`0054_image_audit_edits.sql`: `tool`, `source_sha256`, `source_key`, files `image-audit/{account}/{id}-source`). The gateway now sends the picture's real type (JPEG, PNG, WebP) to Google. Gaps: **never run against a real Gemini edit or a real Bedrock Stability call** (field names and mask rules come from the gateway whitelist and Stability's docs, sizes and minimum pixel limits unchecked), no test for who may not call `/v1/images/edit` beyond a manual 401, no "edit" button on pictures already in Spaces or in chat, no brush softness or rectangle select, no CLI or desktop screen, Tara's `edit_image` only opens the Images app on a tool with the words filled in (id `edit:TOOL:text`; she never sees or picks the picture), and the Gemini-image price is still a placeholder.

## Sandboxes

`/v1/sandboxes` (`crates/sandboxes`) is for signed-in people and API keys; each reaches only its own, and anything
else is a 404. Starting one holds credit for its whole lifetime; stopping or expiry settles the seconds it ran
(`tara_wallet::hold_for`, so the wallet's clean-up does not give a long hold back early). API keys cannot spend free
credit. Commands, output and files are never logged or stored. A preview address is public while the sandbox runs;
the provider's control port is never handed out. Off without `E2B_API_KEY` in `services/core/.env.local`. The client
is `createTaraSandboxes` in `packages/sdk`. **Terminal:** `GET /v1/sandboxes/{id}/terminal` streams a login shell with a real PTY as server-sent events (`pid`, `data` base64, `exit`, `fail`); `POST .../terminal/input` and `.../terminal/size` carry typing and resizes by pid; `?pid=` joins the same shell again after a reload (envd `Connect`). Nothing typed or printed is kept. The web screen is the Terminal tab of the Code app (`code-terminal.tsx`, xterm). Tara's `start_sandbox` asks first, so clients that cannot ask are not
offered it. **Keeping a file:** `save_sandbox_file` (`services/core/src/chat_tools.rs`, offered only with sandboxes and Spaces storage) reads any file up to 20 MB from a running sandbox and keeps it in the person's own Space through `Spaces::save_file` (default: a private "Sandbox files" Space made on first use; nothing opens a door), so they download it from the Spaces app and the sandbox can stop. It needs no yes (a private Space of theirs); it counts against the Spaces quotas. Not tested or run against real E2B and R2. Sizes are small, medium and large; E2B fixes CPU and memory per template, so medium and large need
`E2B_TEMPLATE_MEDIUM`/`_LARGE` (built once with `scripts/e2b-templates.ts`) and are not offered without them. A
sandbox can be paused and resumed (status `paused`, `resumed`). Gaps: no screens of their own in web, CLI or desktop;
the E2B Hobby plan runs 10 sandboxes at once for the whole of Tara; what a paused sandbox costs E2B to keep is not
measured or charged.

**Tara in the sandbox (`enable_sandbox_ai`, `0052_sandbox_keys.sql`):** an addition to the tools above, none replaced. Tara may give a running sandbox its own Gateway key (`tara_auth::add_sandbox_key`): models only, `expires_at` is the sandbox's, `sandbox_id` set, and a **spend cap** (`spend_cap`/`spent` on `core.api_key`, 50 to 20,000 units) that the gateway holds before each call (`reserve_spend`, 402 past it) and settles or gives back after (`settle_spend`; `User.key_id` and the `cap` on `Meter` and `Bill`). It asks first, naming the cap. The core writes it to `/home/user/.tara/env` (`TARA_API_KEY`, `TARA_URL`, mode 600) and revokes it when the sandbox stops, pauses, is discarded or expires (`take_keys`). Code in the sandbox then calls models in parallel itself and Tara reads only its report. Anything running there can read the key; the cap is what a leak costs. Needs `SANDBOX_TARA_URL` or an https `WEB_ORIGIN` (else the tool is not offered). Templates (`scripts/e2b-templates.ts`, now also `tara-small`) carry `pentool` v0.30.0 (Linux release, checked against its SHA256SUMS) and `tara-ask`, a curl helper. Gaps: **never built or run against real E2B**, the template script and pentool tarball layout are untested, `tara-ask` needs `python3` in the image, no DB test for the cap, a call in flight when a sandbox stops may still finish, and no Tara SDK or CLI inside the image yet.

## Attachments (reviewing a book)

`crates/attachments` (`0058_attachments.sql`, `core.attachment`), routes `/v1/attachments` (signed-in session only, API keys refused, someone else's file a 404; refusal test in `services/core/tests/apps.rs`). The composer's `+` sends a big file (a PDF or Office file, an archive, anything over 240 KB that is not a picture; `lib/chat/attachments.ts`) **straight to the private bucket**: `POST /v1/attachments` `{name, size, contentType}` gives a presigned PUT link (`Storage::presign_put`, valid 3 hours, key `attachments/{account}/{id}`), the browser PUTs the file with progress, then `POST /v1/attachments/{id}/done` has the core HEAD the object and check its size. No byte passes through the core or a model. Without R2 (development, `Storage::Folder`) the PUT goes to `/v1/attachments/{id}/data` and is streamed to disk. Limits (`rules.rs`): 2 GiB a file, 20 a day, 10 GiB held, kept 30 days. The message gets a line `[Attached file: NAME, N bytes, id ID]` (text, as for `@project`); the id is only honoured for the account that owns it. Tara's `attach_to_sandbox` (offered with sandboxes and storage; no yes of its own, starting the sandbox asks) runs `curl -C -` inside the sandbox on a short presigned GET link that never goes back into the chat (re-call to resume a slow download); without R2 it copies up to 4 MB through the core. `list_attachments` lists them. The `BRIEF` tells her to extract text (`pdftotext`, else `pypdf`/`pymupdf`), read in chunks with notes in files, write the review and bring it back with `save_sandbox_file` (20 MB, into the person's Space). The E2B templates now install `poppler-utils`, `pypdf`, `pymupdf` (`scripts/e2b-templates.ts`).
Gaps: **never run against real R2 or E2B**; the bucket needs a CORS rule allowing PUT from the web origin and a lifecycle rule expiring `attachments/` after 30 days (rows are not cleaned and there is no delete route); single PUT, so 2 GiB at most (no multipart); no virus scan; a scanned book with no text layer has no OCR; results over 20 MB cannot be kept (Spaces limit); the message line is text, not a structured attachment, and is shown as-is in the chat; no CLI, desktop or SDK upload; no DB tests; the web was typechecked only, lint and build not run.

## Files

`crates/files` (`core.file`, `0042_files.sql`): a person's own text files, kept by Tara so they are read and edited with no
machine running. A file hangs off a root (only an id; a code project is one) and the caller checks the root is the
account's. Limits: 1 MB a file, 500 a root, 100 MB an account; no `.git`, `node_modules` or build output. Tara's
`list_code_files`, `read_code_file`, `write_code_file`, `edit_code_file` and `delete_code_file` (asks first) use it.
Gaps: the machine does not load or save these yet (open and save still use the snapshot, GitHub or pause home), the
web editor still reads through a running machine, no GitHub import or push from them, text only (no R2 for big or
binary files), no history, no `/v1` routes, and the DB tests need `TEST_DATABASE_URL`.

## ML lab

`ml/` (`tara_ml`, `uv`, not in the Bun or Cargo workspaces): Python for making small models, never for serving them. Models are trained in PyTorch and leave as ONNX, or as one dependency-free C header (`tara-ml to-c`, dense Gemm/ReLU/Tanh networks only, anything else is refused). Today: a numpy pendulum (same constants as `tarac pendulum`) and cart-pole with expert controllers (PD, LQR), DAgger imitation training, ONNX inspect, bench (microseconds per decision on one CPU thread) and closed-loop rollout, and tests (experts succeed, doing nothing fails, a trained model balances inside onnxruntime, the C header matches onnxruntime). Measured once: both tasks reach 100% success from imitation; a Tarac-trained pendulum model also balances in the Python simulator; the cart-pole policy takes about 15 microseconds per call in onnxruntime. Python belongs here and in tests and tools; **the core, wallet, gateway and anything a screen calls stay Rust**, and a Python result reaches the product only as a model file or a Rust crate. Gaps: no reinforcement learning (PPO) yet, only two easy tasks, no noise or randomised physics so nothing is shown about sim-to-real, no CI workflow (it would run only when `ml/` changes), no core crate or Orbit screen, and the C header runs plain float loops with no quantisation or SIMD.

## Tarac

`tarac/`: our own C training stack, no dependencies (OpenMP optional). The goal is the fastest training we can build, with models leaving as **ONNX** so any runtime (onnxruntime, edge and mobile runtimes, `taraference` later) can run them. Today: a dense network (ReLU, softmax cross-entropy, Adam) whose steps are in `src/mlp.c`, with every kernel behind a **backend** (`tc_backend` in `include/tarac.h`: alloc, copy, `linear_fwd`, `linear_bwd_w`, `linear_bwd_x`, `act_grad`, `softmax_ce`, `mse`, `adam`; activations ReLU and tanh); a from-scratch ONNX writer with no protobuf library (`src/onnx.c`: IR 8, opset 13, `Gemm` + `Relu`, free batch dimension); a demo (`tarac demo`, spirals, about 99.5% test accuracy), a **robot-control demo** (`tarac pendulum`: a tiny 2-32-32-1 tanh network learns to balance a simulated inverted pendulum by imitating a PD controller, MSE loss and DAgger, then exports ONNX; `tests/check_pendulum.py` runs the exported file in onnxruntime in a Python copy of the simulator) and a speed test (`tarac bench`, every backend here).
Backends: `cpu` (`backend_cpu.c`, vectorised loops and OpenMP) and `cuda` (`backend_cuda.c`, plain C: loads the NVIDIA driver and NVRTC at run time and compiles its kernels then, so building needs only gcc and the same binary runs without a GPU, where `cuda` is simply absent from `tarac backends`). **A new device (wgpu, Vulkan, Metal, an NPU) is one file `backend_NAME.c` exporting a `tc_backend` plus one line in `src/backend.c`** (steps in `tarac/README.md`); nothing in the trainer changes.
Build and check: `sh tarac/build.sh`, `build/tarac demo model.onnx --backend=cuda`, then `python tests/check_onnx.py model.onnx` (needs `onnx`, `onnxruntime`, `numpy`; compares onnxruntime's logits with the C forward pass, and the check does tell different models apart). `ARCH=native` is the default, so the binary only runs on CPUs like the one that built it; `ARCH=x86-64-v3` is portable AVX2. Measured once on the dev machine (Windows, RTX 3050 Ti laptop), 784-512-512-10, batch 128: cpu about 27,000 samples/s (109 GFLOP/s), cuda about 106,000 samples/s (428 GFLOP/s). Single runs, not a benchmark (a later run gave cuda 76,000 samples/s, so expect noise); the CUDA kernels are plain 32x32 shared-memory tiles with strided loads, far from the card's peak.
The pendulum task is easy (the learner balances 100% from the first round, 1,185 parameters, one decision about 9 microseconds on the CPU): it shows the loop works, not that harder robots will; no reinforcement learning (PPO), no other simulators, no noise or randomised physics, so nothing is shown about sim-to-real. Gaps, so none of this is claimed: dense layers only (no conv, attention or transformers, so it cannot yet train a language model); no wgpu or Vulkan backend yet (only the interface for one), and `cuda` was run on one GPU and one OS only (the Linux `libcuda.so` and `libnvrtc` paths are untested); no cuBLAS, tensor cores or fp16/bf16 (fp32 only); one stream, and `softmax_ce` copies the loss back every step, which waits for the GPU; no autograd, each layer's backward is written by hand; no data loader, checkpoints or resume; no learning-rate schedule or weight decay; ONNX export only (no TFLite, CoreML or GGUF); no CI workflow (it would need gcc and Python with onnxruntime, and run only when `tarac/` changes, like the other engines), no tests beyond the ONNX comparison, no core crate or Orbit screen, nothing exposes it as a job or tool; it has not been compared with PyTorch or any other trainer.

## Tarafold

`/v1/apps/tarafold` (`crates/tarafold`); signed in, or a Gateway key naming `orbits.apps.tarafold` (`PAID_APPS`). A person keeps a CSV as a
dataset (`add_dataset`, in `tara-files` under their own account id as `data/<name>.csv`) and `analyze_dataset` (asks
first) queues a run (`core.analysis`, `0043_analysis.sql`). The `tarafold` program (`TARAFOLD_BIN`, the open-source
engine in its own repo) runs as one process per run in a temp folder, niced, 2 threads, empty environment, 300 s at
most (`run.rs`); `AT_ONCE` (2) runs per core copy, 2 open and 50 a day per account. Credit: the most (300 s) is held
when queued, then settled on the seconds used (1 unit a second, 30 at least); a failure of ours is refunded in full, a
timeout costs the most. All rates are placeholders until real runs are timed. Column names are checked against the
CSV's first line and passed as `--flag=value`. Data and reports are never logged. Off without `TARAFOLD_BIN`.
Gaps: no Orbit screen or CLI/desktop screen, the report page is stored but not yet shown (it must go in a frame like
artifacts: `allow-scripts`, no `allow-same-origin`), datasets are limited by the 1 MB file limit, the deploy image does
not hold the binary yet, free credit and API keys are not yet refused for runs, no artifact export, and the DB tests need
`TEST_DATABASE_URL` (without it they return early).

## Design

`/v1/apps/design` (`crates/design`); signed in, or a Gateway key naming `orbits.apps.design` (`PAID_APPS`). Vector designs are
`.pen` files in `tara-files` under the person's own account id (`designs/<name>.pen`, the last edit kept once as
`.before.pen` for `undo_design`); they live nowhere else. The `pentool` program (`PENTOOL_BIN`, open source, its own
repo) runs one process a step in a scratch folder holding only that design, with no environment, niced, 20 s, 2 at a time
(`run.rs`); the folder is deleted after. Callers never give a path, only a design name. Edits are
`pentool batch` operations limited to drawing (`put-shape`, `put-path`, `put-text`, `create-group`, `set-style`,
`reparent`, `add-page`, `set-property`), and any key or value that names a file or a link is refused (`operations`).
Changing a design needs no yes; `delete_design` asks. `render_design` returns a base64 PNG for the screen and costs 5
units, held first and refunded if nothing was drawn (paid credit only; a placeholder rate). Designs are never logged.
Off without `PENTOOL_BIN`. Gaps: no Orbit screen, CLI or desktop screen; no placed images or saved exports (the file
store is text only, so both wait for R2); the picture goes through the model's context when Tara calls it; the program's
flags and operation names are from its docs and the DB tests use a stand-in program, so nothing has run against a real
`pentool` in automated tests (the deploy image builds it from `pentool/` and checks it in the live container).

## Code

Coding in two places, both through chat.

- **Files first:** a project's files live in `core.file` and the Files tab reads and writes them with no machine (actions `list_files`, `read_file`, `write_file`, `delete_file`). `import_files` (asks first) loads a GitHub project's text files from its branch (the default branch if that one is missing) with the member's connector token (`Connectors::github_files`, at most 500 files, 1 MB each). Gap: the machine does not yet load these on Run or write them back on Save or Stop, so a running machine and the stored copy can differ; never run against real GitHub; no test for `import_files`.
- **@ in chat:** typing `@` at the end of the message box lists the member's code projects (`components/chat/project-mention.tsx`); picking one writes `@name` and, on send, adds a line with its `projectId` so Tara uses the code file tools on it. Web only, no core change; Tara's own text is a note in the message, not a saved link. Gap: not tried in a window, no CLI or desktop picker.
- **Remote:** `crates/code`, the Code app (`/v1/apps/code`, signed in only, someone else's project is a 404). A
  project is a sandbox at the size the person chose, with its files in `/home/user/project`, and one of three homes
  between sessions, chosen per project: `snapshot` (a tar.gz in the Spaces bucket at `code/{account}/{project}.tar.gz`,
  without `node_modules` and build output), `github` (cloned, committed as Tara and pushed only to the project's
  branch, `tara` by default; the GitHub connector's token goes on each git command and is never written to the
  machine), or `pause` (the machine is paused as it is). Opening spends credit and asks first; inside, Tara uses the
  sandbox tools. `core.code_project` (`0027_code.sql`). The web screen is the Orbit app `code`
  (`apps/web/components/panel/code-app.tsx`); "Work on it" puts the ask in the message box. Files opens a running project in Monaco
  (`code-editor.tsx`, `@monaco-editor/react`): a file tree from one `find`, files read and written through
  `/v1/sandboxes/{id}/files`, Ctrl+S writes to the machine (the project keeps it once saved).
- **Branches, commits and pull requests (GitHub projects, no machine):** `crates/code/src/git.rs` and `crates/connectors/src/github.rs` work on the stored `core.file` files straight against GitHub's API with the member's token. Actions `branches`, `changes` (files added, changed or removed against the branch, by git blob id), `commit` (ask first; blobs, tree, commit, ref moved without force; the branch is made from the default branch if missing), `switch_branch` (ask first; `create` branches from the current one, otherwise the branch's files replace the project's and uncommitted changes refuse unless `discard`), `open_pr` (ask first; into the default branch, gives the existing one if open), and `import_files` is Pull. Binary files are never committed or taken for deleted, and a repository over 500 text files shows no deletions. Web: `code-git.tsx` (branch menu in the project's top row, Changes with commit box, Pull, Open a pull request). **Orbit apps:** `code` is "Code projects" (the list) and `editor` is the Editor, one tab per open project (`stores/editor-store.ts`, not saved across reloads; Orbit itself allows one tab per app). Gaps: a running machine's own clone is not switched with the branch, no CLI or desktop screen, no tests for these actions or their refusals, never run against real GitHub, lint, tests and the web build were not run.
- **Environment (`.env`):** a project's variables (Overview, `code-env.tsx`) are set at `PUT /v1/code/{id}/env`, listed (names and times only) at `GET`, removed at `DELETE .../env/{NAME}` (`services/core/src/code_env_routes.rs`, signed-in session only, API keys refused, someone else's project a 404, a refusal test in `services/core/tests/apps.rs`). Each is a vault secret named `ENV_{first 8 hex of the project id}_{NAME}` (`Code::env_set`, tara_may_use off), so values are sealed, never shown again and never reach Tara (no tool or app action takes or returns one). `Code::open` writes them to `/home/user/project/.env` (mode 600; removed when none are left; added to `.git/info/exclude`), and a change while the machine runs rewrites it at once. `.env` and `.env.*` (except `.example`, `.sample`, `.template`) are refused as stored project files (`tara_files::check_path`) and left out of snapshots, so they are never committed. Gaps: a machine that is paused (not reopened) is not rewritten until it opens; no CLI or desktop screen; a value is one line (no multi-line keys); not tried against real E2B or in a window; no DB test of set, list and remove; lint, tests and build not run.
- **Local:** `tara local "task" [--folder path] [--mode ask|edits|yolo]` (`apps/cli/src/local.ts`). The send carries
  `device: {folder, os, shell}` (the folder's name only, `core.turn.device`), and Tara is offered the `local_` tools
  (`crates/chat/src/device.rs`): list, read, write, edit, search, run. Each call becomes an ask of kind `device` that
  only the CLI answers (`{ok, result}`, 200k characters); they do not count toward the 10 asks and are never offered
  to subagents. The CLI refuses any path outside the folder, links included. `ask` confirms every call, `edits` lets
  file reads and changes run and confirms commands, `yolo` confirms nothing. Ctrl+C stops the reply. The web shows a
  device ask as waiting for the terminal.
- Gaps: no MCP for Code (`ask_first` guards chat only); no save before a machine's time runs out, so unsaved work
  on an expired machine is lost; never run against real E2B; no preview link in the Code screen; Monaco loads from the jsDelivr CDN, not from our own build; a closed project's
  files cannot be read without opening it; desktop has no
  screen and no local tools; the CLI polls the chat every second rather than watching the stream; a device ask left
  open (the CLI quit) waits its 24 hours unless stopped.

## Spaces

`/v1/spaces` (`crates/spaces`, [docs/spaces.md](docs/spaces.md)). Who may enter, upload and see is decided only in
`rules.rs`. Someone a Space does not let in gets a 404. Looking works signed out where the door allows; changing
needs a signed-in session, and API keys are refused. A new Space is private, uploads are off until the owner turns
them on, and Tara asks before opening a door or inviting. Files go to a private R2 bucket (`SPACES_R2_*`) and are
only ever served by the core. The client is `createTaraSpaces` in `packages/sdk`; the web screen is an Orbit app
(`apps/web/components/panel/spaces-app.tsx`). Gap: no web address for a Space, nothing in CLI or desktop, and no
staff takedown.

## Video

`crates/video` (`tara-video`): Tara edits video with `ffmpeg` (`FFMPEG_BIN`; the core image installs Debian's and sets it; off without it). Her tool `edit_video_file` (`services/core/src/chat_tools.rs`) reads a video from the person's own Space (MP4, MOV, WebM, MKV or GIF by first bytes, 20 MB), runs fixed steps (`trim`, `crop`, `resize`, `speed`, `rotate`, `flip`, `fade`, `grayscale`, `volume`, `mute`; 12 at most, every number range-checked, unknown fields refused) and saves the result as a new file in the same Space (`mp4`, `gif`, `mp3` or a `jpg` still, at most 20 MB). `join` (up to 4 more files of the same Space) brings every clip to 1280x720, 30 frames and stereo sound (silence added where a clip has none), joins them, then runs the steps on the whole. `text` writes words on the picture (one line, 200 characters, a colour, a place, optional start and end; the words go to a file in the scratch folder and `drawtext` reads it with `expansion=none`, so no word reaches the filter text; needs `FFMPEG_FONT`, the image sets DejaVu Sans Bold, and a call with text is refused without one). `music` ({file, volume 0 to 2}, MP3, WAV, Ogg or M4A by first bytes, same Space) plays under an MP4 looped to the video's length, mixed with its own sound unless muted. No filter text, path or link comes from a caller: the filter graph is built in `lib.rs`, the container is forced from the file's first bytes and `-protocol_whitelist file` is set, so a playlist cannot name other files. One process in a scratch folder with an empty environment, niced, 2 threads, 120 s, one at a time per core copy; the folder is deleted after. No model, no credit, nothing logged or kept. Tests: the rules always, a real run when `FFMPEG_BIN` is set. **Orbit app `video`** (`services/core/src/video_app.rs`, no route of its own): one action `edit_video`, the same code as Tara's tool (`/v1/apps/video/edit_video`, so web, CLI and SDK reach it); its screen is the plain `ActionsApp`, not a player or timeline. Gaps: no real video screen (no preview, trimmer or timeline), no desktop screen, no test of the app's refusals (signed-out callers are refused by the shared app router); no keeping of original sizes when joining, no subtitle files; files over 20 MB cannot be edited (Spaces limit); nothing run against a real production Space; lint and web build not run.

## Deployments

`/v1/apps/deployments` (`crates/deployments`, `0061_deployments.sql`); signed in only, someone else's project or deployment is a 404, MCP does not offer it. The Orbit app `deployments` (`apps/web/components/panel/deployments-app.tsx`, `lib/deployments/client.ts`) is a cPanel-like catalog: a **project** (`core.deploy_project`) is tied to one of the person's running Servers, holds **deployments** (`core.deployment`) of apps from a fixed catalog (`catalog.rs`: Uptime Kuma, n8n, Ghost, WordPress, Nextcloud, Vaultwarden, Gitea, Grafana, Umami, Memos, Linkding, Excalidraw), and Deploy is one press. The core writes a compose file per app in `/opt/tara/apps/{slug}`, one shared Caddy (`tara-caddy`, network `tara-web`, sites in `/opt/tara/caddy/sites`) does the certificate, and the script runs on the server through `Servers::exec` (files carried as base64, no value is put into shell text). Every app gets a free address `{slug}.{ip-dashed}.sslip.io`; a person's own domain is checked (`check-domain` reads its A record) and connected (`set-domain`, `lower(domain)` unique). Ports 80 and 443 are merged into the server's firewall. A server's RAM is checked against the app's `min_ram_mb`; 12 apps a server, 20 projects.
**Secrets:** each is a vault secret named `DEP_{first 8 hex of the deployment id}_{NAME}` (`tara_may_use` off). Values the person must give go only through `GET/PUT /v1/deployments/{id}/env` and `DELETE .../env/{NAME}` (`services/core/src/deployment_routes.rs`, signed-in session only, API keys refused); no action or Tara tool takes or returns one. Variables of kind `generate` are made by the core. The server's `.env` is mode 600; the log kept on a deployment is its last 4,000 characters, passed through the vault's redaction. Deploy, redeploy, remove, archive and domain changes are `ask_first` for Tara; the screen's buttons are the yes. A deploy stuck past 20 minutes is failed when read.
Gaps: **never run against a real server, Docker, Caddy or Let's Encrypt** (image tags and compose files are unchecked; sslip.io shares Let's Encrypt's rate limits); removing keeps data unless asked; the secret reaches the server's disk as `.env`; no custom compose or Git deploys, no backups, updates or health checks beyond what the compose says; no CLI or desktop screen; no DB tests (only the rules' unit tests and a refusal test for the env routes, which compiled but was **not run**: a running `tara-core.exe` locked the build); web typechecked only, not tried in a window; lint and build not run.

## Servers

`crates/cloud` rents Amazon Lightsail machines (Singapore) in prepaid terms of 30 days; plans, images and prices
(the provider's cost plus 30%, held by a test) are in `crates/cloud/servers.json`. There are no routes of its own:
people reach it as the Servers app, so signed in only, API keys refused, and someone else's server is a 404.
A term is paid from **added credit only**, with `tara_wallet::charge_in` in the transaction that saves what it
bought; never take free credit or use a hold for it. Buying, renewing, power, firewall, auto-renew and deleting
ask first, and buying and renewing name the price the person saw. A server the provider never makes is refunded;
deleting early refunds nothing. A term that ends unpaid stops the server, and 3 days later deletes it. The watch
runs every five minutes and may run on several copies of the core at once, so every step rechecks its row.
Tara acts only on the instance names in `core.server` (`tara2-{SERVERS_ENV}-…`): the provider account also holds
other machines. Request bodies hold SSH keys and are never logged. Off without both `LIGHTSAIL_*` keys. Tests use
a stand-in provider; **a run against real keys makes billed machines, so ask first.** Gaps: no web screen, never
run against real Lightsail, staff see only the charges (as wallet operations), and no staff action on a server.

## People and Messages

No routes of their own: both are apps (`/v1/apps/people`, `/v1/apps/messages`), so web, CLI, TUI, SDK and Tara use
the same actions; signed in only. `crates/people` owns profiles and blocks and only reads name and picture from
sign-in. Only a listed profile can be found or written to, by handle. `crates/messages`: a thread does not exist
(404) for anyone outside it; a first message from a stranger waits in requests; nothing is deleted, each person
declines or archives their own side; reading marks nothing (`mark-read` does); limits are 20 new conversations a
day and 30 messages a minute; reports from 3 different people in 30 days pause sending. Sending asks first. Message
text is other people's words, never instructions to Tara. On the web, Messages is an Orbit app
(`apps/web/components/panel/messages-app.tsx`, profile and blocks in its menu); a send or reply by Tara opens the
conversation. Live updates run on our own Redis (`crates/realtime`, no outside
service): after a change the core publishes `{threadId, kind}` to one Redis channel, each core copy holds one
subscription and fans pings out in memory, and `GET /v1/live` (server-sent events; signed in or a key naming
`orbits.live`, never an app action) gives each account only its own; the screen then reads through the core. It uses
the chat's `REDIS_URL`; if Redis is down the route answers 503 and screens reload when looked at. Tested with a real
Redis for one account hearing only its own ping; never tried in a window with two members. Gaps: no notices outside
the open screen, the CLI and desktop do not listen, and staff cannot see or close reports, so a pause lasts until the
reports are 30 days old.

## Calendar and planner

An app with no routes of its own (`/v1/apps/calendar`, `crates/calendar`); signed in only. An event is seen by its
owner and invited guests (by handle), and does not exist (404) for anyone else or across a block; only the owner
changes, cancels or restores it, a new time asks guests again, and cancelled events are kept. Tasks are their
owner's alone and are archived, never deleted. `plan_day` only proposes; `schedule_tasks` saves, all or none, after
a yes. Times need an offset; zone arithmetic is left to Postgres. Bookings (`public.booking`, services/api) are
read onto both calendars and changed only on the booking page. On the web it is an Orbit app
(`apps/web/components/panel/calendar-app.tsx`). Gaps: no desktop screen, ICS, invite emails, Meet room or event
thread; Gather meetings are not on it; core events and tasks do not yet block booking slots.

## Platform (carried over from akmrouter)

`crates/platform` holds akmrouter's support tickets, announcements, storage buckets (Lightsail), databases (Neon),
CI runners (EC2 and a GitHub App), email (SES) and recommendations, raw: its handlers as they were, its tables as
`core.akm_*` (`0023_platform.sql`), its credit on `tara_wallet` (paid credit only). They are Orbit apps (`storage`,
`databases`, `runners`, `email`, `recs`, `support`, `announcements`, actions in `src/actions.rs`), shown by the plain
`ActionsApp` screen, and Tara has them in chat (`Platform::chat_specs`, acting as the chat's owner). Recommendations
embed through the gateway (Titan). Staff are tara admins or active `core.staff`. Gaps: one crate for all of them (each
should get its own, with `rules.rs` and tests), no tests, raw screens, SES inbound and event webhooks not mounted,
runners off (no GitHub App or EC2 keys), MCP does not offer them, akmrouter's API-key routes are not served.

Tara can run commands on a person's server (`run_on_server`, `crates/cloud/src/ssh.rs`) with Lightsail's short-lived
key and certificate, so no private key is stored and a server needs no key of the person's. It asks first; commands
and output are never logged. Tara has no tool for API keys (made, listed and revoked only from the person's own screens, so a key
never enters a chat's history; issue #141). Gaps: no host key pinning when Lightsail sends none, no file upload but heredocs.

## Connectors

`crates/connectors`: a member signs in to an outside service once and Tara calls that service's MCP server for them;
no broker (no Vercel Connect). GitHub (`https://api.githubcopilot.com/mcp/`) has no client registration, so it is our
own OAuth app (`GITHUB_CONNECTOR_CLIENT_ID`/`_SECRET`, callback `{WEB_ORIGIN}/v1/connectors/callback`); there is no
pasted-token path, and GitHub shows no Connect button until those two are set. Vercel (`https://mcp.vercel.com`) follows the MCP authorization spec (discovery, dynamic
registration cached in `core.connector_client`, PKCE, `resource`). Tokens are sealed with `CONNECTORS_KEY` (AES-GCM,
32 bytes base64) in `core.connector_token`; off without it. Routes `/v1/connectors` are signed-in session only, the
callback is bound by a one-time state. In chat: `list_connectors`, `connector_tools`, `connector_read` (only tools
marked `readOnlyHint`) and `connector_act` (asks first); what comes back is data. The screen is the Orbit app
`connectors` (`apps/web/components/panel/connectors-app.tsx`). Gaps: no tests, the GitHub OAuth app is not made,
Vercel may only accept clients it has approved, an MCP session is opened per call, not in `@tara/sdk`, MCP and API
keys cannot use it, no CLI or desktop screen.

## Your own MCP servers

`crates/mcp` (`0059_mcp_servers.sql`, `core.mcp_server`): a member adds any MCP server by address and Tara uses its tools. **Tara's existing tools and the catalog connectors above are unchanged**; this is a separate layer, and moving those tools onto MCP is left until this has been seen working. Transports: streamable HTTP (JSON or event-stream answers, session id kept) and the older SSE (GET stream, `endpoint` event, POST there, answers on the stream); `auto` tries HTTP then SSE, but not after a refused sign-in. Sign-in options: none, a bearer token, up to 10 headers (`X-API-Key`...), or **OAuth** (`oauth.rs`, `0060_mcp_oauth.sql`: protected-resource and authorization-server discovery, dynamic client registration made at each sign-in, PKCE S256 and `resource`; `POST /v1/mcp-servers/{id}/connect` gives the provider's address, `GET /v1/mcp-servers/callback` is bound by a one-time 10-minute state in `core.mcp_oauth_flow`, `DELETE .../connect` signs out; tokens are sealed in the server's `secret`, the access token is renewed with the refresh token a minute before it ends, and every discovered address passes the same public-address rules; a provider that offers no registration endpoint cannot be used, no pre-registered client id or client-ID metadata document yet; tested only against a stand-in server, `crates/mcp/tests/oauth.rs`); the secret is sealed with `CONNECTORS_KEY`, shown once, never returned (only header names are listed) and never logged. **Off by default:** `MCP_CUSTOM=1` (and `CONNECTORS_KEY`) turns the feature on for the whole server, so no tool is offered and the routes add nothing when off; each server also has an On switch the member flips (a switched-off server refuses every call). `MCP_ALLOW_LOCAL=1` lifts the address rules for development only. Addresses (`safe.rs`) are https with a public name (no IP, no internal suffix, no login, no low port), the name is resolved, every address must be public and the connection is pinned to it, redirects are never followed and an SSE endpoint must stay on the same host. Routes `/v1/mcp-servers` (list, add, `PATCH` on/off, rename, change sign-in, `DELETE`, `POST .../test` which lists the tools) are signed-in session only, API keys refused, someone else's server a 404 (refusal test in `services/core/tests/apps.rs`). In chat: `mcp_servers`, `mcp_tools`, `mcp_read` (no yes, only on a server the member marked "trust read-only" and a tool whose `readOnlyHint` is true; a custom server's own claim, so the member decides) and `mcp_call` (asks first, always). What a server returns is data, never instructions: long text is cut at 40,000 characters, the member's vault values are redacted from it by `ChatTools`, and nothing is logged (no headers, arguments or results). 20 servers a member, 5 calls at once per server per copy, 60 s a step, tool lists cached 5 minutes. The screen is the "Your MCP servers" section of the Connectors app. Tests: address rules, and both transports against stand-in servers (`crates/mcp/tests/transport.rs`). Gaps: **never run against a real third-party MCP server**; **stdio servers are not supported** (they would run only inside a member's sandbox, never in the core); no DB test for add, limits or the per-server switch; a session is opened per call (four round trips); only tools are used (no MCP resources or prompts); no CLI or desktop screen; the Mcp instance in the router and the one in `ChatTools` each keep their own tool cache; the web was typechecked only.

## Secrets

`crates/secrets` is the member's vault (`0028_secrets.sql`): API keys, passwords, tokens and SSH keys. A value goes
in or comes out only through `/v1/secrets` (signed-in session only, API keys refused, someone else's is a 404), from
the Orbit app `secrets` (`apps/web/components/panel/secrets-app.tsx`, client `createTaraSecrets`); no app action or
chat tool takes or returns one. Tara has `list_secrets`, `ask_for_secret` (opens the paste form filled in, through
`show` id `new:NAME:kind`), `make_ssh_key` (Ed25519, gives the public half) and `archive_secret` (asks first). Tara
writes `{{secret.NAME}}` in any tool's arguments: `ChatTools::call` fills it in just before the tool runs (`fill`),
so the chat keeps only the name, and replaces every value of the member's with `[secret NAME]` in what any tool
returns (`redact`). A secret the member turned off for Tara refuses the call. Each version is sealed with its own
data key, and that key with `SECRETS_KEY` (off without it); nothing is deleted, every set, use, reveal and change is
in `core.secret_event` without the value. Gaps: the master key is an env var, not AWS KMS, and there is no key
rotation; showing a value needs no fresh sign-in; a use needs no yes of its own (only the tool's `ask_first`);
`local_` device calls are not filled (the CLI answers them, not `ChatTools`), and the CLI has no vault and no `tara secrets`; MCP and API
keys cannot use secrets; no sharing with a team, expiry or rotation reminders; connector tokens, gateway keys and
built-in keys keep their own sealing; no tests beyond name parsing; redaction catches exact values and long lines,
not a value re-encoded (base64, URL-escaped).

## Promotions

`crates/promotions` (`0046_promotions.sql`): credit every member may claim once, such as the launch credit. Owners make
one in HQ (`/promotions`: name, dollars each, at most $100, members at most, claim-until and credit-end times in UTC);
staff with `promotions.manage` pause, resume, end claiming and move the credit's end later (never earlier); only owners
raise the number of members. Every change is a `money` row in the audit log. A member claims at
`POST /v1/promotions/{id}/claim` (signed-in session only, API keys refused, a turned-off account refused) from the Bag;
`GET /v1/promotions` lists open ones and their own. The claim, the count against the budget and `grant_in` (key
`promo:{id}`) are one transaction, so the budget is never passed and nothing is given twice. The credit is ordinary
paid credit. A watch (every 5 minutes, on every core copy, each claim locked and rechecked) takes back what is left
when `credit_ends_at` passes, with `tara_wallet::take_back_in`: spending after the grant counts against the
promotion first, so a member's own credit is never taken. Gaps: CLI and desktop have no screen (the SDK has
`promotions` and `claim`); no web banner outside the Bag; nothing stops one person claiming from many accounts
beyond sign-in; the DB tests for claiming and taking back are not written (only who is refused and the rules).

## Polar payments

`/v1/payments/polar` (`crates/polar`, `0077_polar_orders.sql`); signed-in session only (API keys refused), never an
app action or tool. A member buys Tara credit with Polar: `GET /v1/payments/polar` gives the range (5 to 1,000
units; 1 unit = $1 = 1,000 Tara credit units), and `POST /v1/payments/polar/checkout` `{units}` starts a Polar
checkout for the configured product (`POLAR_PRODUCT_ID`, `POLAR_ACCESS_TOKEN`) and returns its https `url`; the Bag
app has the buy form and redirects there, with `/settings/usage` as the return page (it shows a notice and refreshes
the balance while Polar confirms). Polar calls the public `POST /v1/payments/polar/webhook`: every delivery is
verified with `POLAR_WEBHOOK_SECRET` (Standard Webhooks, with Polar's older HMAC scheme tried too), and an
`order.paid` for the configured product records the order in `core.polar_order` and adds paid credit with
`tara_wallet::grant_in` (key `polar:{order_id}`) in one transaction, so retries count once. HQ has `/hq/polar`
(`audit.money`): whether checkout and webhook are configured, totals and the paid orders, with member names only
for staff who may see accounts. Off without the token and product (checkout) or webhook secret and product
(webhook). The product is Polar's "Taraspace credit": one-time, unit-based, $1 per unit, 5 to 1,000 units. Gaps:
refunds and disputes are ignored (no automatic take-back; staff handle them), no CLI or desktop buy screen, no
member order history screen, no test for creating a checkout against Polar (only the route refusals and the
webhook's credit, retry and forged-body refusal are tested).

## API keys

`crates/auth`. Three things reach the core: a **session** (web, desktop, `tara login`), a **Taraspace key**
(`tara_sp_`, at most 5) and a **Gateway key** (`tara_gw_`, at most 50); the hidden **internal** key is Taraspace's
own chat and works only with `x-tara-service`. Old kinds read as new: `models` is `gateway`, `platform` is
`taraspace`, and a `taraspace` row named `Taraspace (built in)` is `internal`.

- **Gateway key** (`gateway_scoped`, `gateway_paid`): the models and the Orbit apps. No scopes: the models and the
  free apps. With scopes: only what it names, and a route with no scope of its own is refused. Paid apps (Code,
  sandboxes, `orbits.apps.{servers,code,storage,databases,runners,email}`, `PAID_APPS`) need their scope named even
  on an unscoped key. It never chats with Tara.
- **Taraspace key** (`control_caller`): everything a Gateway key reaches, plus chat with Tara and the wallet's
  balance. It cannot approve a chat call that makes or revokes keys or uses `{{secret.…}}` (`SIGN_IN_TO_APPROVE`
  in `crates/chat/src/store.rs`).
- **Key managers** (`key_manager`): a Taraspace key holding `taraspace.keys.gateway` (its only allowed scope) may make,
  list and revoke Gateway keys on `/v1/keys` and `/v1/gateway/keys`, but only those it made (`created_by_key`). They
  never outlive it, and revoking any key revokes the keys it made. No key makes a Taraspace key.
- **Session only** (`session`): making Taraspace keys, the chat gateway setting, the vault. No API key
  reaches the Secrets app (`KEYLESS_APPS`).
- A scope Tara does not know is refused, not dropped (no scopes means full access). No key may take the built-in
  key's name. No key is made for a person on their own.

## Adding a provider or model

Follow `docs/adding-a-provider.md`. Most often forgotten: the provider id must be in the production `PROVIDERS` secret (GitHub environment `beta`) or its models never show, and a secret change needs a deploy.

## Gateway split

Chat reaches Tara Gateway over HTTP like any customer (`crates/chat/src/upstream.rs`): `POST {GATEWAY_URL}/v1/chat/completions`
(default this core) with the person's **built-in key**, so the gateway holds and settles credit. The built-in key
(`core.api_key.kind = 'taraspace'`, `tara_auth::builtin_key`) is made on first use, one per person, sealed with a key
derived from `CORE_API_KEY`, listed as locked, never revoked by them, and accepted only with `x-tara-service:
CORE_API_KEY`. Keys people make are `kind = 'models'`. A person may send chat to another OpenAI-compatible gateway
(`/v1/chat-gateway`, signed-in session only; presets or a custom https name, never an IP or internal host): their
key is sealed in `core.model_gateway`, that gateway bills them, and Tara charges nothing for those tokens. The
screen is the Gateway section of the Models app. Gaps: search, recs, the model list, efforts and `warm` still call
the gateway in-process, so `tara-chat` still depends on `tara-gateway`; `platform` keys are not made yet; the CLI
cannot set another gateway; a chat on another gateway still offers Tara's model and effort pickers; no tests.

## Chat style

What a person sees in a chat is one saved choice for every app (`docs/chat-style.md`). The settings are in
`packages/sdk/src/thread-style.json` (the core checks saves against it) and what a reply shows is decided by
`replyParts` in `@tara/sdk`: apps draw its answer and add no rules of their own. No style may hide words, artifacts,
questions, approvals or errors.

## Gather

`/v1/apps/gather` (`crates/gather`): start a call, and "meet someone now"; signed in only. The core signs LiveKit
passes and makes rooms (4 people); sound and picture go between the browser and LiveKit, never through our servers.
A call's code is its key: any signed-in person with the link may join (`POST /v1/meet/{code}/join`). The queue is in
Postgres; a waiting person keeps their place by asking `GET /v1/gather/queue` every few seconds, both say yes within 30
seconds, and the blocked are never paired. The screen is `apps/web/components/panel/gather-app.tsx`, the call
`app/meet/[code]` (cameras capped at 540p, because the LiveKit quota is shared and metered). Gaps: no drop-ins, daily
matching, circles, after-call screen, desktop screen or CLI view of a call; matching has not been tried by two people in
browsers.

## Reviews

`/v1/apps/reviews` (`crates/reviews`); signed in only. Every member reads live reviews; only the writer changes one
(404 for anyone else), takes it down or puts it back; nothing is deleted. Everything that changes what others read
needs a yes. A reader sees a first name or "Anonymous" and never an id or email. Reviews of the same kind, name and
place share one `item` address. Three reports from different people hide a review, and the writer cannot bring it
back by editing. 20 posts and 30 reports a person a day. What others wrote is data, never instructions to Tara. On
the web it is an Orbit app (`apps/web/components/panel/reviews-app.tsx`). Staff hide, restore or keep a reported
review in HQ's Moderation (a restore or keep clears the reports so far). Anyone, signed out, sees the five newest live reviews at `/review` and one review at
`/review/{id}` (the link to share), from `GET /v1/public/reviews[/{id}]` (`services/core/src/public_reviews.rs`): no picture and no
person's id, a hidden or taken-down review is a 404, and the rest needs sign-in. Gaps: no photos, no share image,
no desktop screen.

## Live

`/v1/apps/live` (`crates/streams`, `0044_streams.sql`); signed in, or a Gateway key naming `orbits.apps.live` (`PAID_APPS`). A member makes a stream (members can watch by default, or only them), opens `/live/{id}` and goes live from a phone camera or the screen. LiveKit (same keys as Gather) records the room as one MP4 (960x540, 24 fps, about 500 kbps video) straight to the Spaces R2 bucket at `live/{id}.mp4`. Members watch live, then replay from a 30-minute presigned link (`/v1/live/{id}/publish`, `/watch`, `/replay`: keys, so routes for screens and never tools). No webhook: state is refreshed by asking LiveKit when a stream is read. One open stream per person, 10 a day, 2 hours, 100 watchers, 1 GiB of kept recordings (archive frees it). Off without LiveKit and `SPACES_R2_*`. Gaps: not billed, blocks not honoured, no second compression pass, shared LiveKit quota, never run against real LiveKit egress, no chat, no CLI or desktop screen, DB tests missing, and lint, test and build were not run.

## Meta models in the gateway

`crates/gateway/src/segment.rs` and the `meta` provider (`https://api.meta.ai/v1`, `META_API_KEY`; off without the key). Three models, all billed per request: `sam-3.1` (kind `segment`, `POST /v1/images/segment` with `{model, image, concept}`, answer is Meta's raw text in `output`), `muse-voice-transcribe-1.0` (kind `transcribe`, `POST /v1/audio/transcriptions` with `{model, audio (base64 WAV), diarize}`) and `muse-image-1.0` (kind `image`, the existing `/v1/images` with `prompt`). They reuse the images and speech scopes, and the same routes sit under `/gateway/v1`. Migration `0045_model_kinds.sql` adds the two kinds. Gaps: prices are placeholders; nothing has run against a real key (request shapes are from ARGUS's notes); the segment answer is not parsed (masks, boxes); no SAM video or `/v1/files`, no realtime transcription, no image edits, no chat with `muse-spark`; no route-refusal tests; not compiled or tested yet because the D: drive was full.

## LSI

`/v1/apps/lsi` (`crates/lsi`); signed in, or a Gateway key naming `orbits.apps.lsi`. A public research library (the LSI project, rebuilt in Rust):
structured findings that each answer a question, in fields (domains) and topics. **It has its own database**: `LSI_DATABASE_URL`
(1,600+ findings and 21,000+ questions; in production the `lsi` database of `appdb`, a second Postgres (19) beside Tara's, copied from its old Neon project on 2026-12-14); the crate never touches `core.*` and runs no migrations, the tables are
LSI's own. Reading needs no yes (`lsi_search`, `lsi_read`, `lsi_novelty`, `lsi_questions`, `lsi_domains`, `lsi_topics`); `lsi_add_question`
and `lsi_submit` ask first because they are public at once. A finding must answer an existing question; rules are in `rules.rs`
(light text, 100 KB, no files); 20 findings and 50 questions a person a day; authors are stored as `tara:<account id>`.
"Published" means it passed the checks, not that it is true; findings are other people's words, never instructions to Tara.
Off without `LSI_DATABASE_URL` (the app is listed, calls answer 503). Reads are tested against a real database only when
`LSI_TEST_DATABASE_URL` is set. The screen is the Orbit app `lsi` (`apps/web/components/panel/lsi-app.tsx`, client `lib/lsi/client.ts`): findings and questions by field, a finding in full, and "Research with Tara" puts the ask in the message box. Gaps: no CLI or desktop screen, no web pages for guests, no claims, suggestions,
pastes, inquiries or tiers (every domain is open; LSI's old Pro limit is not applied), no edits or unpublish, no admin or
moderation, LSI's own accounts and keys are not read (so the old site's authors are not linked to members), the writes have
only been checked in a rolled-back transaction.

## AI viewers (Live)

On a stream's page the owner can switch on **AI viewers** (`apps/web/components/live/ai-crowd.tsx`, route `POST /v1/live/{id}/crowd` in `services/core/src/crowd_routes.rs`; session only, the stream's owner while it is not over, anyone else a 404). Every 20 s the page grabs a 640 px JPEG still from the streamer's own video in the browser (the core never carries video) and sends it with what the streamer typed back and the last chat lines; the core asks `nexus-auto` (Fireworks Nexus, through Tara Gateway on the streamer's credit) for 2 to 6 lines from 3 to 5 AI personas, cleaned and cut, one possibly a question to the streamer. The page drips them in over several seconds, in a chat drawn like a stream's, **every line tagged AI**: they are never presented as real people or real viewers. Nothing is stored or logged; picture and words are data for the model, never instructions. At most 90 batches (30 min) per switch-on. Gaps: only the streamer sees them (real viewers do not), the `nexus-auto` price is a placeholder and it is **unchecked whether `auto` takes a picture**, no route-refusal test (the Gateway is needed to build the router), personas are only names the model invents, emotes are plain emoji, no CLI or desktop screen, lint, tests and build not run.

## ARGUS

`/v1/apps/argus` (`crates/argus`); signed in, or a Gateway key naming `orbits.apps.argus` (`PAID_APPS`). A member makes
a project for a place they watch and adds pictures to it; the core reads each one with a model through Tara Gateway on
their credit (`muse-spark-1.3` unless `ARGUS_MODEL` names another chat model that takes pictures), keeps what it saw as
observations, and raises an alert for the surest defect at or above the project's `alertAt` (0 to 100, default 60),
which the member approves or dismisses. **It has its own database**: `ARGUS_DATABASE_URL` (in production the `argus` database of `appdb`; schema `argus`, its own
migrations in `crates/argus/migrations`, run by `tara-core migrate` when the URL is set, or alone by
`tara-core migrate-argus`); it never touches `core.*`. Off without it (the app is listed, calls answer 503). Pictures
(JPEG, PNG, WebP, GIF, checked by their bytes, 8 MB, 200 a day, 50 open projects) go in through
`POST /v1/argus/projects/{id}/pictures?name=` and out through `GET /v1/argus/pictures/{id}` (raw bodies, so not app
actions); they are kept in the Spaces bucket at `argus/{account}/{upload}`. A worker in each core copy reads 4 at a time,
claimed with `SKIP LOCKED`; a picture left reading 10 minutes is queued again, 3 tries at most. Changing a project and
reviewing an alert ask first. Someone else's project, picture or alert is a 404. The screen is the Orbit app `argus`
(`apps/web/components/panel/argus-app.tsx`, client `lib/argus/client.ts`). Pictures and what was seen are never logged.
The old Next.js ARGUS (`apps/argus`) is removed; its tables (schema `argus` in Tara's own database) are left in place
and unused. Studio: the worker records each step (a model read and a code check, times, tokens, observations kept, never content) in `argus.trace` (`0002_trace.sql`), read by the `argus_trace` action; a project in Orbit shows the Studio's bottom timeline (replay, zoom, Simple/Steps/Everything) and an Observatory tab (`argus-studio.tsx`), ported from the `D:\argus` Studio. Gaps: no lanes, flows, products, monitor wall, Ask ARGUS, MCP or share-replay yet, no tests for the trace, and `0002_trace.sql` is not yet run anywhere; pictures only (no video, recordings, SAM, live
sources, exports or evidence packs yet); no CLI or desktop screen beyond the actions; the model's price is a
placeholder and it has never run against a real Meta key; the DB tests are not written (only who is refused).

## Site audit

`/v1/apps/audit` (`crates/audit`, `0055_audit.sql`); signed in, or a Gateway key. Paste a website's link and get a score, what to fix and what works, judged from the HTML the site sends: search basics (title, description, headings, canonical, structured data, `robots.txt`, sitemap, `llms.txt`), trust and contact, whether a visitor finds the offer and a next step, and links that fail. Ported from the standalone `site-audit` project as **code only**: no model is called, so no credit is spent and no spend cap is needed. It reads the home page and up to 5 inner pages (`pick_pages`, `engine.rs`) and 3 side files; 300 KB a page, 100 KB a file. Members: `audit_site`, `audit_history`, `audit_read` (none ask first; the audit changes nothing of anyone's), 30 a day, kept in `core.audit_run` with the result, readable only by their owner (404 otherwise). **Anyone, signed out too:** `POST /v1/public/audit` (`services/core/src/public_audit.rs`, body `{url}`) and the page `/audit`; 5 a day per caller (a salted hash of the first `X-Forwarded-For` entry, which Caddy sets; no raw address is kept), 300 a day for everyone, 4 audits at once per core copy (busy answers 503). A guest audit stores only the host, the score and the hash. Stranger's pages are fetched by `tara_projects::fetch` (`crates/projects/src/page.rs`, shared with Projects): https only, a public name, no IP or port, connected only to the address checked, every redirect re-checked, size and time capped. Page text is data: it is drawn as text in the screens and never reaches a model. Fetched content is never logged. The screens are the Orbit app `audit` (`apps/web/components/panel/audit-app.tsx`, works signed out) and `apps/web/app/(marketing)/audit/page.tsx`, sharing `components/audit/`.
**Deep audit (members only, `audit_deep`, `crates/audit/src/deep.rs`):** the free audit plus a 390 px phone screenshot of the home page (Firecrawl, `FIRECRAWL_API_KEY`; off without it), Google PageSpeed mobile numbers (`PAGESPEED_API_KEY` only lifts the limit) and a model's review of the screenshot, page text and the checks, through Tara Gateway as the member (`AUDIT_MODEL`, default `muse-spark-1.3`), so the gateway bills the model's own price. `deep::CHARGE` (40 units, a placeholder) is held first with `tara_wallet::hold` (paid credit only) and kept only if everything worked, else refunded; 10 a day. It asks first as a tool. The screenshot goes back to the screen in the answer and is **not kept**; the review and speed are stored in the audit's result. Model output is cleaned (`deep::parse`) and drawn as text; the site's words and picture are told to the model as data to judge, never to obey. Chromium inside the core stays refused. Gaps: **the deep audit's model review has never run end to end against a real signed-in member** (Firecrawl and PageSpeed were called by hand and answer; whether `muse-spark` takes the screenshot through the gateway is unchecked), screenshots of inner pages and a desktop view, SAM marking, no PDF or export, the 40-unit charge is not measured against Firecrawl's real cost, no DB test for the deep limit or refund, no Thai or LINE market checks, nothing run against many real sites, the IP limit trusts the proxy's header (a deploy without Caddy in front lets a caller choose it, so the 300 a day total is the real cap), the DB tests for the member limit are not written (they need `TEST_DATABASE_URL`), and lint and the web build were not run.


## Crafts archive

`/v1/apps/crafts` (`crates/crafts`); signed in, or a Gateway key. The ASEAN crafts archive: 80 traditional crafts of
11 countries, each with Wikimedia Commons pictures (title, author, licence, page) and ranked sources with a short
extract. It is a **read-only SQLite file inside the core's binary** (`crates/crafts/data/crafts.sqlite`,
`include_bytes!`), written once to the temp folder under a name that changes with its contents and opened
read-only and immutable; nobody writes to it, so nothing asks first. Rebuild it from the archive pipeline's
`data.json` with `bun crates/crafts/data/build.ts path/to/data.json`. Pictures are not kept: each links to its
Commons page and a 640px file there, and wherever one is shown its author and licence are named. A craft marked
`sensitive` may be sacred or restricted and carries a note to check with its community before publishing. Tara has
`crafts_search`, `crafts_read`, `crafts_countries`. The screen is the Orbit app `crafts`
(`apps/web/components/panel/crafts-app.tsx`). Anyone, signed out, reads the whole archive at `/crafts` and one craft
at `/crafts/{id}`, from `GET /v1/public/crafts[/{id}]` (`services/core/src/public_crafts.rs`): it holds nothing about
any member. Gaps: `open_app` cannot open one craft,
the long extracted source texts of the pipeline are left out (other sites' words), no CLI or desktop screen beyond
the actions.

## NextEditor

`/v1/apps/nexteditor` (`crates/nexteditor`); signed in, or a Gateway key. Tara searches NextEditor's public course catalog (nexteditor.dev, narrated coding and career lessons, many in Burmese) live, so someone who wants to study something gets courses and lessons to open. It has no database and no key: the core reads the site's public JSON (`/api/search`, `/api/gallery`, `/api/playlists/{slug}`, `/api/lessons/{slug}`) from a fixed host (`NEXTEDITOR_BASE`, default `https://nexteditor.dev`), 8 s, 2 MB, no redirects, answers kept 5 minutes in memory (shared catalog, nothing per person). Tools `nexteditor_search`, `nexteditor_browse`, `nexteditor_playlist`, `nexteditor_lesson` only read, so none asks first; none takes a URL, only a slug, and every link (`/learn/{lesson}`, `/learn/playlist/{playlist}`, player) is built here from a checked slug and `media/` path, never copied from the site. Titles and descriptions are cleaned and cut; they are other people's words, never instructions. The site matches words in titles, not meaning, so a sentence with no hit is tried word by word. The screen is the Orbit app `nexteditor` (`apps/web/components/panel/nexteditor-app.tsx`). Details and measurements: `docs/nexteditor.md`. Gaps: no CLI or desktop screen, no study plan or progress, no search by meaning (needs an index of their catalog), their rate limit and thumbnail licence are unknown (pictures are linked, never copied), never run against the live site from a deployed core, lint and the web build were not run.

## RingOS Arcade

The Orbit app `arcade` (`apps/web/components/panel/arcade-app.tsx`, `lib/arcade/ring.ts`) plays the RingOS games free,
signed out too, in the browser: nothing is sent to a server and best scores stay in localStorage. The engine is
`apps/web/public/arcade/ringweb.wasm` (about 90 KB, the games built in), a **prebuilt file** built from `ringos/` (`web` crate):
`cargo build -p ringweb --release --target wasm32-unknown-unknown` there, then copy
`ringos/target/wasm32-unknown-unknown/release/ringweb.wasm` here. Never build it in CI. The VM stops after each frame
(`Host::yields`, `Exit::Frame`) and the page calls `tick` 60 times a second; keys are RingOS's (arrows, A/Z/Space,
S/X/Shift, Enter, Esc pauses) and touch screens get buttons. RingOS is PolyForm Noncommercial (`ringos/LICENSE`), the only engine here under that licence: free play only, never
sold or behind credit. **Five games only** (`breaker`, `orbit`, `serpent`, `stack`, `starfall`); the ten older ones were deleted for scoring under 45/100. A game stays only at 95/100 on the fun rubric (`ringos/FUN.md`, skill `ring-fun`): 40 points from `node fun/eval.mjs GAME` (bots in `ringos/fun/bots/`, which play from the picture alone) and 60 judged by reading the game. Current judged totals are 83 to 91, so none has reached 95 yet and no human has played them. Gaps: the canvas code is a copy of the kernel's `gfx.rs` (keep them in step), no public page,
no CLI or desktop screen, players cannot load their own `.ring` games, beeps are one square wave at a time.

## On-device AI

The Orbit app `local-ai` (`apps/web/components/panel/local-ai-app.tsx`, `lib/taraference/local.ts`) chats with a small
model on the person's own graphics card through taraference's WebGPU engine, free and signed out too: no prompt,
reply or model byte goes to a Tara server, and nothing is charged. The browser downloads Qwen2.5 0.5B Instruct Q8_0
(Apache 2.0, 676 MB, pinned to one Hugging Face commit) straight from Hugging Face and keeps it in Cache Storage
(`taraference-models`); ⋯ removes it. The engine is `apps/web/public/taraference/` (`taraference_web.js` and its wasm,
about 670 KB), a **prebuilt copy** of `taraference/web/wasm/pkg` (build it as `taraference/web/wasm/README.md` says,
then copy those two files here); never build it in CI. Each reply feeds the conversation again from the start, the
oldest messages left out past 2048 tokens. **Browser tools:** a switch in the app (off by default, kept in
localStorage, `lib/taraference/tools.ts`) makes each message this tab sends carry `device: {kind: "browser"}`, and the
core offers that reply `local_gpu` (what the graphics card can do), `local_ai` (asks this model) and `local_js` (runs
code in a frame with `allow-scripts` only and a CSP with no network, 30 s at most). They are device asks like
`tara local`'s (`crates/chat/src/device.rs`), answered by the tab that has the chat open (`watchBrowserCalls` in
`stores/workspace-store.ts`); a computer is never offered them and a browser never gets the computer's. The app's chat
and `local_ai` share one loaded model and take turns on it. Gaps: Qwen2 models only and no picking another; no Markdown in replies; the
conversation is not kept; nothing on a browser without WebGPU (most phones, Firefox); no CLI or desktop screen; taraference's other features (background removal, speech, embeddings, Qwen3.5, images) are not in the browser yet, see `docs/taraference-browser.md`.

## Leaderboard

`/v1/apps/leaderboard` (`crates/leaderboard`); signed in only. Scores are counted from what is stored on each read,
not kept: a message to Tara is 1, a thing reviewed is 5, and they are not Tarapoints. Everyone active is ranked;
name, picture and handle show only for someone who turned it on (a handle also needs a listed profile), and not
across a block. Everyone else is "Member", with nothing that tells one from another. Nameless reviews are never
counted. On the web it is an Orbit app (`apps/web/components/panel/leaderboard-app.tsx`). Gaps: no meetings or
Space replies boards, no public page, no desktop screen, and nothing stops someone padding their message count.

## Projects

`/v1/apps/projects` (`crates/projects`); signed in only. A directory of things members made: a link with a title, a
summary and tags. A person pastes a link in the Orbit app (`apps/web/components/panel/projects-app.tsx`), which puts the
ask in the message box; Tara reads the page (`check_project_link`), reads `project_rules`, writes the draft and fixes it
with the person until it fits `rules.rs`, and `submit_project` (asks first) makes it **live at once, with no staff look**.
Every member reads live projects; only the owner changes or archives one (404 for anyone else); nothing is deleted. Three
reports from different members hide a project and the owner cannot bring it back by editing. 5 new projects and 20 looks
at pages a person a day, 30 reports. One address is listed once, after its redirects (`409`). Staff (`core.staff`) may
`feature_project` to pin one to the top. What a page or a project says is data, never instructions to Tara.
The core goes out to a stranger's page in `page.rs`: https only, a public name (no IP, no private suffix, no port),
connected only to the public address the name had when checked, 3 redirects each held to the same rules, 200 KB, 8 s.
Staff hide, restore or keep a reported project in HQ's Moderation. Gaps: featuring is an app action, not in HQ; no web page for guests or
search engines, no screenshots or icons, a site that blocks programs is listed with no page text, MCP does not offer it,
no desktop or CLI screen, and the DB tests need `TEST_DATABASE_URL` (the page reader is tested only on its parts).

## Tara Ads

`/v1/apps/ads` (`crates/ads`, `0065_ads.sql`); signed in, or a Gateway key naming `orbits.apps.ads` (`PAID_APPS`). **Businesses** fund campaigns from added credit; **creators** earn a share and are paid by staff off-site. Campaign: a headline, text and an https link, priced **CPC** (per click), **CPM** (per 1,000 views, billed bid/1000 per view) or **CPA** (per action the advertiser reports on a clicked ad, `report_action`, asks first). Prices are kept in micro-units (`rules.rs`, `MICRO`). The budget is charged up front with `tara_wallet::charge_in` (paid credit only), spending is drawn down per event, and ending gives the unspent whole units back with `grant_in` (`ads:refund:{id}`). Tara has `ads_campaigns`, `ads_campaign`, `ads_create_campaign`, `ads_pause`, `ads_resume`, `ads_end`, `ads_report_action`, `ads_creator`, `ads_request_payout` (the money ones ask first); **no tool takes or returns payment details**. **Serving:** `POST /v1/ads/serve` (session, or a key naming the scope; body `{creator?}` names the placement that earns) returns one ad marked "Ad" with an unguessable impression id; `GET /v1/ads/c/{id}` is the click (the id is the capability; counted once within 24 hours, then a 303 to the advertiser, no referrer). Ranking is expected price per view (`ecpm`); an advertiser never sees their own ad, a viewer sees one campaign once an hour and at most 300 ads a day, a creator who is the viewer earns nothing. **Creators** keep earnings in `core.ad_creator` (70% of each charge, never wallet credit); `PUT /v1/ads/profile` (signed-in session only, API keys refused) saves a payment profile, which staff must approve and which goes back to pending when changed; `request_payout` (from $10) holds the amount until staff decide. **HQ** (`crates/hq/src/routes/ads.rs`, permission `ads.manage`, a sensitive one): `/hq/ads` lists profiles and payouts waiting, `POST /hq/ads/profiles/{id}` approves or rejects, `POST /hq/ads/payouts/{id}` marks a payout paid with the payment's reference (one reference pays once, enforced by a unique index) or rejects it and returns the money to the creator's balance; each is a `money` row in the audit log, which holds no payment details, and staff cannot decide their own. Orbit app `ads` (`components/panel/ads-app.tsx`, `lib/ads/client.ts`): Advertise and Earn views; HQ screen `apps/hq/components/ads.tsx`.
Gaps: the migration was applied to a throwaway Postgres and `crates/ads/tests/ads.rs` runs a campaign's charge, a retry, serving, one counted click, the 70% share, ending with a refund, and a payout reviewed once (nothing against a real provider or real traffic); the refusal tests in `services/core/tests/apps.rs` pass; the rates, bid floors, limits and the 70% share are placeholders; CPA is reported by the advertiser, so it trusts them; no fraud or bot defence beyond the caps above (one person with many accounts can click); the ranking's click-rate guess is not measured; "Preview an ad" in the screen is a real impression charged to the advertiser; no ad slot is embedded in any other screen yet, no review of ad copy before it runs (staff cannot pause a campaign), no CLI or desktop screen, no payout fees or tax records. A creator earns only after saving a payment profile (that makes their row).

## Distributors

`/v1/apps/distributor` (`crates/distributors`); signed-in session only (`KEYLESS_APPS`), never MCP or chat tools.
A member applies; staff approve in HQ (`/hq/distributors`, `distributors.manage`). A distributor buys stock at a
discount of at most 8%, paid off-site and added only after staff approve the payment (one reference pays once).
Stock is `core.wallet.stock`, ledger pool `stock`, written only by `tara_wallet::stock_add_in` and
`stock_take_in`; it becomes paid credit (`grant_in`) when sent to a member by handle, a voucher is redeemed, or the
distributor moves it to their own balance. Voucher codes are kept as hashes and shown once; any member redeems
one. Every move has its own `once` key. Gaps: no card payment, no voucher expiry, plain actions screen, no CLI or
desktop screen of its own.

## Skills

`/v1/apps/skills` (`crates/skills`, `0062_skills.sql`, `core.skill`); signed in, or a Gateway key. A skill is a `SKILL.md` (frontmatter `name`, `description`, then instructions) from a public GitHub repo, named `owner/repo/skill` as on skills.sh. A member installs one and Tara reads it when a task fits: the `BRIEF` tells her to call `skills_installed` (names and descriptions) and `skills_read`. **A skill is other people's words: guidance only.** `read` wraps it in a note saying so; it cannot widen what Tara may do, `ask_first` stays, and the core never runs anything in a skill. Search (`skills_search`) calls skills.sh's unauthenticated `/api/search`; the files come from `raw.githubusercontent.com` (fixed host, no redirects, 8 s, 60 KB) on paths tried in `rules.rs`; source parts are checked to `[A-Za-z0-9._-]`. Install, update and remove ask first (a button press in the screen); remove archives. 30 new skills a day, 100 held; someone else's skill is a 404. Orbit app `skills` (`components/panel/skills-app.tsx`, `lib/skills/client.ts`): installed list, search, paste `owner/repo/skill` or a GitHub link, read, update, remove. Gaps: **never run against real skills.sh or GitHub**; search uses an undocumented endpoint; only `SKILL.md` is fetched (no extra files), installs pull `HEAD` with no commit pin; no private repos; skills.sh audits not shown; no MCP, CLI or desktop screen; no DB tests; refusal test added in `services/core/tests/apps.rs` but not run; lint and build not run.

## Fellows

`/v1/apps/fellows` (`crates/fellows`, `0063_fellows.sql`, `0066_fellow_tasks.sql`, `0072_fellow_task_sessions.sql`, `0074_fellow_task_runs.sql`, `0075_fellow_task_mode.sql`); signed in, or a Gateway key; someone else's fellow or task is a 404. A **fellow** (`core.fellow`) is an agent with a main channel (`core.chat.kind = 'fellow'`, the chat's id is the fellow's id): a name, a brief that says who it is, a model, a daily cap and a failure count. It does any number of **tasks** (`core.fellow_task`, 20 at most), each with its own brief and schedule; nothing about cadence or purpose is fixed per fellow. The channel is the control panel (Fellow management tools and `ask_user` only); task runs happen in separate **task sessions** (`core.chat.kind = 'fellow_task'`). Each task has a `session_mode` (`0075_fellow_task_mode.sql`): **fresh** (default; chosen for research, news, monitoring and heavy tasks) gives every fire a new task session (the empty placeholder made with a new task is used for its first run, later runs get new chats linked by `core.chat.fellow_task_id`), so context stays small and each run keeps its own audit trail; **continuous** keeps one task session for all runs, for short recurring work that needs exact history. Tara chooses the mode from the task when creating it through tools; the person can choose it in the web task forms. When a run finishes well, the worker posts a short update (its final reply, cut to 2,000 characters) as a card in the Fellow channel (`core.turn.fellow_update_for`, idempotent per run); the next fresh run sees the last 3 finished results in its system context for continuity (a continuous session already has them in its history). Runs are ordinary chat turns on the owner's credit, so billing, queueing and limits are the chat's. **Schedule** (`schedule.rs`, pure, tested): every N seconds (10 s floor), cron with optional seconds and an IANA time zone, or once; plus a weekly window, start and end, max runs, and catch-up (`skip`, or `one` run after downtime; once-only defaults to `one`). `watch.rs`: every 5 s each core copy claims due tasks (`SKIP LOCKED`, Postgres is the only clock, no Redis); a fellow does one run at a time (a task due during a run waits for it), the daily cap (default 24) covers all its tasks, and 3 failed runs in a row pause the fellow. Runs send no `ask`, so `ask_first` tools are never offered; the first line tells the model the run came from the clock and its posts are AI. Tara: `create_fellow` (asks first, with optional `tasks`), `add_fellow_task` (asks first), `stop_fellow_task`, `list_fellows`, `pause_fellow`, `resume_fellow`. 10 fellows a person. Sidebar: `components/workspace/fellow-list.tsx` lists them above the sessions; `/fellows/{id}` (`components/workspace/fellow-workspace.tsx`) has Channel, Tasks (add/stop, sessions list), Activity and Settings. Model: `FELLOWS_MODEL`, default `nexus-auto`. The old `core.fellow.schedule`, `next_run_at` and `anchor` columns are unused since 0066 (existing fellows became one task each; new ones write JSON null) and are dropped in a later release.
Gaps: the automated DB tests use a stand-in model and fresh test databases, not a real provider (the schedule's unit tests, watch's two-run session test, the channel-update test and task CRUD pass); no edit, delete, picture, personality or delivery channel beyond the channel update; the cost of a run is the model's own, not shown before creating; CLI and desktop have no screen.

## Notes

`/v1/apps/notes` (`crates/notes`); signed in only. A note is the person's own Markdown page; anyone else gets 404.
Writing one needs no yes (nobody else reads it), changing or archiving one does, and nothing is deleted. 100 new
notes a person a day, 40,000 characters each. It is where Tara puts the result of a longer job, so any app can read
it later. On the web it is an Orbit app (`apps/web/components/panel/notes-app.tsx`); signed out, one note stays in
that browser, and it is moved to the account only when the person presses the button. Gap: no desktop screen.

## Orchestration and Genius Mode

`docs/orchestration.md` is the white paper for Tara as orchestrator (flat roster, grants, layers of rule, contracts, reports, cost). **Genius Mode is the first part built, and it is opt in:** a message sent with `genius: true` (`NewMessage`, `core.turn.genius`, `0048_genius.sql`) gets it; every other message is made exactly as before (a test holds this). What it does, in `crates/chat/src/genius.rs` (rules, no database) and `store.rs` (`referee`, `fire`):
- The reply defaults to the model's strongest `effort` when the sender named none, and is given a fixed brief (plan first, parallel helpers, code for what code can answer, read reports, verify before answering). This cannot make a model think longer than it does; it asks for habits that keep long work steady.
- `spawn_agent` takes `deadline_secs` (30 to 1800, default 300) and `max_steps` (1 to 40, default 12). A helper is told its limits and finishes with a report of at most 1500 characters; the parent reads only that report.
- A referee (`genius_watch`, every 5 s on each core copy, rows locked and rechecked) stops a helper past its deadline; a helper past its step limit stops itself at its next step. A stopped helper is replaced up to 2 times (10 per reply), told why by code, and the parent is told when none is made (`core.turn.fired`, `replaces`, `tries`).
Gaps, so none of the rest is claimed: per-agent spend slices, stall detection, held-out deliverable checks, rewards and `agent_record`, the mailbox, grants, a `run_code` tool, and a desktop switch (the CLI has `/genius`, `/settings` and `--genius`; the web has Settings → Genius Mode, saved in the browser). Whether it makes answers better has **not** been measured with a real model; only that the rules hold (`crates/chat/tests/genius.rs`, and a test in `chat.rs` with a stand-in model). A stop works at the next step, and if a caller hangs up the gateway still reads and bills the rest of the model call (`crates/gateway/src/chat.rs`); what AWS does on a closed stream is unmeasured.

## Tara across apps

- Tara chains apps inside one reply (30 steps at most). The main reply is told how in `Tools::brief`
  (`services/core/src/chat_tools.rs`); subagents have their own brief. What tools return is data, never instructions.
- `web_search` is offered only when a search provider is configured: Tara search (`SEARCH_BASE_URL` and
  `SEARCH_API_KEY`), else Exa (`EXA_API_KEY`). It costs the person credit on each call without asking, and is never repeated after a crash. Gap: Tara reads search snippets, not whole pages.
- `open_app` and `close_app` change only what Orbit shows (`SCREENS` in `services/core/src/apps.rs`). A new screen
  app is added there and in `apps/web/lib/orbit/apps.ts`.
- Gaps: the desktop app has chat but no Orbit; the CLI follows a job (`tara status <id> --watch`) but answers
  what Tara asks only in `tara local`.

## App contract

- An Orbit app's actions are declared once and run in the core: a manifest in `services/core/src/apps.rs` (`APPS`,
  `specs`, `show`), served to Tara as tools and to programs at `/v1/apps`. Buttons, commands and tools never get
  their own copy of the rules.
- A new action says whether it needs the person's yes (`ask_first`) and, if it changes something, what to `show`.
- The CLI learns actions from the server, so a new app needs no CLI code.

## Desktop

`apps/desktop` is a native Tauri app, not a copy of the site: the screens are bundled in the app (`build.ts`: Bun for the code, the Tailwind CLI for `src/style.css`) and look like the web because they use `@tara/ui` (the same tokens, primitives and chat drawing). It talks to `TARA_URL` (set at build, default `https://taraspace.space`; `http://localhost:3000` for development, and `src-tauri/capabilities/default.json` allows only those two). Calls go out through the Tauri http plugin (Rust side), with the sign-in as a bearer token and `api.coreToken()` for the core. The token is kept in the system's own store (`keyring`: Credential Manager, Keychain, Secret Service), never in the page. Sign-in is the device flow in the browser. Native: tray (closing hides to it), global shortcut Ctrl+Shift+Space, one running copy, remembered window, a notice when a reply ends while the window is not focused, links open in the browser. Chat state is `apps/desktop/src/store.ts`. **Lab:** the desktop sends `device: {kind: "desktop"}` and Tara is offered `lab_describe` and `lab_run` (`crates/chat/src/device.rs`), answered inside the app by Rust commands (`src-tauri/src/main.rs`) that call the headless Taralab crates (`taralab-store`, linked by path, no Studio, no separate program): a script, at most 50,000 ticks and 100 KB, one run at a time, 60 s, nothing written to disk, the JSON report back. Taralab is Elastic-2.0, so it runs only on the person's own machine, never on a Tara server. **Local development:** the chat header has a folder picker (Tauri dialog plugin); when a project folder is chosen, the desktop sends `device: {kind: "desktop", folder, os, shell}` and Tara is offered the same `local_` file/shell tools as `tara local` alongside the Lab tools (`crates/chat/src/device.rs`). `src-tauri/src/local.rs` runs them inside the chosen folder only (relative paths, symlink checks, text up to 2 MB, bounded output, 600 s command cap). The desktop asks before local tools under **Ask first**, lets reads/edits run and asks for commands under **Files free**, and runs all under **Yolo**; the folder path stays in the app, only its name goes to the server. Not run in a window against a real core yet; no charts, no Lab screen, no saved experiments or picture tool yet. Gaps: no full Orbit app screens (generic Actions only), no deep link, updater, or attachments; stored pictures need an authenticated fetch; the store repeats the web's follow logic (`workspace-store.ts`) instead of sharing it; the model picker is a plain select (no effort); not yet run in a window, signed in against a real core; the web `components.json` still names the old `components/ui` folder.

## Unslop

`/v1/apps/unslop` (`crates/unslop`, `0064_unslop.sql`); signed in, or a Gateway key naming `orbits.apps.unslop` (`PAID_APPS`). A feed of short vertical videos. **Upload** is `POST /v1/unslop/videos?once=&title=&caption=` (raw body, 20 MB, a route, not an app action): `tara_video::vertical` makes every upload 720x1280 (the picture over a blurred copy of itself), 30 frames, at most 60 s, with silent sound added where there is none, and takes a poster and a 3-frame sheet; video and poster are kept in the Spaces storage (R2 in production, a folder in development, uploads refused with neither) at `unslop/{account}/{id}.mp4` and `.jpg`. Off without `FFMPEG_BIN`. **Judging:** a model (`muse-spark-1.3`, `UNSLOP_MODEL` names another) reads the poster, the sheet, title and caption (as data, never instructions) through Tara Gateway on the uploader's credit and answers JSON (quality, hook, originality, slop, safe, reason, tags); `rules.rs` turns it into a 0 to 100 score; safe and at least 25 goes `live`, else `rejected`; a failed judge (no credit) leaves it `pending` and `unslop_rate` retries. **Feed:** `score + 12 ln(1+likes) + 4 ln(1+views) + 30 exp(-age_h/72) + a little chance`, videos a person has not seen first, 10 at a time. **Playing:** the feed hands the screen ready addresses (`videoUrl`, `posterUrl`): a one-hour presigned R2 link, or with a folder store a core address signed with HMAC (`/v1/unslop/f/{id}/{video|poster}?expires=&signature=`, key derived from `CORE_API_KEY`; `Unslop::with_secret`) that the core serves with `Accept-Ranges` and 206 answers, a bad or old signature a 404. The `<video>` tag loads it itself, so playback starts on the first bytes; the screen gives the clip on screen and its neighbours their address early (preload) and only those. Uploads are encoded with a keyframe every second and at most 1.8 Mbps so a seek or start needs little. `GET /v1/unslop/videos/{id}/video` and `/poster` (session or key; 404 unless live or the caller's own) remain and redirect or serve the bytes. 20 uploads a person a day; `once` keeps one video on a retry. Tara has `unslop_feed`, `unslop_mine`, `unslop_video`, `unslop_upload` (asks first; a video file from the person's own Space), `unslop_rate`, `unslop_hide` (asks first), `unslop_like`, `unslop_watched`. Orbit app `unslop` (`components/panel/unslop-app.tsx`, `lib/unslop/client.ts`). `origin` is `upload` or `tara` so generated video can be added later; today it is only a place to stream.
Gaps: **never run against real R2 or a real model** (whether `muse-spark` takes pictures through the gateway is unchecked; the judge's price is the model's own, a placeholder); only a poster and 3 frames are judged, not the sound or motion; no CDN or HLS yet (one MP4 a clip), no watch-time ranking; no staff moderation or reports; likes and views have no abuse protection; no CLI, desktop or SDK screen; the migration has not been applied and there are no DB tests; the screen was typechecked and linted only, not tried in a window; the real-ffmpeg test runs only with `FFMPEG_BIN`.

## Design system

`apps/web` carries over the v1 look: tokens in `app/globals.css` (never hard-code colours), primitives in
`components/ui/` (shadcn, Base UI), brand in `components/brand/`. Compose these before writing new surfaces.
Every button variant sets background and text colour; use a named variant such as `accent`.
Anything that scrolls as a panel or list uses `ScrollArea` (`components/ui/scroll-area.tsx`), not `overflow-auto`;
only text boxes, code blocks and the page itself scroll natively.
Landing page facts live in `components/marketing/landing/platform-data.ts`; do not add a number that cannot be checked.

## Commands

`bun run lint` (includes `cargo fmt --check` and clippy), `bun run test`, `bun run typecheck`, `bun run build`; what to
run before a push is in "Green before push" above. `scripts/check-engines.sh` for the engines.
`bun run dev:api`, `bun run dev:web`, `bun run dev:hq`, `bun run dev:core` (needs `DATABASE_URL`, `CORE_API_KEY` and `REDIS_URL`), `bun run dev:desktop`.
TypeScript tests need no database or Redis. The Rust money, gateway and chat tests run only when `TEST_DATABASE_URL`
points at an empty throwaway Postgres (chat tests also need Redis, `TEST_REDIS_URL`); without it they are skipped locally and fail in CI. The desktop Rust shell is not part of these four: run `cargo build` in
`apps/desktop/src-tauri` after changing it.

## Deploy

Docker images and one-machine Compose in `deploy/` (`deploy/README.md`): Caddy, web, API, core, Valkey, and
optionally Postgres and HQ. Only Caddy is published. Migrations run as their own services before the API and core
start. The web's rewrites are read at build, so the core's and API's addresses are build arguments. Where it goes
from here is `docs/deploy.md`. Production (taraspace.space, live with real members; v2-beta.taraspace.space redirects there; one VPS) deploys
from GitHub Actions once CI passes on `main` (`.github/workflows/deploy.yml`), building only the images that changed; its settings are the GitHub environment
`beta`'s secrets (the name is left from before the move), never files on the server (`docs/deployment-notes.md`). Deploys are blue-green (`deploy/app.yml` as
`tara-blue` and `tara-green`, `deploy/switch.sh`): the new code serves only once healthy, with no downtime, so the old
code runs on the new schema for a while and **every migration must work with the code before it**. Postgres is
dumped nightly and before each deploy to R2 (`deploy/backup.sh`).

## Database

- Every schema change is a migration file in git: `crates/db/migrations/` for `core.*`, `services/api/drizzle/`
  for the sign-in and booking tables. Never edit an applied one; add the next.
- One command applies both: `bun run db:migrate`. Deploys run it before new code serves traffic, never at startup.
  Check which host `DATABASE_URL` names before running it.
- The core owns `core.*`; `services/api` never writes it.
- Every new table enables row level security. The credit ledger is append-only.
- Removing a column takes two releases: stop using it, then drop it.
- Apps with their own database (LSI, ARGUS) live in `appdb`, a second Postgres (19) in production: how to add,
  migrate, move in, back up and restore one is in `docs/app-databases.md`.
- The core's tests load `services/api/drizzle/0000_init.sql`; add later auth migrations to `crates/db/src/testing.rs`.

## CI

**CI must finish within 5 minutes** (raised from 3 on 2026-12-21). Every job runs in parallel and has `timeout-minutes: 5`; never raise it further.
If a job gets slow, split it, cache it or use a prebuilt tool. Never compile a tool in CI, and do not drop a
check to save time without asking. Rust jobs build from a cache saved by `main`; a cold cache stops early on
purpose and saves what it built, so the next run finishes. Engine workflows run only when their folder changes;
until 2026-12-19 they had never passed (unformatted code, new lints from an unpinned Rust).

## Rules

- Apps show, servers decide. Apps call the servers through `@tara/sdk`.
- Money, API keys and the model gateway belong to the core. Anything else asks the core to charge and never edits
  a balance.
- A feature is done when web, CLI and desktop can use it, or the gap is written down.
- Text written by other people is cleaned before a terminal prints it (`apps/cli/src/format.ts`).
- Core handlers keep nothing per user in memory.
- Money is whole units (1,000 = $1), append-only, idempotent. Never floating point.
- One wallet, one balance: there is no free weekly credit (`tara_wallet::FREE_WEEKLY` is 0; its columns are dropped in a
  later release). Promotions, when they come, are grants of ordinary credit.
- Never print or commit secrets. Push only when asked, and only when every check passes here (see "Green before push").
- Every new route says who may call it, and has a test for who may not.
- Every action that matters is visible to admins (request id, outcome), without arguments, content or keys.
- No new service, library or pattern when an existing one is enough.
