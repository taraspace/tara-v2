# Orbit app actions: Swarm as a tool for Tara

**Status:** experimental, branch `experimental`. First app: Swarm (id `inswarmgen`, host `https://swarmgg.vercel.app`).

An Orbit app is more than a screen in a frame. It has **actions** — an API it offers — and the same actions show up
everywhere: as Tara's chat tools, at `/v1/apps/inswarmgen/<action>`, in `tara inswarmgen <action>`, on Tara's MCP
server (`/mcp`), and as a screen change (`show: {app: "inswarmgen", id}` opens `/inswarmgen/p/<slug>`).

## How it fits together

```
Tara chat / CLI / SDK / MCP
        │  tool call, e.g. swarm_set_audience
        ▼
Tara core  (crates/swarm + services/core/src/apps.rs)
        │  POST {SWARM_ORIGIN}/api/orbit/actions/set_audience
        │  x-tara-secret: SWARM_ACTION_SECRET
        │  x-tara-account: <the person's Tara account id>
        ▼
Swarm's own server  (swarmgg, its own deployment and Supabase)
        │  verifies the secret, computes proof = HMAC-SHA256(secret, "swarm:<account>")
        │  calls a SECURITY DEFINER function with the publishable key
        ▼
Swarm's Postgres  (audience, tara_links, personas, artifacts …) — never Tara's database
```

- **The app owns its data and its stack.** Tara's core stores nothing from Swarm; `crates/swarm` is only an HTTP
  client that knows the app's origin, the shared secret and the tool list.
- **One shared secret, two directions of trust.** `SWARM_ACTION_SECRET` lives in the core's environment and in
  Swarm's server environment (Vercel env in production, `.env.local` locally). It is never sent to a browser.
  - Core → Swarm: `x-tara-secret` proves the call came from Tara; `x-tara-account` says who it acts for.
  - Swarm → database: the owner functions take a proof (`swarm_proof_ok`) computed from the same secret, so the
    public anon key alone cannot call them even though they are `SECURITY DEFINER`.
- **Account linking is explicit.** Tara's account id and Swarm's profile id are different identities. The link is
  made from Swarm's Profile page ("Connect Tara"):
  1. Swarm sends `link-request` over the Orbit bridge.
  2. Orbit calls the core action `swarm_link` as the signed-in person and gets a short-lived code
     (`<account>:<expires>:<HMAC(secret, "link:<account>:<expires>")>`).
  3. Orbit posts it to the frame as `orbit:link`.
  4. Swarm's `/api/orbit/link` verifies the code with the secret, uses the person's Supabase session to write
     `tara_links(profile_id, tara_account)` under RLS ("insert own"), and refreshes the page.
  The person is not linked until they press the button; signing in to Swarm alone shares nothing with Tara.

## The tools

Defined in `crates/swarm/src/tools.rs`, dispatched by `crates/swarm/src/lib.rs` and registered in
`services/core/src/apps.rs` (`Kind::Swarm`, `APPS`, `SCREENS`, `show`), `chat_tools.rs` and `mcp.rs`.

| Tool | Action | What it does | Needs link | Asks first |
| --- | --- | --- | --- | --- |
| `swarm_feed` | `feed` | Public artifacts (and the person's own) from Swarm's For You feed; optional `tag`, `limit`, `offset` | no | no |
| `swarm_search` | `search` | Search artifacts and creators by title, caption, tag, handle or name | no | no |
| `swarm_artifact` | `artifact` | One artifact by slug; the screen opens `/inswarmgen/p/<slug>` | no | no |
| `swarm_my_profile` | `profile` | The person's Swarm profile + persona (bio, vibe, tone, interests, preferred kinds) and whether Tara is linked | yes | no |
| `swarm_my_items` | `mine` | The person's own artifacts and who sees each (`public` / `followers` / `private`) | yes | no |
| `swarm_update_persona` | `update_persona` | Change bio, vibe, tone, interests or preferred artifact kinds | yes | no |
| `swarm_set_audience` | `set_audience` | Set who sees one artifact: `public` (anyone), `followers` (people who follow them), `private` (only them). Opens it in Swarm | yes | **yes** |
| `swarm_link` | `link` | Mint a short-lived linking code (used by Orbit's frame; not a chat action) | — | no |

`ask_first` is the core's existing rule: in chat Tara asks the person to confirm the exact arguments before the
call runs; `tara inswarmgen set_audience --json` with a Taraspace key confirms with `tara-confirm: yes`.

## The profile-management flow

The person talks to Tara the way they think about it:

> "I want people who follow me to see this one."

1. Tara calls `swarm_my_items` to see the person's artifacts (slug, title, current audience).
2. Tara picks the one they mean (asking if it is not clear) and calls
   `swarm_set_audience { slug: "…", audience: "followers" }`.
3. Because the tool is `ask_first`, Tara confirms: *"Set 'Night Orbit' so only your followers can see it?"*
4. After yes: core → Swarm `/api/orbit/actions/set_audience` → `swarm_set_audience` RPC → `artifacts.audience = 'followers'`.
5. The result includes `artifact.slug`, so Orbit opens the artifact in Swarm (`show`), where the new audience is visible.

The same works for `public` ("let anyone see this"), `private` ("keep this to myself"), and for the persona:
*"change my Swarm bio to … and my vibe to calm"* → `swarm_update_persona`.

**Who can see what** is enforced in Swarm's database, not in Tara:

- `artifacts.audience` (`public` / `followers` / `private`, default `public`).
- RLS on `artifacts`: public, own, or followers-only when the viewer follows the author.
- `get_feed`, `search_feed`, `search_creators`, `get_comments` are audience-aware.
- `/p/<slug>` and the anon action endpoint only see what the anon role may see; followers-only and private items
  return 404 for everyone else.
- The Profile page in Swarm has a "Who can see this" select per artifact (RLS update own), plus the "Connect Tara" card.

Migration: `swarmgg/supabase/migrations/20261218000100_orbit_actions.sql` (additive; existing artifacts stay public).

## Where the settings live

| Variable | Where | Value |
| --- | --- | --- |
| `SWARM_ORIGIN` | `services/core/.env.local` / core deployment | `https://swarmgg.vercel.app` (or `http://localhost:3001` for a local Swarm) |
| `SWARM_ACTION_SECRET` | core env **and** Swarm env (Vercel production, or `swarmgg/.env.local`) | 64 hex chars; also stored in Swarm's private `swarm_config` table as `action_secret` |
| `SWARM_PUBLIC_ORIGIN` | Swarm env (Vercel production) | `https://swarmgg.vercel.app` — the base of `url` in action results |
| `NEXT_PUBLIC_SWARM_ORIGIN` | `apps/web/.env.local` (optional) | overrides the frame origin; default is `https://swarmgg.vercel.app` |
| `TARA_ORIGINS` | Swarm env (optional) | space-separated origins allowed to frame Swarm (`frame-ancestors`); defaults include `https://taraspace.space` and `http://localhost:3000` |

To rotate the secret: update `swarm_config` (`insert … on conflict do update`), the core env and the Vercel env,
then redeploy Swarm and restart the core.

## MCP: projection, not a second contract

MCP is how AI agents call tools. Tara already is an MCP server (`/mcp`), and `inswarmgen` is in `OFFERED`
(`services/core/src/mcp.rs`), so any MCP client the person authorizes sees the `swarm_*` tools — the same list as
chat and `/v1/apps/inswarmgen/*`. The app does not need its own MCP server for Tara to use it.

If Swarm (or another app) also wants to be an MCP server for outside agents, that can be added later as another
surface over the same actions. Conversely, an app that *only* speaks MCP can be wrapped by the core's connector
layer as a separate "MCP app" tier. For native Orbit apps, actions stay the contract: they also carry `show`,
`ask_first`, the CLI and the screen.

## What is still missing

- The app list is still static in `apps.rs`; a manifest registry (`core.app`, install/consent, per-app scopes) is the
  next platform piece.
- Linking requires a Supabase session in Swarm (the person signs in there once). "Sign in with Tara" (OIDC) would
  remove the second sign-in.
- Only the first-party Swarm has actions wired; adding another hosted app means another crate + endpoint for now.
- Swarm's own generation (its OpenAI key) is not billed through Tara Gateway.
- Public artifact pages live on `https://swarmgg.vercel.app/p/<slug>`; a canonical `taraspace.space` address comes
  with the platform URL rules.
