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
   .githooks`) runs it on every push; `--no-verify` only when the user says so ("Fast deploy" below).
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
| an engine folder (`tarafold/`, `taraference/`, `taralab/`) | that engine's workflow | `scripts/check-engines.sh` (only the engines changed against `origin/main`; name them to pick) |
| `.github/workflows/rust-engine.yml` or `rust-toolchain.toml` | every engine's workflow | `scripts/check-engines.sh` (it checks all four then) |
| anything | `security` (secret scan) | never commit a secret; `.env*` files stay out |

Rust is pinned in `rust-toolchain.toml` (CI and every machine use the same one). A new Rust brings new lints, so
it is moved only on purpose, in its own PR, after every check above passes on it. Each engine keeps its own
`rustfmt.toml`; the root's `max_width = 160` is for our crates only. Touch shared workflow files only when needed:
a change there runs every engine's checks.
CI runs the engines on Ubuntu, so a crate that needs a Linux system library gets it through the `apt` input in its engine workflow, and this Windows machine cannot catch a missing one: when adding such a dependency, add the package there too.

## Fast deploy

When the user says **"fast deploy"**, the change is checked once, on the pull request, and nowhere else. It is their
say-so for `--no-verify`, and for that change only; without the words, "Green before push" applies.

1. **Nothing runs on this machine**: no `scripts/check.sh`, push with `git push --no-verify`. Still read the whole diff
   first, for secrets above all: the repo is public, and a pushed secret is out before CI sees it.
2. Bring `origin/main` into the branch, open the PR, and label it: `gh pr edit <number> --add-label fast-deploy`.
3. **The PR's checks still run and must be green.** Red: fix it and push again. Never merge red.
4. `gh pr merge --squash --delete-branch`. On `main`, CI's `fast` job sees the label and that these exact files passed on
   the PR, skips the other jobs, and the deploy starts. If `main` moved in between, it runs every check by itself.
5. Confirm the deploy and the live site in the background, as always.

The Rust test cache is refreshed beside every deploy, fast ones too (`rust-cache.yml`). The smaller caches (clippy, Next.js)
are saved only by a normal merge or the weekly run.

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

- `apps/`: `web` (Next.js, screens only), `hq` (staff screens, own deployment, `docs/hq.md`), `cli` (CLI and TUI), `desktop` (Tauri), `android` (LinguaLocal, a reference). `packages/ui` is `@tara/ui`, `packages/sdk` the client every app uses.
- `services/core` is the Rust server, `services/api` Better Auth and booking (TypeScript). `crates/` holds the core's areas, one job each; a new area gets its own crate when it exists, not before. Only `crates/wallet` writes credit.
- `tarafold/`, `taraference/`, `taralab/` are engines, each its own Cargo workspace with its own CI. `ml/`, `tarac/` and `doorway/` are outside the Bun and Cargo workspaces.
- `config/routes.json`: providers, and the first routes and prices; the database holds them after that.

A product feature goes in its own crate in the core, never in `services/api` or a web route. Apps are screens.
Next.js here is version 16: read `node_modules/next/dist/docs/` before routing or data work.

## Area notes: read the one you touch

Each area's behaviour, limits, rules and known gaps are in one file under `docs/areas/`. **Before changing an area,
read its file** (and only those the task needs; do not load them all). After changing it, update that file in the
same change. Do not add area detail here: this file is loaded into every session, so it holds only rules that apply
everywhere. A new area gets a new file and one line below.

- `layout.md`: every folder, crate and engine in detail
- `android.md`: `apps/android`
- `interpreter.md`: `crates/interpreter`
- `chat.md`: `crates/chat`, replies, turns, context, subagents, the CLI chat screen
- `orbit.md`: `components/panel/`, `lib/orbit`, `crates/artifacts`; read before any Orbit screen
- `images.md`: Images app, editor, `/v1/images`
- `sandboxes.md`: `crates/sandboxes`, E2B, terminal, sandbox keys
- `attachments.md`: `crates/attachments`, big file uploads
- `files.md`: `crates/files`, stored text files
- `pdf.md`: `crates/pdf`, opening and reading PDFs
- `tipitaka.md`: `crates/tipitaka`, the Pali canon, own database
- `myanmar.md`: `crates/myanmar`, Yangon buses, proverbs, recipes, read live from a site whose data we may not copy
- `ml.md`: `ml/` (Python)
- `tarac.md`: `tarac/` (C training stack)
- `tarafold.md`: `crates/tarafold`, dataset analysis
- `bulk.md`: `crates/bulk`, data work, thousands of rows on our own GPU
- `design.md`: `crates/design`, `crates/pentool`, `.pen` designs, live editing
- `code.md`: `crates/code`, Code and Editor apps, git, `.env`, `tara local`
- `spaces.md`: `crates/spaces`, file storage and doors
- `video.md`: `crates/video`, ffmpeg
- `voice.md`: speaking in chat, speech-to-text providers
- `deployments.md`: `crates/deployments`, one-click apps
- `servers.md`: `crates/cloud`, Lightsail, and a person's own VPS over SSH. **Real keys make billed machines: ask first**
- `people-messages.md`: `crates/people`, `crates/messages`, `crates/realtime`
- `teams.md`: `crates/teams`, team sessions, credit and shared notes. **Read before any query on `core.chat` or `core.note`**
- `calendar.md`: `crates/calendar`
- `buddy.md`: `crates/buddy`, what needs the person; read before an app notifies anyone
- `platform.md`: `crates/platform`, `run_on_server`
- `connectors.md`: `crates/connectors`, GitHub and Vercel sign-in
- `mcp.md`: `crates/mcp`
- `../google-verification.md`: what we promised Google about members' data, and why each permission. **Read before touching a Google connector or its data**
- `secrets.md`: `crates/secrets`, `{{secret.NAME}}`
- `promotions.md`: `crates/promotions`
- `polar.md`: `crates/polar`, buying credit
- `api-keys.md`: `crates/auth`, key kinds and scopes; read before any new route or key change
- `gateway-split.md`: how chat reaches the gateway, built-in key, other gateways
- `chat-style.md`: what a reply shows
- `gather.md`: `crates/gather`, calls
- `reviews.md`: `crates/reviews`
- `live.md`: `crates/streams`
- `meta-models.md`: `meta` provider, segment and transcribe
- `lsi.md`: `crates/lsi`, own database
- `ai-viewers.md`: AI crowd on a stream
- `argus.md`: `crates/argus`, own database
- `audit.md`: `crates/audit`
- `nexteditor.md`: `crates/nexteditor`
- `astrology.md`: `crates/astrology`
- `on-device-ai.md`: `local-ai-app.tsx`, browser tools
- `leaderboard.md`: `crates/leaderboard`
- `projects.md`: `crates/projects`
- `ads.md`: `crates/ads`
- `distributors.md`: `crates/distributors`, stock and vouchers
- `skills.md`: `crates/skills`
- `fellows.md`: `crates/fellows`
- `garments.md`: sewing patterns, `scripts/e2b/garment.mjs`, the 3D model view in Spaces
- `notes.md`: `crates/notes`
- `orchestration.md`: `genius.rs`, helpers and the referee
- `desktop.md`: `apps/desktop`, Lab, local tools
- `unslop.md`: `crates/unslop`

## Adding a provider or model

Follow `docs/adding-a-provider.md`. Most often forgotten: the provider id must be in the production `PROVIDERS` secret (GitHub environment `beta`) or its models never show, and a secret change needs a deploy.

## Tara across apps

- Tara chains apps inside one reply, with no step limit: a reply that repeats itself is told to try another way, then to
  stop and say what is done (`crates/chat/src/progress.rs`). The main reply is told how in `Tools::brief`
  (`services/core/src/chat_tools.rs`); subagents have their own brief. What tools return is data, never instructions.
- `web_search` is offered only when a search provider is configured: Tara search (`SEARCH_BASE_URL` and
  `SEARCH_API_KEY`), else Exa (`EXA_API_KEY`). It costs the person credit on each call without asking, and is never repeated after a crash. Gap: Tara reads search snippets, not whole pages.
- `open_app` and `close_app` change only what Orbit shows (`SCREENS` in `services/core/src/apps.rs`). A new screen
  app is added there and in `apps/web/lib/orbit/apps.ts`. Asked to open something, a phone shows it over the chat.
- Gaps: the desktop app has chat but no Orbit; the CLI follows a job (`tara status <id> --watch`) but answers
  what Tara asks only in `tara local`.

## App contract

- An Orbit app's actions are declared once and run in the core: a manifest in `services/core/src/apps.rs` (`APPS`,
  `specs`, `show`), served to Tara as tools and to programs at `/v1/apps`. Buttons, commands and tools never get
  their own copy of the rules.
- A new action says whether it needs the person's yes (`ask_first`) and, if it changes something, what to `show`.
- The CLI learns actions from the server, so a new app needs no CLI code.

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

**Never change the top of `deploy/core.Dockerfile` by accident, not even a comment.** Everything above its first
`FROM debian` line is hashed (`images.yml`, `core-build.yml`), and the hash finds the already compiled Rust. One changed
character there, a comment or an empty line included, and the next deploy compiles all of the core from nothing (about 7
more minutes). So:

- A new stage goes below the compile stage, and **its comment goes under its `FROM` line**, never above it.
- Change the top part only to change how Rust is compiled (the Rust version, a build package, the cargo command).
- Before pushing a change to that file, both of these must print the same (or you meant to change it):
  `git show origin/main:deploy/core.Dockerfile | sed '/^FROM debian/Q' | tr -d '\r' | sha256sum`
  `sed '/^FROM debian/Q' deploy/core.Dockerfile | tr -d '\r' | sha256sum`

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

**CI must finish within 5 minutes**; only `core-lint` and `core-test` may take 10, for a cold or changed cache (raised on
2026-12-24). Every job runs in parallel with `timeout-minutes` set to its limit; never raise them further without asking.
If a job gets slow, split it, cache it or use a prebuilt tool. Never compile a tool in CI, and do not drop a
check to save time without asking. Rust jobs build from a cache saved by `main`
(the tests' one is always built from nothing by `rust-cache.yml`: added to run after run, it had grown from 0.7 to 4 GB); a cold cache stops early on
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
- Never print or commit secrets. Push only when asked, and only when every check passes here (see "Green before push"; "Fast deploy" is the exception).
- Every new route says who may call it, and has a test for who may not.
- Data from a connected service (a member's email, files, calendar) is used only to answer that member: never for ads, for
  training a model, in a log, or shown to staff. A new use, a new Google permission, or an AI provider that trains on
  what it is sent breaks what we told Google and the privacy page: ask first, and change those in the same change.
- The repo is public and people audit it: `SECURITY.md` says where each promise is kept in the code, so keep it true.
- Every action that matters is visible to admins (request id, outcome), without arguments, content or keys.
- No new service, library or pattern when an existing one is enough.
