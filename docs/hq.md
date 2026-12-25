# HQ plan

HQ is where staff run Tara, at `hq.taraspace.space`. **Staff only.** Distributors are customers' sellers, not
staff: their area is `taraspace.space/distributor`, on the main site, with their normal account.
Status: **steps 1 to 3 built and tried locally**; not deployed.

## Rules

1. The core decides. HQ only shows screens and sends requests.
2. One person, one account. No shared password or key.
3. A role gets only what its job needs.
4. Nothing that changes money, access or settings happens without an audit row, saved in the same transaction.
5. Distributors are outside people. They are not staff and never get into HQ.
6. Records are never hard-deleted: accounts are disabled, items archived, money corrected by a new entry.

## Shape

```
hq.taraspace.space -> private door -> apps/hq (screens) -> core, HQ port (private) -> Postgres
taraspace.space    ----------------> apps/web          -> core, public port
```

- `apps/hq` is its own Next.js app and deployment in this repository. Shared components move to `packages/ui`.
- The core serves HQ routes (`/hq/...`) on a second port that the public internet cannot reach
  (`CORE_HQ_BIND`). The public port has no HQ routes at all.
- A new crate, `crates/hq`, holds roles, permission checks and the audit log.
- `CORE_ADMIN_KEY` and the core's `/v1/admin/*` are gone.

## Sign-in

- The same auth service, with a second, separate sign-in for HQ (`/api/hq-auth`): passkeys only.
- A passkey is required. Everyone should register two, so a lost device does not lock them out.
- The HQ cookie belongs to `hq.` only, never `.taraspace.space`.
- **A token from the main site does not work in HQ.** HQ sessions are a table of their own (`hq_session`) that
  the main sign-in never reads, and the core accepts HQ requests from that table only.
- Sessions last 8 hours. Money and access changes ask for the passkey again after 15 minutes.
- The first owner is made by a command on the server: `tara-core hq add-owner <email>`. The same command is the
  recovery path. The last owner cannot be removed.
- Removing someone ends their sessions at once.

## Roles

Like Discord: **what can be done is fixed in code; a role is a named set of those switches.**

- A person can hold several roles. Staff live in `core.staff`, apart from the customer account.
- Owner is locked and has everything. Only an owner creates or edits roles.
- Nobody can give, change or remove more than they hold, or change their own access.
- Switches that move money or control access are marked, and need a recent passkey check.
- Every role change is in the audit log. Roles are archived, never deleted.

| Switch | Finance | Support | Operations |
| --- | --- | --- | --- |
| See accounts | yes | yes | |
| Turn accounts off and on | | yes | |
| Add paid credit | yes | | |
| See traffic and errors | | | yes |
| Read the money log | yes | | |
| Read the whole log | | | |
| Invite and remove staff | | | |
| Post announcements to every member | | | |
| Hide and restore what members posted | | | |

Finance, Support and Operations are starting roles the owner can edit. A route with no listed permission cannot
exist. Support sees balances and request records, never chat text, API keys or passwords.

HQ has no general chat. Notes and threads attach to a record (an account, a ticket) when they are built. Team
talk stays in Slack or Discord, and public conversations are in the [office](office.md).

## Distributors

**Built** (`crates/distributors`, `0041_distributors.sql`). A distributor is a member who resells Tara credit.

- They use the main site with their normal account: the Orbit app **Distributor** (`/v1/apps/distributor`,
  signed-in session only; API keys, MCP and chat tools are refused). Any member applies there, and any member
  redeems a voucher there.
- An approved distributor buys **stock** at their discount (0 to 8%, `MAX_DISCOUNT_BPS`): they pay off-site (bank,
  KBZPay, …) and name the method and reference; staff approve it in HQ once the money is seen, and only then is
  the stock added. At most 5 purchases wait at once.
- Stock is not credit. It becomes the receiver's paid credit only when it reaches someone: sent to a member by
  handle (a listed profile), a voucher redeemed, or moved to the distributor's own balance (`use_stock`).
- Vouchers are `TARA-XXXXX-XXXXX-XXXXX-XXXXX` (100 random bits). Only a hash is kept and the code is shown once.
  A cancelled voucher gives its stock back. A wrong, used or cancelled code is a 404 to everyone.
- They see their own purchases, vouchers, sends and customers (a customer shows as `@handle` only when listed),
  and nothing of anyone else's. A paused distributor cannot buy, send or make vouchers; codes already given still work.
- Staff (`distributors.manage`, needs a fresh passkey) approve or reject applications and purchases, and change a
  discount or pause someone, in HQ's Distributors (`/hq/distributors`). Audit category `money`. Nobody but an owner
  decides their own.
- Gaps: no card payments; vouchers never expire; no chat tools, MCP or API keys; the web screen is the plain
  actions screen; no CLI or desktop screen of its own (the CLI reaches the actions from the server).

## Money safety

- Only `crates/wallet` writes balances. HQ calls it with an idempotency key and a written reason.
- Distributor stock is a balance of its own, apart from the distributor's personal credit.
- Carried from akmrouter: purchase request, then review; one approved purchase per payment reference;
  discount 0 to 8%; voucher codes stored only as hashes.
- Nobody approves their own request. Only an owner may add credit to their own account.
- One grant is at most $100, and one person at most $1,000 in 24 hours (placeholders).
- Later: a second person approves large grants, and an alert fires for large or unusual ones.
- A daily job compares every balance with the sum of its ledger entries and reports differences.

## Audit log

`core.audit`: time, actor, role, action, target, before and after, reason, request id, address. Append-only,
enforced by a trigger. No secrets, codes or private content in it.

akmrouter writes its audit row after the action and only logs a failure to write it. v2 writes it in the
same transaction: no audit row, no change.

## Observability

Request events move from memory into Postgres, so numbers survive a restart and cover every copy of the core.

- Home: errors, latency, spend today, provider and tool health, anything waiting for approval.
- Alerts (email at first): error rate, provider down, ledger mismatch, large grant, new staff member,
  repeated failed sign-ins.

## Screens

| Screen | Replaces |
| --- | --- |
| Home, observability | akmrouter admin overview and observability |
| Accounts, one account | akmrouter accounts, TaraSpace users |
| Money: purchases, grants, vouchers | akmrouter purchases, TaraSpace economy |
| Distributor approvals: applications, discounts, stock purchases | **done** (`/hq/distributors`, its own switch; audit category `money`) |
| Models and routes, off switches | akmrouter models and settings. Routes on/off, priority and prices are **done** (Models, owners only). Every price a model has had is in `core.model_price_history`, written by a database trigger and read at `/hq/models/history` (money log); it begins with that release, and a change made outside HQ has no name |
| Usage: model requests, tokens and cost by day, model and person; paid credit added and spent by kind | **done** (`/hq/usage`, traffic; credit with the money log, names with accounts). Added is new credit only; spent is what was charged after holds and refunds, without work still running; gifts to teams are neither |
| Announcements to every member | **done** (`/hq/announcements`, its own switch; a bar above the chat on the main site, closed per browser; ended, never deleted; audit category `content`) |
| Cloud: sandboxes, servers, storage, databases, CI runners and Code projects; live and working counts, who holds them, 14 days of making, and what has gone off (stuck, past its end, unbilled) | **done** (`/hq/cloud`, traffic switch; read-only; counts come from our own tables, not the providers, so a machine the provider holds that we do not list is not seen) |
| Moderation: reported and hidden reviews and projects; hide, restore, keep and clear reports | **done** (`/hq/moderation`; a restore or a clear starts the report count again; audit category `content`) |
| Support: tickets, inquiries, mail | both |
| Shop: products, orders | TaraSpace store |
| Staff, audit log | akmrouter audit |

## Build order

| Step | What | Done when |
| --- | --- | --- |
| 1 | `core.staff`, permissions, audit log, HQ port, first-owner command | A test tries every route with every role |
| 2 | `apps/hq`, passkey sign-in, staff invites | A main-site token is refused; a removed person is signed out |
| 3 | Accounts and "add paid credit" | API keys can be used; every grant has a ledger and an audit row |
| 4 | Observability and alerts | Numbers survive a restart |
| 5 | Distributors, the Distributor app on the main site | **done**: a test shows stock moves once and strangers see nothing |
| 6 | Models and routes, support, announcements, Shop | When those features move |

Online at `hq.taraspace.space` (the production server): `HQ_ORIGIN` in the GitHub `beta` environment turns it on, the
deploy builds the `hq` image, `switch.sh` runs it in each colour and writes its Caddy site (`caddy/hq.caddy`).
There is no private door in front for now: every page and route needs an HQ passkey session, and a main-site
token is refused. Gap: a tested restore of the backups.

## Running it

Locally: set `HQ_ORIGIN=http://localhost:3200` for both the core and the auth service, run `bun run db:migrate`,
then `bun run dev:api`, `bun run dev:core` and `bun run dev:hq`.

The first owner is made on the server, never in the browser:

```
HQ_ORIGIN=<where HQ is served> cargo run -p tara-core -- hq add-owner <email>
# on the production server:
cd /opt/tara && docker compose -p tara-$(cat live) -f app.yml --env-file .env exec core tara-core hq add-owner <email>
```

It prints a link that works once and expires. Open it, save a passkey, then add a second one on another device.
Running the command again for the same email makes a new link, which is how an owner who lost their passkeys

With `RESEND_API_KEY`, `RESEND_FROM_EMAIL` and `RESEND_FROM_NAME` set on the core, `add-owner` and an invite made in HQ also email the link to that address (`crates/hq/src/mail.rs`, Resend). The link is still printed or returned, so a failed email loses nothing. The link is the only thing ever emailed.
gets back in.

## To decide

- A private door (Cloudflare Access or Tailscale) in front of the passkey sign-in, later.
- The grant limits, and when a second person must approve.
