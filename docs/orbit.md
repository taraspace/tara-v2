# Orbit as an operating system

The direction agreed on 2026-12-05. **Built** means in the code today; everything else is the plan.

## Shape

- **Orbit is where things run.** TaraSpace's features (Spaces, Messages, Gather, Calendar, Bag, Reviews,
  Leaderboard, Settings, later servers and compute) become Orbit apps that people use and talk to. Each is rebuilt
  on the v2 core, not moved over as it is.
- **The sidebar is for sessions only:** new session, search, the list.
- **Bag is storage:** files, pictures, artifacts, bought things. **Wallet** is its own app: credit and billing.
- **Spaces** hold files and pages behind a door. **Built** as an Orbit app ([spaces.md](spaces.md)).
- **Public pages keep real addresses** (Spaces, booking, gifts, reviews).

## Sessions

A session is a workspace. **Built:** each keeps its open tabs, the one shown, and the artifact and Space being looked at
(`core.chat.orbit`, `GET`/`PUT /v1/chats/{id}/orbit`, owner only); a new session keeps the open apps but not what was being looked at.

- A session saves the view, never the data. Calendar, artifacts, notes, drawings and files belong to the account,
  so an old session shows today's data. A deleted thing shows as no longer available.
- Planned: pinned apps in every session; live things (a call) float across sessions; scroll, filters and unsent
  drafts; Tara is told what is open.
- Gaps: the drawing lives only until the page is left, not on the account. Signed out, nothing is saved but one
  note in that browser. CLI, desktop and mobile have no Orbit.

## Apps

**Built:** one list of apps (`apps/web/lib/orbit/apps.ts`: name, icon, whether it needs an account) and what a
view holds. A saved view naming an unknown app drops it.

- **Built:** the app contract in the core (`services/core/src/apps.rs`). An app has two parts: **actions**, which
  run in the core, and a **screen**, which runs on web and desktop. Apps are not compiled into the CLI. Spaces and
  Servers have actions; Servers has no screen yet.

| Who | How it calls an action |
| --- | --- |
| Tara | As tools in a chat |
| CLI, TUI users, coding agents | `tara <app> <action>`, `--json` for programs |
| Any signed-in program | `GET /v1/apps?q=` (summaries), `GET /v1/apps/{app}` (actions), `POST /v1/apps/{app}/{action}` |

- An action that needs a yes is refused without `tara-confirm: yes`. `idempotency-key` makes a retry safe.
- An action opens no window. After a change it answers with `show: {app, id}`; the web and desktop open that in
  Orbit. A narrow screen is not covered. API keys are refused for now.
- **Chaining:** one request can go through several apps in turn, for example search the web, read reviews, then
  save the report with `write_note`. **Built:** `web_search`, Notes, `open_app` and `close_app` for Tara.
- **Headless:** `tara do "…"` starts an ordinary chat on the server; `tara status` reads it and
  `tara status <id> --watch` says each step. It needs a hosted core to carry on with the person's computer off.
- Not built: a registry for many apps (the list is a line per app in the core), Tara finding apps instead of being
  given every tool, community apps' screens and hosting, `tara open <app>` and web addresses for apps, a Space's
  web address, notifications, answering an approval from the terminal, allowing an action in advance.
  The contributor path and what is missing for vibe-coded Orbit apps: [orbit-app-contributions.md](orbit-app-contributions.md).
- Screenshots are only for checking how something looks.
- Anything that spends, sends, deletes or changes keys needs the person's click.
- Two kinds: **our apps**, trusted; **community apps**, shut in like artifacts, with no access to a person's data
  until they allow it.

## Screens on every size

Every Orbit app follows these rules, so a new one fits a phone without its own fixes.

- **The header is Orbit's, not the app's.** An app describes its header with `AppBar`
  (`apps/web/components/panel/app-bar.tsx`): `crumbs` (where the person is), `views` (two to four ways of seeing
  it), `children` (one or two buttons used too often to hide) and `menu` (everything else, behind ⋯). It never draws
  its own top bar, back button or close button.
- **Narrow (under 28rem of header):** the path is ‹ and the item, and the views take a full row of their own below.
  Wide: the whole path and the views share one row (`globals.css`, "Orbit's header").
- **Closing lives in ⋯.** On small screens Orbit adds Close (this app), Close all apps and Hide Orbit at the end of
  the app's ⋯; an app with no `AppBar` gets an Orbit-only ⋯. Wide screens close from the rail. The sheet's handle
  also hides Orbit (tap or pull down).
- **Size by the panel, not the window.** Orbit is a sheet on phones and a resizable column on wide screens, so a
  window breakpoint says little about the room an app has. Use container queries (`@container`, `@sm:` …) for layout
  inside an app; `lg:` only for what differs between sheet and column.
- **Touch:** tap targets at least 40px on a touch screen (header buttons get this from `globals.css`; size
  others so), nothing that works only on hover, text 14px or larger, no sideways scrolling but code and tables.
- **Toolbars wrap; they do not cut words.** Labels a person needs (a name, a choice) wrap to a new row before they are
  truncated. Truncate only titles that are also shown in full elsewhere.
- **Panels scroll with `ScrollArea`**, and a long list keeps its main action reachable without scrolling to the end.
- Artifacts get the same rules in Tara's brief for them (`crates/artifacts/src/tools.rs`): 375px wide first.

## Artifacts and Projects

| | Artifact | Project |
| --- | --- | --- |
| What | A small React app | Any language |
| Runs | In the browser | In a cloud sandbox |
| Costs | Nearly nothing | Credit |

Projects get a file tree, a real editor (Monaco; a simpler one on phones), terminal output and a preview on a
separate domain. Tara writes the files and runs the commands.

**Sandboxes** are E2B, as in akmrouter. **Built:** `crates/sandboxes` serves `/v1/sandboxes` (start, stop, run a
command, read and write files, a preview address for a port) to signed-in people and API keys, charges the v2
wallet by the second, and gives Tara the same as tools; Tara asks before starting one. Compute is paid with credit,
never Tarapoints; our keys never go inside one.

Not built: screens (no Orbit app yet; CLI and desktop have none either), live logs from a running server (a server
is started in the background and its log read), files that outlive a sandbox, idle sleep, a choice of size, and a
preview on our own domain (it is on the provider's, open to anyone with the address while the sandbox runs).

Sandboxes are for building. Servers (Lightsail) keep things running and take only the customer's SSH key, so Tara
cannot log in unless someone chooses to let it.

## Sharing

People share apps in **Explore**, free or for a few Tarapoints, with tips. A buyer gets their own copy in the Bag,
kept if the maker takes theirs down; a copy from someone else cannot be sold or gifted on. No reviews, disputes
or seller dashboard: report, and staff hide. Tarapoints are earned and never bought; there is a leaderboard.

## Order

1. **Done:** one list of apps, and sessions that keep what is open.
2. **Done:** sandboxes in the core, with Tara's tools to write files and run commands.
3. Projects in Orbit: files, editor, output, preview.
4. Settings, Wallet and the sidebar; then the other apps, Explore and Servers.

This moves sandboxes ahead of step 8 in [features.md](features.md).

## Open

- Free weekly credit runs sandboxes, one at a time for at most 10 minutes, until paid credit could cover the run.
  Say if free credit should not run them at all.
- What earns Tarapoints?
- Proposed against farming points: only points someone earned themselves buy AI credit and rank on the
  leaderboard; points received from others spend only on community apps and gifts; a daily send limit.
