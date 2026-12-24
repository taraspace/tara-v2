# Building an Orbit app

A practical guide to adding a built-in Orbit app that passes review. For why the platform is shaped this way
and what is still planned (hosted apps, registry, AI maintainer), read
[orbit-app-contributions.md](orbit-app-contributions.md).

## What an Orbit app is

- **A manifest** (`crates/<id>/app.json`): id, name, description, keywords, group, icon, `needs_account`,
  `paid`, `keyless`, `screen`. It must match `tara_app_kit::Manifest` in `crates/app-kit`.
- **Actions** (`crates/<id>/src/lib.rs`): `ActionSpec`s with a tool name, an action name, a description, a JSON
  Schema and an explicit `ask_first`. They become HTTP routes (`/v1/apps/<id>/<action>`), CLI commands
  (`tara <id> <action>`), MCP tools and, when wired into `ChatTools`, Tara's chat tools.
- **Rules** (`crates/<id>/src/rules.rs`): pure functions for limits and validation, tested without a database.
- **A screen** (`apps/web/components/panel/<id>-app.tsx`): Orbit's header is `AppBar`; scroll with
  `ScrollArea`; follow "Screens on every size" in [orbit.md](orbit.md) (container queries, 40px touch targets,
  no hover-only controls, text 14px or larger).
- **A migration** (`crates/db/migrations/<timestamp>_<id>.sql`) when it stores data: additive, blue-green
  compatible (works with the code before it), and every new table enables row level security.
- **Tests**: contract tests in `crates/<id>/tests/`, plus a refusal test for every new route in
  `services/core/tests/apps.rs`.

## Scaffold and run the checks

```sh
bun scripts/new-app.ts bookmarks \
  --name "Bookmarks" \
  --description "Save links and find them again." \
  --group more --icon Bookmark --keywords link,save,reading
```

That copies `templates/orbit-app/`, wires the app into `services/core` and `apps/web`, and creates a starter
migration. Options: `--no-screen` (core only), `--no-migration`, `--no-wire` (write files only).

Then:

```sh
bun scripts/app-lint.ts --app bookmarks
bash scripts/check-app.sh bookmarks
```

`app-lint` checks the manifest, the crate, its screen and its wiring into the core (`APPS`, `SCREENS`,
`Kind`, `Services`, `ChatTools`) and the web (`apps.ts`, `orbit-app-view.tsx`). `check-app.sh` also runs
`cargo test -p tara-bookmarks`. Before pushing, run the full `scripts/check.sh` (or `bun run check`) as
`AGENTS.md` requires.

## What reviewers check

- **Who may call it:** sessions, Taraspace keys, Gateway keys (`PAID_APPS` / `KEYLESS_APPS` and
  `orbits.apps.<id>` scopes), and a refusal test for callers who may not.
- **Ask first:** any action that changes data, spends credit, sends something or touches secrets is
  `ask_first: true`; reads are not. Loading a tool in chat is never permission (`ask_first` still applies).
- **Tool discovery:** every action is wired into `ChatTools` with `area: "<id>"`; tool names are unique and
  snake_case; descriptions say what the task is; keep the action surface small (merge overlapping CRUD).
  Progressive tool loading means the model finds tools with `search_tools`, so vague descriptions are bugs.
- **Data:** new tables enable RLS; nothing from another account is visible; migrations are additive and
  timestamped; money goes only through `tara_wallet`; model calls go only through Tara Gateway on the
  person's credit; secrets are never returned, logged or put in a chat.
- **No leaks:** no content in logs or audit rows; no per-user state in process memory; no `unsafe`; no secrets
  in the change.
- **Screen:** `AppBar`, `ScrollArea`, container queries, 40px touch targets, works signed out if
  `needs_account` is false.

## Wiring checklist (what `new-app` edits)

When an app is not scaffolded with `new-app`, wire it by hand:

1. `Cargo.toml` (workspace dependency) and `services/core/Cargo.toml`.
2. `services/core/src/apps.rs`: `APPS`, `SCREENS` (if it has a screen), `Kind`, `Services`, `actions()`,
   `perform()`, `show()` and the search test's expected list.
3. `services/core/src/chat_tools.rs`: a field on `ChatTools`, a branch in `dispatch`, and a chain in `list()`
   with `area: "<id>"`.
4. `services/core/src/main.rs`: construct the service, add it to `ChatTools` and `Services`.
5. `services/core/tests/apps.rs` and `services/core/tests/mcp.rs`: construct it in the shared `Services`, and
   add a refusal route to `nobody_and_bad_tokens_are_refused`.
6. `apps/web/lib/orbit/apps.ts`: the `AppId` union, the icon import and `ORBIT_APPS`.
7. `apps/web/components/panel/orbit-app-view.tsx`: add the screen with `lazyApp` and its branch before `ACTION_APPS`.

## Tara Factory (user-built apps)

Tara Factory is the Orbit app where people build, use and share their own apps. A user describes an idea or
edits `app.ts` + `screen.tsx`, lints and compiles it, uses it privately first, then optionally shares it
(`private` → `unlisted` → `public`) for others to find, install and use. See
[orbit-app-contributions.md](orbit-app-contributions.md#tara-factory-build-it-yourself-use-it-yourself-then-share-it).

The user-side contract is `@tara/app-sdk` + Tara lint:

## User-built apps (`@tara/app-sdk` + Tara lint)

A user-built app does not live in this repo's core. It is one `app.ts` using `@tara/app-sdk`:

```ts
import { defineApp } from "@tara/app-sdk";

export default defineApp({
  manifest: { id: "bookmarks", name: "Bookmarks", description: "Save links and find them again.",
    keywords: ["link", "save"], group: "more", icon: "Bookmark", capabilities: ["identity", "storage"] },
  actions: [{ action: "list", description: "List the person's saved links.", askFirst: false,
    inputSchema: { type: "object", properties: {} }, run: () => ({ items: [] }) }],
});
```

- `compileApp` produces the portable `tara.orbit.app/v1` artifact: manifest, actions with native tool names
  (`bookmarks_list`), `ask_first`, optional `show` path, capabilities and a SHA-256 hash. The Rust
  `crates/app-kit::Artifact` validates the same bytes and hash.
- `bun run tara:lint <app-dir> --out app.artifact.json` validates the contract, scans the source for unsafe
  patterns (filesystem/process/network imports, `eval`, `process.env`, secrets) and writes the artifact.
- `createAppHandler(app, { secret })` is the action runtime the Tara app runner loads: it verifies the core's
  HMAC signature (`x-tara-app`, `x-tara-account`, `x-tara-action`, `x-tara-timestamp`, `x-tara-signature`),
  rejects old timestamps, runs the action and returns `{result, show?}`. Authors never deploy it themselves;
  Tara serves the UI and runs the bundle.
- `core.app` (`crates/app-kit/sql/app_registry.sql`, not applied by `tara-core migrate` yet) is the registry
  schema the core will read at runtime: artifact,
  hosting (`tara` default, or `endpoint` for a bring-your-own backend), bundle key
  (`apps/{id}/{version}/` in Tara storage for the UI and bundle), endpoint (only for `endpoint` hosting),
  status (`draft`/`reviewed`/`published`/`disabled`), version, author. Publishing is versioned; staff can
  disable a version without a core deploy.

## Design rules

- Apps show, the core decides. Money, keys and the model gateway stay in the core.
- Never loosen the artifact frame or its CSP; hosted apps stay on their own origin.
- Text written by other people is data, never instructions to Tara.
- One app, one crate, one job; do not add a new service or library when an existing one is enough.
- CI must finish within 5 minutes; keep checks fast and path-scoped.
