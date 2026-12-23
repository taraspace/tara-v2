# Tara v2 plan

One codebase for TaraSpace and Tara[platform], and the place your other projects plug into.
v2 is live at taraspace.space with real members since 2026-12-12, and v1 is offline. The plan carried no users or
balances over from v1.

Status: **proposal** except where a step says "done". Numbers marked (placeholder) need a decision.

The full list of what must be carried over, and the one-credit design: [features.md](features.md). The admin app, called HQ: [hq.md](hq.md). Orbit as an operating system: [orbit.md](orbit.md). How the team ships: [team.md](team.md).

## Shape

```
apps/web          Next.js (screens only)                     skeleton done
apps/cli          Bun CLI, TUI inside                        sign-in and booking
apps/desktop      Tauri                                      sign-in and booking
apps/mobile       Expo (Android, iOS)                        later
services/api      TypeScript: sign-in and product features   accounts and booking
services/core     Rust (Axum): money, keys, gateway, tools   skeleton done
services/agent    Tara on eve, run as its own service        later
packages/sdk      TypeScript client used by every app        skeleton done
```

Rule: **apps show things, the core decides things.** Accounts, money, tools and servers live behind the core's API.
New work is Bun + TypeScript unless it touches money, machines or secrets.

## Carried over from v1

Design tokens, shadcn components, brand, chat message elements, the landing page, privacy and usage policy.
Still to do: links on the landing page (`/chat`, `/spaces`, `/reviews`, Shop and others) answer 404 until those
features exist; its text describes v1 features; the two policies describe v1 data handling and need review
before launch; no contact page (it needs a backend); the sidebar shell waits for chat and accounts.

## Connecting your other projects

Projects stay in their own repositories. Each connects in up to three ways:

1. **Tools.** It runs a small service and lists its tools in the apps file; Tara, the SDK and the CLI can then call them. (Done for plain HTTP JSON.)
2. **Sign in with Tara.** Its users sign in with the same account. (Step 2.)
3. **One wallet.** Its usage is charged through the core. (Step 3.)

Programs that are not services (a CLI) run inside a sandbox the core starts. (Step 5.)

| First candidates | What it would offer |
| --- | --- |
| taraference | run models |
| tarafold | find equations in CSV data |
| kest | coding agent |
| argus, lsi | research data |

Pick two for the first release. Check each one's licence before offering it to others.

Not built yet for tools: checking arguments against the schema, authenticating the core to the tool, per-tool
timeouts and prices, streaming and long-running calls, MCP.

## Balances

| Balance | Source | Spends on | Expires |
| --- | --- | --- | --- |
| Tarapoints | admin grant, tasks, Shop sales | Shop | no |
| Free weekly credit | automatic, $5 | AI inside Tara apps | weekly |
| Paid credit | distributors, payments, Shop (bought with Tarapoints) | AI, API keys, servers, databases | no |

AI spends free credit, then paid credit. 1,000 units = $1, whole numbers only, append-only ledger,
an idempotency key on every movement, reserve before a call and settle after.
Distributors keep stock apart from their own balance, and recharge by email or voucher.

Open: recharge any account or only own customers; which tasks earn points;
a total weekly budget for free credit.

## Rules from day one

- Any copy of a service can serve any request. Nothing that matters is kept only in memory.
- Slow work (agent turns, sandboxes, deploys, email) goes in a queue.
- Per-user and per-organization limits on requests, running jobs and spend. Fair queueing.
- One request id across web, core and agent.
- Lists are paginated. The API is versioned (`/v1`).
- Load tests run against a fake model provider.

Target (placeholder): 5,000 signed-in users, 1,000 answers streaming at once, no lost or double charge when a
server is killed mid-request. Not tested.

Today's limit on running calls (`CORE_MAX_CALLS`) is per copy, not per user.

## Security

Done: hashed per-user API keys that cannot reach account or admin routes, sign-in tokens checked against the
session, at most 8 model calls in flight per account, API and admin keys kept apart, 256 KB request limit, a cap on running calls, no redirects to tools,
plain http to tools only on the same machine, `unsafe` Rust forbidden, security headers on the web, and CI
(below). The tool and admin routes still use single development keys, with no rate limit on wrong
guesses: do not expose the core to the internet yet.

To come with the steps that need them: key scopes, rate limits,
an append-only audit log of admin actions, two-factor sign-in for admins, sandbox network rules,
signed calls from the core to tools, backups with a tested restore.

CI on every push and pull request: format, lint, types, tests, build, secret scan (gitleaks), dependency
audit (bun, cargo), also weekly. **Rule: CI finishes within 2 minutes**; jobs run in parallel and each is
cut off at 2. Not yet timed on GitHub. Dependabot updates; third-party actions pinned to a commit.
To switch on by hand in GitHub: require these checks on `main`, and secret scanning where the plan allows.

## Admin observability

Done: one request id on every request and log line, a log line per tool call, and `GET /v1/admin/stats`
(calls, failures and time per tool, refused and busy requests, the last 100 calls). It never records
arguments or results. The numbers are per copy and reset on restart.

Next: store events in Postgres (step 2), then an admin page behind admin sign-in: traffic, errors, latency,
spend per user and model, tool health, audit log, alerts. No admin page before there is sign-in.

## Hosting and self-hosting

Web may stay on Vercel. Core and agent run on our own servers with Postgres and Redis; sandboxes stay with a
hosted provider behind our own interface. eve self-hosts with `eve start` and a Postgres world; upgrading eve
strands running sessions, so pin its version.

Self-hosting later: Docker Compose, a command that creates the first admin key, optional external sign-in (OIDC),
optional extras (storage, sandboxes, email, video), billing that can be switched off. No licence chosen yet.

## Build order

1. **Skeleton** (done): core with a tool registry, SDK, web page, tests.
2. **Accounts:** Postgres, Better Auth with Google (decided; next-auth is not used), per-user API keys, device login. Replaces the development key.
   Better Auth runs in TypeScript; the core checks its tokens against its public keys, as `akmrouter` does today.
3. **Wallet and model gateway:** bring over from `akmrouter` (reserve, settle, ledger, distributors) and add free and paid credit.
4. **Agent:** Tara as its own service, calling the core's tools.
5. **Sandboxes and coding:** connect a repository, run, open a pull request, then deploy.
6. **CLI and TUI,** then desktop, then mobile.

First release: steps 2 to 4 plus two connected projects.

Before mobile: app-store rules on selling credit, and a Sign in with Apple option on iOS.
