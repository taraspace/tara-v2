# Everything v2 has to carry

Every feature of TaraSpace (`tara_workspace`) and Tara[platform] (`akmrouter`). v2 is not finished while a row
here is still "to do" or has no decision to drop it.

## How akmrouter comes in

It is already Rust (Axum, about 21,500 lines) with its own money tests, so its code **moves** into
`services/core`; it is not rewritten.

1. Copy `backend/src` into core modules: `wallet`, `gateway`, `compute`, `data`, `email`, `payments`, `recs`, `admin`.
2. Its 25 migrations become one fresh set in a `core` database schema (no v1 data is carried over).
   The core owns `core.*`; the API owns `public.*`. The API never writes a core table.
3. `akm_users` becomes `core.account` (role, distributor, discount, active), keyed by the Better Auth user id (UUID).
4. Its token check (`session.rs`) stays: Better Auth now lives in `services/api`, and the core verifies the
   ten-minute tokens against `/api/auth/jwks` (issuer `tara`, audience `tara-core`). Tokens are issued today;
   the core does not check them yet.
5. Its API keys (hashed, cached, billed) stay in the core.

## Where it stands

Moved and tested: accounts for the gateway, API keys, the wallet (hold, settle, refund), chat completions with
streaming and fallback, embeddings, rerank, image editing, text to speech, web search, the model list with kinds and
prices, request records, and `GET /v1/admin/gateway`. Routes and prices are in the database (`core.model_route`,
`core.model_price`); `config/routes.json` only adds what is new, and owners change them in HQ under Models.
All of it is tested against stand-in providers, not yet run against real ones.

Where each can be used: API, SDK and web (Settings, Models) have every kind. The CLI lists models and searches
(`tara models`, `tara search`); embeddings, rerank, images and speech have no command. The desktop app has none of
it. Tara searches with `web_search`, through the same code.

Gaps: no model makes a picture from words (all image models edit a picture), and none turns speech into text.

Not moved: everything else in the akmrouter table below, including Anthropic Messages, Responses,
distributors and per-minute rate limits. Paid credit is added only by staff in HQ, so API keys of an account
without it answer "Insufficient credit". Servers are rewritten in `crates/cloud` (as an Orbit app, paid from paid
credit), not yet run against real Lightsail; object storage is not started. Code is copied into crates (`crates/auth`, `crates/wallet`, `crates/gateway`), not into core modules.

## One credit

Both apps already use the same unit: **1000 units = $1**. One wallet in the core, one append-only ledger.

| Balance | Comes from | Pays for | Spent |
| --- | --- | --- | --- |
| Free weekly | automatic, $5 | AI in Tara apps | 1st, resets weekly |
| Paid credit | distributor, voucher, payment, Shop (bought with Tarapoints) | everything, API keys included | after free |

Tarapoints are not credit and are managed apart from the credit wallet:

- People earn them by doing certain things on the platform.
- They spend them in the Shop, on digital products and other items.
- Only an admin can make a credit product. Buying one with Tarapoints adds **paid credit**. The order is the
  idempotency key, so points are taken and credit added once, or neither.

```
chat, Spaces, API key, CLI, SDK, sandbox, server, database, email ...
                              |
                   core: reserve -> run -> settle
                              |
                    one wallet, one ledger
```

Credit bought in the Shop is paid credit, not a pool of its own (decided 2026-12-04). The ledger still records
where each amount came from, so a Shop order can be refunded.

Rules: every spend names an idempotency key; a refund returns to the balance it came from; the product API
asks the core to charge (with a service key) and never edits a balance; a Space reply names who pays.

## From akmrouter (all to the core, screens in `apps/web`)

| Feature | Note |
| --- | --- |
| Chat completions, Anthropic Messages, Responses APIs | Claude Code, Codex and opencode keep working |
| Embeddings, rerank, images, speech | **core, web, SDK**: images are editing only; speech is text to speech only |
| Web search (Tara/SearXNG, Exa) | **core, web, SDK, CLI, and Tara's `web_search`**. Reading whole pages to do |
| Model routes, providers, prices, public catalog | **core, HQ**: routes and prices in the database. Providers are still set by environment; the catalog needs a sign-in or key |
| API keys, request logs, usage analytics, playground | |
| Wallet, ledger, transfers, purchases, vouchers | becomes the one wallet above |
| Distributors: customers, credit, vouchers, usage, audit, applications | |
| Admin: accounts, routing, models, purchases, settings, audit, observability, feature flags | merged with TaraSpace admin |
| Support tickets, announcements | |
| Sandboxes (E2B) | also the base for coding and pentool |
| Servers and object storage (Lightsail) | real monthly cost; keep the budget alert. Servers built, storage next |
| Managed Postgres (Neon) | off in v1: needs a paid customer org |
| CI runners (EC2, GitHub App) | webhook and app settings move |
| Email service (SES) | |
| Payments (USDC, non-custodial) | testnet demo in v1 |
| Recommendations | |
| Docs and models pages, distributor sign-up | |

## From TaraSpace (product logic in the core, one crate a feature; screens in `apps/web`)

| Feature | Note |
| --- | --- |
| Booking | **done**: API, web, CLI/TUI, desktop. No emails, calendar entry or Meet link yet |
| Calendar, events, ICS, planner | **core**: events with invitations, tasks, day planning, bookings shown, as an Orbit app (web screen, CLI and Tara use it). Desktop screen, ICS, invite emails, Meet room and message thread per event to do |
| Meet rooms (LiveKit) | **core**: start a call, share the link, up to four, with screen sharing and chat (web). Desktop screen to do |
| Gather: meet now, drop-ins, matching, circles | **core**: meet now, with a ready check, as an Orbit app (web screen, CLI and Tara use it). Drop-ins, daily matching and circles need a scheduled job |
| Messages | **core**: threads, requests, blocks, reports, as an Orbit app (web screen, CLI and Tara use it). Desktop screen, staff review of reports to do. Live updates through our own Redis: the web listens, CLI and desktop do not |
| Profiles, people, leaderboard | **core**: handle, about, listed, find, block (CLI and Tara use it; web has them inside Messages). Occupation and interests to do |
| Leaderboard | **core**: overall, Tara and reviews boards over a week, a month or all time, named only if asked, as an Orbit app (web screen, CLI and Tara use it); signed in only. Meetings and Space replies boards (wait for Gather and Space questions), a public page and a desktop screen to do |
| Spaces: pages, answers, inbox, stats, business fields | **core and web (Orbit app)**: files, pages and doors ([spaces.md](spaces.md)). Public web address, CLI and desktop screens, answers, inbox, stats and business fields to do; replies charged through the core |
| Space mailboxes (Stalwart) | needs its mail server |
| Badges | |
| Reviews | **core**: post, edit, take down, search, one page per reviewed thing, reports that hide, as an Orbit app (web screen, CLI and Tara use it); signed in only. Photos, public pages for guests and search engines, staff hide/show in HQ and a desktop screen to do |
| Notes | **core**: write, read, search, archive, as an Orbit app (web screen, CLI and Tara use it); signed in only. Desktop screen to do |
| Bag: Tarapoints, artifacts (multi-file) | points are managed apart from credit |
| Shop: listings, orders, addresses, gifts, credit products | money moves only in the core |
| Chat with Tara, history, photos, model picker | `services/agent` (eve). **Web only**: real replies through the model gateway, model picker, session list, search, rename, delete. No agent or tools yet; history stays in the browser; no photos |
| Workspace sidebar and settings | **web only**: `/settings` pages for account, usage (both balances), API keys, appearance. Profile, addresses, connectors, points to do. Other sidebar pages say they are not moved |
| Tara's tools (about 40), pentool drawings | call the API and core |
| Connectors (Vercel Connect) | ties to Vercel: decide before self-hosting |
| Admin: users, inquiries, inbound and sent email, store, economy | |
| Contact form, notification emails, SEO, `llms.txt` | |
| Lastwagon | retired in v1: **proposed: do not bring over** |

## New in v2

| Feature | State |
| --- | --- |
| Better Auth: Google, tokens, device sign-in | done in the API; no Google keys yet |
| Better Auth MCP (`@better-auth/mcp`, `oauth-provider`): other agents sign in and use Tara tools | to do |
| Better Auth `organization` (teams), `admin`, `two-factor` for staff, `passkey` | to do |
| Redis for sessions and limits | done |
| CLI, TUI, desktop, mobile, SDK | first three do sign-in and booking; mobile to do |
| Connected projects (pentool, taraference, ...) | tool registry done |
| Headless self-hosting | to do |

## Order

1. Accounts and booking (done, except Google keys and hosting).
2. **Wallet and model gateway from akmrouter.** Everything that costs money waits for this.
3. Chat, agent, artifacts, search, usage.
4. Spaces, reviews, badges, profiles.
5. Calendar, planner, messages, Meet, Gather.
6. Shop, gifts, Tarapoints.
7. Distributors, admin, support, announcements.
8. Sandboxes, servers, storage, databases, runners, email, payments, recommendations.
9. MCP, mobile, self-hosting.

Sandboxes now come before the rest of step 8, for Orbit Projects: [orbit.md](orbit.md).

This is months of work, not days. A first launch can be steps 1 to 3; v1 keeps running for the rest.

## Open decisions

- Launch with steps 1 to 3, or wait for everything?
- Sign-in: Google for anyone, plus email accounts made by distributors (v1 platform has no open sign-up)?
- Does free weekly credit work with API keys? (Built as no, apps only; change if wanted.)
- Realtime: our own Redis (`crates/realtime`).

## Risks

- **CI under 2 minutes** once 21,500 lines of Rust arrive: not proven. Expect to need caching and splitting the
  core into smaller crates, and its money tests need a Postgres service in CI.
- akmrouter's VPS has 512 MB; v2 (core, API, agent, Redis) will not fit on it.
