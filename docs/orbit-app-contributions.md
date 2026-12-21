# Vibe-coding Orbit apps: contributor path and platform review

**Status:** proposal, written 2026-12-20 from a review of the current code. Nothing here is built beyond what
"Built" marks. The code is the truth; this page describes a direction and the gaps.

## The goal

A contributor has an idea for an Orbit app. They do not set up a database, a Rust toolchain or a local stack:
they open Tara (a sandbox or a coding agent), describe the app, let the agent write it against the repo's
contract, preview it, and open a pull request. Maintainers review the PR against a known checklist. If it
passes, it ships as an official Orbit app, usable by Tara in chat, in the CLI, over MCP and in the web screen.

Today the repo has a solid **app contract** and a **manual core-contributor flow**. It cannot yet offer that
self-serve path. This page says what exists, what is missing, and a suggested order.

## What is already built

- **App contract in the core** (`services/core/src/apps.rs`): `APPS` manifests, `Kind`, `Actions` with
  `ask_first`, `SCREENS`, `show()`, `Services`, `/v1/apps`, `/v1/apps/{app}`, `/v1/apps/{app}/{action}`.
  Caller rules: `PAID_APPS`, `KEYLESS_APPS`, `orbits.apps.<app>` scopes.
- **One crate per app** (`crates/<app>`): `tools.rs` (`Spec`: name, action, description, input schema,
  `ask_first`), `rules.rs`, migrations, tests. Examples: `crates/notes`, `crates/crafts`, `crates/audit`.
- **One action, most surfaces:** an action registered in `apps.rs` is automatically an HTTP route
  (`/v1/apps/{app}/{action}`), a CLI command (`tara <app> <action>`, learned from the server) and part of the
  SDK. To be a Tara chat/MCP tool it must also be wired into `ChatTools::list()` / `call()` in
  `services/core/src/chat_tools.rs` and given a `ToolSpec.area`; several crates are not wired today (Brain,
  Audit, Deployments, Live, Distributor, Tarafold; see `docs/engineering-progressive-tool-loading.md`).
- **Progressive tool loading (uncommitted, 2026-12-20):** the chat no longer sends the whole flat tool list
  on every step. `crates/chat/src/tool_catalog.rs` adds a small pinned core plus two meta-tools,
  `search_tools` and `load_tools`; loaded tools are replayed from the turn's saved messages, capped at 32 per
  reply (8 per call), and loading is not permission (`ask_first` still applies; an unloaded tool call is
  refused). Measured: 24 tools / 5,542 tokens per step instead of 256 / 42,084. Full write-up:
  `docs/engineering-progressive-tool-loading.md`.
- **Confirmation and idempotency:** `ask_first` needs `tara-confirm: yes`; `idempotency-key` makes a retry safe;
  changes answer with `show: {app, id}` so Orbit opens the right screen.
- **Screens:** app list and metadata in `apps/web/lib/orbit/apps.ts`, panel wiring in
  `apps/web/components/panel/right-panel.tsx`, view state in `apps/web/stores/panel-store.ts`. A core app with
  no custom screen yet can use the generic `ActionsApp` (`ACTION_APPS`).
- **Hosted app tier (spike):** own stack and origin in a sandboxed frame with a `postMessage` bridge
  (`apps/web/lib/orbit/hosted.ts`, `components/panel/hosted-app-frame.tsx`, `docs/hosted-apps.md`). One hardcoded
  app today (Swarm, `inswarmgen`), with its actions in `crates/swarm`.
- **Build pieces:** Code app and E2B sandboxes (`crates/sandboxes`), GitHub connector branches/commit/PR
  (`crates/code/src/git.rs`, `crates/connectors/src/github.rs`), sandbox Gateway keys with a spend cap
  (`enable_sandbox_ai`), artifacts for quick prototypes.
- **Review scaffolding:** `CONTRIBUTING.md`, `CLA.md`, PR template, issue forms, `AGENTS.md`,
  `scripts/check.sh`, CI, `docs/team.md` (still a proposal).
- **App toolchain (built 2026-12-20):** `crates/app-kit` (manifest, `ActionSpec`, `OrbitApp`, validation and
  discovery helpers, tested), `templates/orbit-app/` (copyable app with rules, contract tests, screen and
  migration), `scripts/new-app.ts` (scaffold and wire a new app into core + web), `scripts/app-lint.ts`
  (manifest/registry/wiring/`ToolSpec.area` checks), `scripts/check-app.sh <id>` and
  `docs/building-an-orbit-app.md`. `bun run new:app`, `bun run app:lint` and the lint unit test are wired
  into CI and `scripts/check.sh`. The core registry refactor (`OrbitApp` objects replacing the static
  `Kind` lists) is still open.
- **User-built app SDK (built 2026-12-20):** `packages/app-sdk` (`defineApp`, `defineAction`,
  `compileApp`, `parseArtifact`, `createAppHandler`, HMAC request signing/verification, `showId`),
  `scripts/tara-lint.ts` (`bun run tara:lint <dir>`: contract validation + source security scan + artifact
  output), `crates/app-kit` artifact/hash/signature parity with the TS compiler (cross-language test
  vectors), and `crates/app-kit/sql/app_registry.sql` (kept out of `crates/db/migrations` until the runtime
  ships; applied deliberately, not by deploy): `core.app` (listing, seller, pricing, status,
  current version), `core.app_version` (immutable artifact + hosting + bundle/endpoint + review state) and
  `core.app_install` (per-account consent + capabilities + version). The core still needs to read these
  tables at runtime and expose published versions on `/v1/apps`, chat tools, MCP, CLI and SDK; that is the
  next step. Seller earnings/payouts can reuse the wallet ledger and the Ads creator pattern, and listings
  can use the existing Reviews app for ratings.

## What an app touches today

Adding one built-in app is still a core change, not a contribution. A typical new app edits:

- root `Cargo.toml` and `services/core/Cargo.toml` (the crate);
- `services/core/src/apps.rs`: `APPS`, `Kind`, `SCREENS`, `Services`, `actions()`, `perform()`, `show()`;
- `services/core/src/lib.rs` and `services/core/src/main.rs` (routes, service construction);
- `services/core/src/chat_tools.rs`: field, dispatch, specs with `area`, and the hand-written `BRIEF` text;
- `services/core/src/mcp.rs` where tools are offered;
- `crates/db/migrations/00NN_<name>.sql` (sequential number, collision-prone);
- `apps/web/lib/orbit/apps.ts`, `apps/web/components/panel/right-panel.tsx`,
  `apps/web/stores/panel-store.ts`;
- tests, including a refusal test for who may not call it.

The contract is clean, but the wiring is manual and spread across shared files. That is the main reason a
casual vibe-coder cannot add an app without fighting the monorepo.

## Latest tooling change and what it means for the platform

Progressive tool loading (`crates/chat/src/tool_catalog.rs`, `crates/chat/src/lib.rs` `Tools::pinned()`,
`crates/chat/src/worker.rs`, `services/core/src/chat_tools.rs`, tests in `crates/chat/tests/chat.rs`) is the
newest change to the tooling system. It is a good foundation for an app platform:

- **Adding apps is now cheap for the prompt.** App tools live in the searchable catalog instead of every
  model call, so dozens of vibe-coded apps do not blow up the context or hit the 256-tool provider cap. The
  `BRIEF` list and the per-crate wiring in `chat_tools.rs` are still manual, so they become the next thing
  to generate from app manifests.
- **Discovery quality becomes part of the app contract.** `search_tools` ranks by name, `area` and
  description; `load_tools` takes exact names; a reply can load at most 32 tools. So an app must have:
  a stable `area` (use the app id), clear and unique tool names, descriptions that say what the task is
  ("send an email", not "email action"), and a small action surface (merge overlapping CRUD). `app-lint`
  should check this and run sample searches to prove the app's tools are findable.
- **Chat is not automatic yet.** The change confirms the gap: Brain, Audit, Deployments, Live,
  Distributor and Tarafold have crate specs that are not in `ChatTools::list()`. The registry in
  `crates/app-kit` should feed `ChatTools::list()`/`call()` and `mcp.rs` directly, with `area` taken from
  the manifest; then an app cannot be half-advertised.
- **MCP is still a flat tool list.** Progressive loading is chat-only; `/mcp` still exposes tools directly.
  Decide whether MCP follows the same catalog or stays flat for outside agents.
- **Search is lexical today and has no evaluation set.** Manifest keywords should feed the ranker; hybrid
  BM25/embeddings and a Tara eval set (required-tool recall@k, wrong-tool calls) are follow-ups, not
  blockers.
- **Third-party tools are untrusted input.** Built-in specs are ours; MCP/community tool descriptions and
  schemas need provenance, hashes and user review when they change (already noted in
  `docs/engineering-progressive-tool-loading.md`).

## What is missing

### A. Contributor path

1. **Scaffold generator.** `bun run new:app <id>` (or `scripts/new-app.ts`) that creates the crate, migration,
   tools, rules, refusal test, screen stub and registry entries. Better long term: one manifest per app
   (`app.toml` / crate const) with generated or discovered wiring, so a contributor adds a folder and does not
   edit shared lists by hand.
2. **Plugin-style discovery and lower conflict risk.**
   - Timestamped migration names (`20261220..._name.sql`), as `docs/team.md` already asks.
   - Each crate registers its own routes instead of every app editing `main.rs` / `lib.rs`.
   - A CI test that `APPS`, `SCREENS`, `apps.ts`, `right-panel.tsx` and the `ACTION_APPS` list agree.
3. **One-command local environment.** A `.devcontainer/` or dev Compose profile (Postgres, Redis, core, web,
   seeded sign-in) so a person does not need `DATABASE_URL`, `CORE_API_KEY`, `REDIS_URL`, Rust and Bun set up
   by hand.
4. **No-install path.** An E2B template (`scripts/e2b-templates.ts`) with the repo, Rust, Bun, a throwaway
   Postgres/Neon branch and env, so a contributor works inside Tara's Code app or a sandbox with an agent,
   previews the app and opens a PR through the GitHub connector. This depends on known gaps being fixed:
   Code app stored files vs the running machine (see `AGENTS.md`), real E2B/GitHub testing, a bot identity for
   PRs, and CI approval for first-time contributors.
5. **Accurate guide, template app and agent brief.** `docs/building-an-orbit-app.md` (or this page grown into
   it), a minimal "hello orbit" app to copy, and a skill/brief for coding agents covering the contract,
   `ask_first`, `show`, money and secrets rules, and "Screens on every size" in `docs/orbit.md`. The public
   docs under `apps/web/content/docs/` are scratch and must not be used as a source.
6. **Fast feedback.** `scripts/check-app.sh <id>` running just that crate's tests, the refusal test and web
   typecheck, so a contributor does not wait for the whole monorepo check.

### B. Review and shipping

1. **Automated "app lint" in CI**, within the 3-minute limit:
   - registry/manifest consistency;
   - every action has a description, schema and explicit `ask_first`;
   - a new route or app has a refusal test for who may not call it;
   - new tables enable row level security;
   - migrations work with the previous code (blue-green) and are timestamped;
   - no `unsafe`, no secrets, no content logging, no per-user memory in handlers;
   - money only through `tara_wallet`; model calls only through Tara Gateway on the person's credit;
   - dependency and licence check.
2. **Per-app off switch and kill switch.** An env var or `core.app` flag so an unfinished app merges dark and
   staff can turn one off without a deploy. Add per-app rate limits and spend caps.
3. **Ownership and templates.** `CODEOWNERS` (money, auth, HQ, migrations, CI need an owner), an Orbit-app PR
   template section (who may call, what changes, `ask_first`, `show`, data/migration, screen sizes, tests), and
   an app proposal issue form. `docs/team.md` lists these as not done.
4. **Decide the trust model.** Two tracks:
   - **Official app** (the goal above): PR merged into the monorepo, reviewed like core, trusted with core
     data through the contract.
   - **Community/hosted app**: own stack in a framed origin (Swarm pattern), for people who publish without a
     merge. Needs a real registry, install/consent, per-app scopes, "Sign in with Tara" (OIDC), Gateway billing
     and staff takedown. `docs/orbit.md` names this tier as not built.
5. **Moderation and takedown policy**, licence check, and a security review for anything touching money, keys
   or the model gateway.

### C. Platform pieces ("what is more")

- **`core.app` registry** in the database: manifest, enable/disable per member, install/consent, permissions,
  version, source (official or hosted), staff controls. `docs/orbit-app-actions.md` calls this the next
  platform piece.
- **A vibe-coding Orbit app** (Builder / Studio): idea → sandbox with the repo and an AI agent → preview → PR →
  review status. It sits on Code app, sandboxes, the GitHub connector and Gateway spend caps; it is a product
  on top of the contract, not the contract itself.
- **Explore / community app store** (`docs/orbit.md`, Sharing): install, permissions, payments.
- **"Sign in with Tara" OIDC** so hosted apps stop asking for a second sign-in.
- **Desktop:** there is no Orbit on desktop yet; CLI works automatically for new apps. Build it or write the
  gap down.

## Target architecture: core-owned contract, user-owned first-party apps

The core belongs to the maintainers and the business: auth, keys, wallet, Gateway, core database, chat, the
runtime and the review/registry. Users never edit core files, shared registries or migrations. They write
**Orbit apps** against the contract, publish them, and the core loads them from the registry (a DB row, not a
compile-time list). A published app gets **first-party access** to the core's power through capabilities, not
by linking core crates or touching core tables.

This is different from MCP: an MCP server is an outside tool Tara may call. A first-party Orbit app:

- is registered in `core.app` with a manifest, version, author and declared capabilities;
- exposes actions that become native `/v1/apps/{id}/{action}` routes, CLI commands, SDK calls, MCP tools and
  chat tools (with `area`, `ask_first`, `show`) without editing `apps.rs` or `chat_tools.rs`;
- has an Orbit screen in the sandboxed frame (or the official screen tier when promoted);
- can call host capabilities granted to it: account context, scoped storage, wallet charge/hold/settle,
  Gateway model calls on the person's credit (with a spend cap), Spaces files, realtime events, and declared
  core actions — each behind a permission the person consents to and the host enforces;
- is versioned, auditable, quota-limited and killable by staff. It never gets raw `core.*` access, keys,
  auth tables, the ledger or provider secrets.

### Pieces to build

1. **Contract package** (exists as `crates/app-kit`, next `packages/app-sdk`): manifest, actions, permissions,
   screen, tests. No core internals in the import surface.
2. **Dynamic registry** (`core.app`): manifest, version, source, declared capabilities, status
   (draft/reviewed/published/disabled), install/consent per member, staff controls. The core resolves apps
   from this table at runtime; the static `Kind`/`APPS` lists go away.
3. **Capability host**: the core exposes the services apps may use as scoped, audited APIs (not crates):
   identity, app-scoped storage, wallet, Gateway, Spaces, realtime, core actions. Every call checks the app's
   manifest, the person's consent and the usual `ask_first`/idempotency/quotas.
4. **Execution tier**:
   - **Hosted app (first):** the app runs as its own service (TypeScript SDK, any stack behind HTTP), core
     calls its action endpoint with signed capability tokens and registers its actions in the runtime. Easiest
     for vibe coding; no core build, no monorepo merge.
   - **Compiled/WASM plugin (later, if needed):** small pure apps compiled to WASM, stored in the registry and
     run by the core with host imports limited to granted capabilities. Do not build this until hosted apps
     prove the capability model.
5. **Publish pipeline**: template + SDK in a sandbox, `app-lint` + contract tests, publish to the registry,
   automated checks, AI review and human review for sensitive capabilities (money, models, personal data),
   then staff enable. Updates are new versions; a bad version can be disabled without a core deploy.

The trust boundary is the capability list in the manifest, not the language or where the code lives: an app
that did not ask for wallet or Gateway cannot spend credit or call a model, even if it is "first party".
First-party means native tools, native screen and consented core capabilities — not raw core privileges.

## Tara Factory: build it yourself, use it yourself, then share it

**Tara Factory** is the Orbit app where people make Orbit apps. It is the factory, the private workshop and
the shelf, in one place:

1. **Build it yourself (private).** A person describes an idea to Tara or edits `app.ts` + `screen.tsx` in
   Tara Factory. Factory lints (`tara:lint`), compiles the `tara.orbit.app/v1` artifact, previews the screen
   and keeps the project private. Only the author sees it.
2. **Use it yourself.** The author installs their own app with the capabilities they declared (`identity`,
   `storage`, `gateway`, …) and uses it immediately in Orbit, Tara chat, CLI, SDK and MCP. A private app needs
   no public review, but it still goes through the same capability consent, quotas, `ask_first` and audit.
3. **Share it.** When ready, the author publishes a version with name, description, icon, keywords, screen,
   requested capabilities and an offer (free, one-time, subscription or per-action). `visibility` is
   `private` (default), `unlisted` (link only) or `public` (listed in Explore/search). Lint + review run
   before a public version goes live; staff can disable it.
4. **Others see, install and use it.** People find public listings in Orbit Explore, search, or by asking
   Tara. They see the seller, price and requested capabilities, consent/install, and use the app in their
   own Orbit/chat/CLI/MCP/SDK. Updates arrive as new versions; uninstall turns the consent off. Fork/remix
   ("use this as a starting point") comes later.

Everyone can be a builder, a user or a seller with the same account; there is no separate vendor portal.
Tara owns identity, payments, hosting, review and the capability boundary; the author owns the idea, data
and customers.

## The vending machine model: apps, data and actions as listings

Tara stays one core product. Everything else is a **listing** in Orbit's marketplace: a person with an idea,
data or an action publishes a machine; another person pays to use it; Tara is the mall, the utilities, the
security and the cashier.

A listing is an Orbit app under `core.app` (one contract, no fixed vertical):

- **Actions/tools** — a service someone runs (a translator, a horoscope writer, a local weather lookup, a
  booking desk). Its actions become native `/v1/apps/{id}/{action}`, CLI, SDK, MCP and Tara chat tools.
- **Data** — a dataset, feed or live source a person owns (birth charts, restaurant menus, market data,
  craft archives). It lives in the app's scoped storage or the seller's own backend, exposed only through
  declared actions; consumers never get raw core tables.
- **Screens** — an Orbit UI served by Tara (the storefront), built from `screen.tsx`.
- **Agents/schedules** — later, a listing can also run on a schedule through Fellows.

### What the core provides (and never gives away)

- identity and consent, wallet and payments, Gateway (models on the buyer's credit), Spaces/R2, realtime
- the registry, discovery (Orbit search + chat `search_tools`), install/consent, versioning, kill switch
- the capability broker: storage, wallet, gateway, core.actions — only what the manifest declares
- review/lint, ratings/reports, staff moderation (HQ), audit and usage metering
- hosting: Tara serves the UI and runs the bundle by default; a seller may bring only their own backend

### What a seller does

1. Describes the idea (or brings data/actions) to the Builder.
2. Builder writes `app.ts` + `screen.tsx`, runs `tara:lint`, compiles the artifact.
3. Seller sets the offer: free, one-time, subscription, or price per action; and who may use it.
4. Publishes to `core.app`; lint + AI/human review for sensitive capabilities; staff enables it.
5. Earns when people use it: the buyer pays from wallet/credit, the core holds and settles, the seller's
   balance grows (payouts via HQ, like the Ads creator pattern), Tara keeps a fee.
6. Updates ship as new versions; a bad version is disabled without a core deploy.

### What a buyer does

- Finds the listing in Orbit Explore, search, or by asking Tara ("find me a birth-chart reader").
- Sees the price, permissions and seller; consents/installs; pays per use or subscribes.
- Uses it in chat (Tara calls the actions, with `ask_first` on purchases/changes), in CLI/MCP/SDK, or in
  its Orbit screen.

### Why this fits Tara

- Core stays small and maintainable: the team owns Tara, the utilities and the trust boundary, not every
  vertical. Sellers own their idea, data and customers.
- One contract covers many things: an action, a data feed and a full app are the same listing shape; the
  storefront can later add categories, bundles, reviews and recommendations without a new system.
- MCP is still an outside tool; a listing is first-party: native tools, native screen, consented core
  capabilities and billing.

### Guardrails

- No raw core DB, keys, ledger or provider secrets to sellers; capabilities only, with consent and quotas.
- Start curated: dogfood with first-party apps, then invite sellers; review before listing, kill switch,
  reports/ratings, refund/dispute policy, data licensing and privacy rules.
- Do not turn Tara into a generic framework; the marketplace exists inside Tara, not outside it.

## Hosting: Tara-managed by default, bring-your-own backend optional

An app store distributes a binary to the user's device; the device's OS provides the runtime and permissions.
Tara is a cloud OS: the "device" is the core plus the browser, so **Tara serves the UI** and, by default,
**runs the app's actions too**. Two hosting choices, same contract, same lint, same registry, same capability
broker and consent:

1. **Tara-managed (default, recommended).** The Builder compiles `app.ts` + `screen.tsx` with Bun into a
   versioned bundle (server + client + manifest/actions/hash), uploads it to Spaces/R2 under
   `apps/{id}/{version}/` and writes the `core.app` row with `hosting = 'tara'`. Tara serves the UI and runs
   the actions on its app runner. Authors never manage servers or domains.
2. **Bring your own backend (advanced, optional).** The author runs `createAppHandler(app)` on their own
   server or serverless provider and registers the https endpoint with `hosting = 'endpoint'`. **The UI is
   still built, stored and served by Tara** from `screen.tsx` — no external Vercel/Supabase project and no
   second sign-in (avoiding the Swarmgg pain). The endpoint is validated (public address, https, no redirects,
   timeout, body cap), calls are signed with a per-app secret sealed in the core, and the same capabilities,
   quotas and kill switch apply.

How Tara serves the UI (both modes): `screen.tsx` is built to static assets, stored in Spaces/R2 under
`apps/{id}/{version}/` and served by core/Caddy from a Tara address (for example
`apps.taraspace.space/{id}/...` or a per-app subdomain). Orbit opens it in a sandboxed frame on that separate
host (never `allow-same-origin` with the main site); a small bridge gives it the person's short-lived context.

How Tara runs actions (default mode): a small stateless app runner beside the core (Bun/Node worker pool at
first, one container per app/version on the existing `deploy/` machine, WASM/containers later) loads the
published bundle, runs one handler with CPU/memory/time limits, blocks filesystem and raw network, and reaches
Tara only through the capability host with a short-lived signed token. It is stateless: scale sideways and
restart freely; the registry holds what is published. Start with one runner container on our VPS; move to a
serverless provider or own Firecracker/gVisor pool when many apps need isolation and scale. E2B sandboxes stay
for building/testing code per second, not for always-on app hosting.

The moat is the **registry, Tara-served UI, capability broker, consent, billing and review** — whether the
author chose Tara's runner or their own backend.

## Languages: two tiers, one contract

Users describe the app, not the language. The language follows from where the app runs:

| Tier | Language | Why |
| --- | --- | --- |
| **Official built-in app** (merged into the monorepo, trusted, touches core data) | **Rust** crate (`crates/<id>`) + **TypeScript/React** screen | Money, keys, DB, Gateway and `ask_first` live in the Rust core. A crate is the only safe way to run in-process; `new:app` generates both sides, so an AI writes the contract, rules and tests from the template. |
| **Community / hosted app** (own origin, sandboxed frame, scoped capabilities) | **TypeScript/JavaScript** with `packages/app-sdk` (any stack behind the SDK's HTTP actions) | The vibe-coding ecosystem (React/Next, Lovable, Bolt, OpenCode) is TypeScript; it deploys on its own, needs no monorepo build, and the frame + scoped tokens keep it away from Tara's cookies and data. |
| **External tool / service** | **Any language** over HTTP JSON or MCP | The core already calls tools by URL (`apps.example.json`) and MCP servers. Python, Go, etc. stay outside the core process; they get no more than the declared tools. |
| **Artifacts** (quick personal apps) | **React/JSX** in the artifact frame | Already built, sandboxed, no server. |

Rules: never run an arbitrary language inside the core process; never give a hosted app raw database or secret access. If a hosted app later graduates to an official app, rewrite the core side in Rust against `app-kit` (the screen can be ported), and keep the hosted one as the prototype tier. Do not add WASM plugins or a second server framework until the two tiers above are proven.

## The platform shape: runtime package + strict lint + factory loop

A platform is not a linter alone. It is three contracts that are explicit, versioned and enforced everywhere
(locally, in the sandbox, in CI):

1. **Runtime package** — the host provides the hard parts; an app implements only its handlers and screen.
   - **Built-in apps (Rust + React, trusted):** a crate such as `crates/app-kit` with `ActionSpec`, an app
     context (`account`, idempotency key, wallet, Gateway, Spaces storage, realtime, secrets redaction),
     `ask_first`, `show`, quotas and an off switch. The app keeps its own `rules.rs` and migrations; it never
     writes credit or calls a model provider directly.
   - **Community/hosted apps (any stack, untrusted):** a TypeScript package (`packages/app-sdk`) with
     `defineApp` / `defineAction`, manifest schema, the Orbit bridge, "Sign in with Tara" (OIDC) and scoped
     capability tokens. They run on their own origin and never touch `core.*`.
   - Do not try to make one package cover both tiers: the trust boundary is different.
2. **Strict lint and review system** — executable rules, not a document:
   - manifest schema and registry consistency (`APPS`, `SCREENS`, `apps.ts`, `right-panel.tsx`);
   - every action has a schema, description and explicit `ask_first`; every route and app has a refusal test;
   - every action is wired into the chat/MCP tool list with `area` equal to the app id, and sample
     `search_tools` queries find the app's tools (progressive loading makes discovery part of the contract);
   - migrations: timestamped, additive, RLS on new tables, blue-green compatible;
   - capability checks: no direct wallet writes, no provider keys, no content logging, no per-user memory,
     no `unsafe`, no secrets;
   - screen rules from `docs/orbit.md` ("Screens on every size": `AppBar`, container queries, 40px touch,
     `ScrollArea`);
   - dependency and licence check.
   One tool, `scripts/app-lint.ts` (plus `scripts/check-app.sh <id>`), is the same command the agent runs in
   the sandbox, the contributor runs locally, and CI runs on the PR — so green locally means green in CI.
3. **Factory loop** — chain what already exists:
   idea → sandbox (`crates/sandboxes`, `tara-contrib` E2B template) → scaffold (`new:app`) → agent with the
   app contract, skills and the linter as its feedback loop → preview in Orbit (hosted frame or sandbox
   preview) → GitHub connector branch/commit/PR → CI `app-lint` + tests → maintainer review (business logic,
   rules, security only) → merge dark behind an off switch → staff enable in HQ → audit/telemetry → iterate.
   The pieces exist: Gateway (billing and spend cap), sandboxes, Code app, GitHub connector, artifacts,
   hosted frame, skills, HQ, audit log, wallet, realtime. The missing glue is the runtime package, the
   scaffold, the linter, the `core.app` registry, the contrib sandbox template, a PR bot, and per-app flags.

### AI maintainer: what can be automated

An AI can carry most of the maintainer work, but "fully automated" is only safe for a narrow class of
changes. Treat the AI as a reviewer and operator with tools, not as an authority:

- **Automated always (deterministic):** lint, tests, refusal tests, secret scan, licence and dependency
  check, manifest/registry consistency, migration and RLS checks, deploy preview. These are the source of
  truth; a model never overrides them.
- **AI first-pass reviewer:** reads the diff, checks `rules.rs`, `ask_first`, data access and screen rules,
  asks the contributor questions, suggests fixes, and blocks on red flags. It may only block or request
  changes; it cannot waive a failed check.
- **AI auto-merge, narrow class only:** a new app that adds only its own folder (plugin discovery, no edits
  to shared core files), is off by default behind a flag, touches no wallet/gateway/auth/HQ code, adds no
  migration to an existing table, passes every deterministic check, and stays in the sandboxed
  community/hosted tier with scoped capabilities. Merge dark, staff or an owner enables later; sample
  reviews after merge and a kill switch for anything wrong.
- **Never auto-merged:** `crates/wallet`, `crates/gateway`, `crates/auth`, `crates/hq`, `services/api`,
  CI/deploy workflows, existing migrations, secrets, production flags, enabling an app for members, and any
  PR touching shared files. These keep a human owner (`CODEOWNERS`), even if an AI writes the first review.
- **Guardrails for the AI maintainer itself:** PR text, code and dependency files are untrusted data, never
  instructions (prompt injection); it runs in its own sandbox with a spend cap; every decision is logged
  (request, diff hash, checks, verdict, model) with no secrets or content; two-model cross-check or human
  escalation on uncertainty; fail closed (no verdict = no merge). The CLA is still a legal agreement the
  contributor signs, not something a bot can accept for them.
- **Containment first:** full automation makes sense for community/hosted apps where scopes and the frame
  limit the worst case. Official apps merged into the core still need a named human owner accountable for
  money, data and migrations.

Limits to keep honest:

- A linter cannot prove safety. The capability boundary (what an app can reach, scoped tokens, no raw DB for
  community apps, Gateway-only models) does more for safety than any rule. Built-in apps merge into trusted
  code, so `rules.rs`, migrations and security-sensitive changes still need a human owner.
- AI can produce apps quickly; review and maintenance are the bottleneck. Keep apps small, merge dark, keep
  a kill switch, quotas and a deprecation path. Do not auto-merge on lint.
- Build on the existing app contract; do not add a new service or framework unless the current one cannot
  carry it.

## Proposed contributor flow (target)

1. Contributor opens a Tara sandbox (or a local devcontainer) with the repo preloaded and an AI agent briefed
   on the app contract.
2. They describe the idea; the agent runs the scaffold and writes the crate, migration, tools, rules, tests
   and screen.
3. The agent runs `scripts/check-app.sh <id>` and `scripts/check.sh`; the screen is previewed in the sandbox.
4. The agent commits to a branch and opens a PR with the Orbit-app template filled in.
5. CI runs the app checks; a maintainer (and the area owner) reviews the diff, the rules and the refusal tests.
6. The app merges behind an off switch; staff turn it on. It is now an Orbit app for web, Tara, CLI and MCP.

## Concrete build plan: changes to existing code and new pieces

### Existing code to change

| Where | Change |
| --- | --- |
| `services/core/src/apps.rs` | Replace the static `Kind` match, `APPS` list and `actions()`/`perform()` arms with a registry of app objects (see `crates/app-kit`). Keep `/v1/apps` responses the same. |
| `services/core/src/chat_tools.rs` | Drop per-crate fields and hand-written dispatch; iterate the registry's specs with `area` from the manifest. Generate the `BRIEF` app list from manifests instead of hand-writing it, and wire the apps currently missing from chat. |
| `services/core/src/mcp.rs` | Same: offer tools from the registry, not a hand-kept list. Decide whether `/mcp` follows progressive loading or stays flat. |
| `crates/chat/src/tool_catalog.rs` | Feed manifest keywords into search ranking, add area/alias support and a discoverability test harness; keep the 32-tool reply cap and the saved-message replay. Later: hybrid BM25/embeddings and an eval set. |
| `services/core/src/lib.rs`, `main.rs` | Let each crate register its own routes and build its service, so a new app does not edit the server's wiring. |
| `crates/auth` (`PAID_APPS`, `KEYLESS_APPS`) | Derive from manifest flags or check them in `app-lint` so they cannot drift. |
| `crates/db/migrations/` | New migrations use timestamped names. Do not rename applied migrations; confirm the migrator accepts the new naming first. |
| `apps/web/components/panel/right-panel.tsx` | Replace the long ternary chain with a screen registry (`app id -> component`), falling back to `ActionsApp`. |
| `apps/web/lib/orbit/apps.ts`, `stores/panel-store.ts` | Generate the app list from manifests; derive "no selection" behaviour from app metadata instead of the hardcoded list in `panel-store.ts`. |
| `apps/web/lib/orbit/hosted.ts`, `next.config.ts` | Hosted apps come from the `core.app` registry, not one hardcoded entry; decide how `frame-src` allows new origins (per-app subdomain or a dynamic header). |
| `scripts/check.sh`, `.github/workflows/` | Add `app-lint` as a path-scoped step; keep the 3-minute limit. |
| `.github/` | Add `CODEOWNERS`, an Orbit-app PR section and an app-proposal issue form. |

### New things to build

| Piece | What it is |
| --- | --- |
| `crates/app-kit` | Runtime package for built-in apps: `OrbitApp` trait + manifest (including `area`, keywords and tool names), `ActionSpec`, app context (`account`, idempotency key, wallet, Gateway, Spaces storage, realtime, secret redaction), `ask_first`, `show`, quotas, enabled flag, and a test harness for refusal tests and tool-discovery checks. |
| `packages/app-sdk` | Runtime package for hosted/community apps: `defineApp`, `defineAction`, manifest schema, typed client, generalised Orbit bridge, OIDC sign-in, scoped capability tokens, Gateway-only model calls. |
| `templates/orbit-app/` + `scripts/new-app.ts` | Minimal copyable app (crate, screen, migration, tests, manifest) and `bun run new:app <id>` to create one. |
| `scripts/app-lint.ts` + `scripts/check-app.sh <id>` | The strict review rules as one executable command; runs locally, in the sandbox and in CI. |
| `core.app` table + routes + HQ screen | App registry: manifest, source (official/hosted), install/consent, per-member enable/disable, per-app off switch and kill switch, version, staff moderation. |
| Dynamic hosted-app registry + OIDC | Install hosted apps without a deploy; "Sign in with Tara" for them; per-app scopes. |
| Contrib environment | `.devcontainer/` or dev Compose profile (Postgres, Redis, migrations, seed, core, web) and a `tara-contrib` E2B template in `scripts/e2b-templates.ts` with Rust, Bun, repo and a throwaway database. |
| Contributor guide + agent brief | `docs/building-an-orbit-app.md` (grown from this page), template app reference, and a skill/brief an AI agent can load. |
| Code app fixes | Make stored project files load on Run and save on Stop, verify E2B and the GitHub branch/commit/PR flow, add the PR bot identity and CI approval for first-time contributors. |
| AI maintainer + PR bot | GitHub App/bot that runs `app-lint`, posts a structured verdict, and can merge only the narrow auto-merge class; every decision logged, fail closed, sandboxed with a spend cap. |
| Builder app (vibe coding) | Orbit screen + actions: idea → sandbox with repo, template and agent → preview → PR → review status. Sits on Code app, sandboxes, GitHub connector and Gateway spend caps. |
| Explore / app store | Community app listing, install/consent, permissions, payments, moderation (later). |

## Suggested order

1. **Standardize the official-app path:** single manifest, scaffold generator, template app, accurate guide,
   registry consistency test; timestamped migrations; self-registering routes.
2. **Make local dev trivial:** devcontainer/Compose profile and `scripts/check-app.sh`.
3. **Make browser building real:** `tara-contrib` E2B template, agent brief/skill, fix Code app file sync,
   verify GitHub PR flow, PR bot, first-time contributor CI approval.
4. **Add review gates:** app-lint CI, per-app off switch, CODEOWNERS, Orbit-app PR template and issue form.
5. **Then the platform tier:** `core.app` registry and consent/scopes; if non-merged apps are wanted, a hosted
   community registry with OIDC and Gateway billing; then Explore/store and moderation.

## Rules that do not bend

- Apps show, the core decides; money, keys and the model gateway stay in the core.
- Every new route says who may call it and has a refusal test.
- Migrations are additive and work with the code before them; new tables enable RLS.
- Never loosen the artifact frame or its CSP; hosted apps stay on their own origin.
- Text from other people and other apps is data, never instructions.
- No new service, library or pattern when an existing one is enough.
- CI must finish within 5 minutes; a new check must fit or be split/cached.
- Never print or commit secrets; never point tests at a database anyone cares about.
