# Hosted Orbit apps (experimental)

**Status:** experimental spike on branch `experimental`. First app: Swarm (`swarmgg/`, app id `inswarmgen`,
deployed at `https://swarmgg.vercel.app`).

A hosted Orbit app is a whole stack of its own — its own web server, its own origin, its own sign-in and its own
database — shown inside Orbit. It is the "third-party app" tier: unlike a built-in app it is not compiled into
`apps/web` and never touches Tara's database; unlike an artifact it is a real product with its own auth.

Swarm also has **actions** (an API Tara calls, exposed as tools/CLI/MCP, with profile and audience management):
see [orbit-app-actions.md](orbit-app-actions.md).

## The two rules

1. **The frame's origin is never Tara's origin.** Swarm is deployed at **`https://swarmgg.vercel.app`** (its own
   Vercel project and Supabase project); Tara is `https://taraspace.space` (or `http://localhost:3000` in
   development). To run the app locally instead, `bun run dev:swarm` on `http://localhost:3001` and set
   `NEXT_PUBLIC_SWARM_ORIGIN=http://localhost:3001` for the web. Different origin means the browser keeps the app's
   DOM, storage and JavaScript away from Tara's.
2. **The only channel between the two is a small `postMessage` bridge**, with origin checks on both sides and no
   secrets in either direction.

## What Tara adds for a hosted app

| Piece | Where |
| --- | --- |
| Registry entry (id, origin, name, icon, group) | `apps/web/lib/orbit/hosted.ts`, `apps/web/lib/orbit/apps.ts` |
| Frame, sandbox, bridge, reload / open-in-new-tab | `apps/web/components/panel/hosted-app-frame.tsx` |
| A URL for the app: `/inswarmgen` and `/inswarmgen/...` | `apps/web/app/(workspace)/(orbit)/inswarmgen/[[...path]]/page.tsx`, `hosted-app-route.tsx` |
| The shared chat + Orbit frame, lifted so `/chat/*` and `/inswarmgen` keep it mounted | `apps/web/app/(workspace)/(orbit)/layout.tsx` |
| `frame-src` allowlist | `apps/web/next.config.ts` |
| Signed-out viewing allowed | `apps/web/components/workspace/workspace-shell.tsx` |

The URL is an entrance, not a copy: `/inswarmgen` renders the ordinary workspace (a new chat on one side, Orbit on
the other) with the app's tab open. Sending a message from there starts an ordinary `/chat/{id}` with Swarm still
open beside it. Opening Swarm from Orbit's All apps on `/chat/{id}` works as before, without changing the URL.

## Security boundary

- **Sandbox:** `allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox
  allow-downloads`. `allow-same-origin` is needed for the app's own cookies and localStorage; it is safe only
  because the frame is a different origin. No top navigation, no modals.
- **CSP on Tara:** `X-Frame-Options: DENY` and `frame-ancestors 'none'` stay. `frame-src` allows `'self'`,
  `https://*.e2b.app` (Code previews) and the Swarm origin (`https://swarmgg.vercel.app`).
- **CSP on Swarm:** `frame-ancestors 'self'` plus Tara's origins only, so nobody else can frame Swarm's sign-in.
- **Cookie caveat:** on `swarmgg.vercel.app` Swarm is a different *site* from `taraspace.space`, so inside the frame
  its Supabase cookies are third-party cookies. Chrome's default profile allows them (verified); Safari/Firefox may
  block them — moving Swarm to a subdomain of the website (`swarm.taraspace.space`) makes its cookies first-party
  and same-site. In that case Tara's session cookies must stay host-only (no `Domain=.taraspace.space`), the core's
  CORS allowlist must not include the app's origin, and state-changing routes must check `Origin`.
- **Bridge in (Swarm → Orbit):** only from the app's exact origin and the frame's own window. Accepted messages:
  - `{ source: "swarmgg", type: "ready", title? }` — the app is up (hides the loading cover).
  - `{ source: "swarmgg", type: "say", text }` — puts text (max 4000 chars) in Tara's composer and shows the chat.
  - `{ source: "swarmgg", type: "openExternal", url }` — opens an `https:` link (or localhost in development) in a
    new tab.
  - `{ source: "swarmgg", type: "link-request" }` — Swarm's Profile pressed "Connect Tara": Orbit calls the core
    action `swarm_link` as the signed-in person and answers with `orbit:link` (a short-lived code, or an error).
- **Bridge out (Orbit → Swarm):** `orbit:init` (app id, theme), `orbit:navigate` (path inside the app, for
  `/inswarmgen/...`) and `orbit:link`. Swarm accepts them only from Tara's origins.
- **Secrets:** the app's secrets are its own (its Vercel environment / `.env.local`: Supabase URL and publishable
  key, `SWARM_ACTION_SECRET`). Tara never gives an app a user's vault secret, and Swarm never sees Tara cookies or
  tokens. The one secret shared with the core is the server-to-server action secret — never sent to a browser.

## Auth inside the frame

Swarm keeps its own Supabase Auth — a second sign-in for now, deliberately, because the point of this spike is an
app with its own stack. Inside the frame Google refuses to render, so `lib/orbit-auth.ts` starts OAuth with
`skipBrowserRedirect` and opens the provider in a popup named `swarm-auth` (`allow-popups-to-escape-sandbox`). The
callback (`app/auth/callback/route.ts?popup=1`) posts `auth-complete` to the frame (same origin) and closes; the
frame's `OrbitBridge` calls `router.refresh()`. If popups are blocked, Orbit opens the sign-in URL in a real tab;
the session cookie is on Swarm's origin, so the frame shares it on refresh.

**Supabase project setting:** Authentication → URL Configuration → Redirect URLs should include
`http://localhost:3001/auth/callback` (dev) and `https://swarmgg.vercel.app/auth/callback` (prod). If they are not
listed, Supabase sends the code to the Site URL (`/?code=…`); the home page forwards that to `/auth/callback`, and
the popup (recognised by its window name) reports back and closes — so sign-in still finishes, but adding the URLs
is the clean fix.

## Running it locally

```powershell
# Tara web on http://localhost:3000 (already: bun run dev:web), then open:
#   http://localhost:3000/inswarmgen
# By default the frame opens Swarm's deployment: https://swarmgg.vercel.app

# To work on Swarm itself locally instead (port 3001), set in apps/web/.env.local:
#   NEXT_PUBLIC_SWARM_ORIGIN=http://localhost:3001
bun run dev:swarm
```

`NEXT_PUBLIC_SWARM_ORIGIN` overrides the origin Tara frames (default `https://swarmgg.vercel.app`). `TARA_ORIGINS`
overrides the origins Swarm lets frame it (`frame-ancestors`; defaults include `http://localhost:3000` and
`https://taraspace.space`). The core's `SWARM_ORIGIN` and `SWARM_ACTION_SECRET` (and Swarm's Vercel env of the same
names, plus `SWARM_PUBLIC_ORIGIN`) are described in [orbit-app-actions.md](orbit-app-actions.md).

## What Swarm itself gained

- `lib/orbit-bridge.ts`, `components/orbit-bridge.tsx`: embed detection (`data-embed="orbit"`), ready hello,
  navigate listener, auth-complete refresh, and the sign-in popup finish.
- "Ask Tara" action on each reel when embedded → `say`.
- Public artifact pages `/p/{slug}` (signed out, OG metadata), and Share now copies that address.
- Popup sign-in flow (`lib/orbit-auth.ts`, callback `popup=1`), with a fallback when Supabase sends the code to `/`.
- Actions for Orbit (`/api/orbit/actions/{action}`), account linking (`/api/orbit/link`, "Connect Tara" on the
  Profile page), audience (`public` / `followers` / `private`) with RLS + feed/search RPCs, and a "Who can see
  this" select per artifact on the Profile page. Migration `20261218000100_orbit_actions.sql`.
- `frame-ancestors` headers, port 3001.

## Known gaps / next steps

- **Two sign-ins** until "Sign in with Tara" (OIDC) is offered to Orbit apps — Supabase can use Tara as an external
  OIDC provider, so Swarm can keep its stack.
- Not yet a generic platform: the registry is one entry in code; no dynamic manifest/registration, install/consent
  or per-app permissions. Swarm's actions are wired by hand (see [orbit-app-actions.md](orbit-app-actions.md)).
- Swarm's OpenAI key in its own server is its own cost; generation is not billed through Tara Gateway.
- Public pages live on Swarm's origin (`https://swarmgg.vercel.app/p/{slug}`); a canonical `taraspace.space` address
  for public artifacts comes with the platform's URL rules.
- Mobile is the iframe's own responsive layout (media queries see the frame's width, which is the panel/sheet
  width) — worth checking on real iOS Safari.
- Verified in this environment: type checks and production builds of both apps; local dev servers and HTTP checks
  of the pages and headers; the Vercel deployment; the frame loading, Ask Tara and sign-in opening a popup.
  Not verified: completing real Google OAuth, or a phone.
