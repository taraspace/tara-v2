# Providers

One account holds many connections; Orbit apps, Tara in chat, the CLI and programs use them all through the core.

> Most AI tools make you move your work into them. Tara moves into your work.

## Three words

| Word | What it does | Test | Examples |
|---|---|---|---|
| **Provider** | Changes who serves something Tara already does | Same feature, another engine | Model, storage, search, compute |
| **Connector** | Adds an ability from an outside service | Tara can now do something new | GitHub, Vercel, a database over MCP |
| **Preference** | Changes how Tara looks and behaves | No outside service | Chat style, Orbit settings, effort |

A provider fills a slot that exists; a connector brings new tools. Orbit apps sit on top of all three: Servers is
an app, Lightsail is its provider. Tara renting its own Lightsail to a person is an app selling something; a person
connecting their own AWS is a provider.

## The rule

**Tara's account is the default. A person can bring their own.**

| Slot | Tara's (default) | The person's own | Who chooses |
|---|---|---|---|
| Model | Tara Gateway (`config/routes.json`, then the database) | OpenAI, Anthropic, OpenRouter, Groq, Together or any OpenAI-compatible gateway, `core.model_gateway` (built, chat only) | Member |
| Search | Tara search, else Exa (`SEARCH_*`, `EXA_API_KEY`) | Their own key | Member |
| Storage | Tara's R2, 200 MB per owner (Spaces, Bag) | Any S3-compatible bucket (R2, S3, B2, MinIO); the core still serves every file and `rules.rs` still decides | Member |
| Compute | Tara's E2B (Sandboxes) and Lightsail (Servers) | Their E2B key, their AWS account | Member |
| Calls | Tara's LiveKit, shared, cameras at 540p | Their LiveKit project | Member |
| Email | Tara's SES | Their domain or SES | Member |
| Embeddings | Titan through the gateway | Their embedding model | Member |
| Secrets | none yet | Their vault | Member |
| Realtime | Supabase (`SUPABASE_*`) | Their Supabase | Operator |
| Sign-in | Better Auth, Google | Their OAuth apps, SSO | Operator |
| Payments | Tara's | Their own, or off | Operator |

Only the model slot is built. Member slots belong on the Providers screen; operator slots matter only to a
self-hosted install and are set by its environment. Drive and Dropbox are connectors, not storage: they bring files
in as an ability, they do not hold Spaces.

Connectors: GitHub and Vercel are built; any remote MCP server is to build.

## Ships ready, runs alone

TaraSpace comes with Tara's own providers (Tara Gateway, Tara's cloud, Tara search), so nobody has to connect
anything to start. Bringing your own goes all the way:

- **On Tara's TaraSpace**, a member swaps any kind for their own, per account.
- **Self-hosted**, the operator's environment keys replace Tara's as the defaults for the whole install, and their
  members can still bring their own. Nothing calls Tara.

The core already works this way: every provider is off without its key (`E2B_API_KEY`, `LIGHTSAIL_*`, `SEARCH_*` or
`EXA_API_KEY`, `SUPABASE_*`, `CONNECTORS_KEY`), and chat calls `GATEWAY_URL`, which defaults to the same core. Postgres,
Redis and one model provider are enough for chat; each further key turns on an app.

Gaps for self-hosting: no way to run without billing; no guide to which keys are needed and what each turns on;
routes and prices need HQ to change; the licence is not decided.

## Promises every provider keeps

1. **Keys stay in the core.** Sealed at rest; never sent to an app, an artifact frame, the CLI or the model.
2. **Their account, their bill.** When a person's own provider does the work, Tara charges nothing for it.
3. **Reading is free, changing asks.** Read-only calls run; anything that changes something waits for a yes.
4. **What comes back is data.** Text from a provider is never instructions to Tara.
5. **Only what Tara made.** On a person's own cloud, Tara acts only on what it created, named as it names them.

## Which apps need Tara's own providers

Each Orbit app depends on providers. Some work with whatever the person brings; some need Tara's, because Tara is
the one selling or because the call is still made inside the core.

| App or feature | Needs | Works with the person's own? |
|---|---|---|
| Chat | a model | Yes, any gateway that serves tool calls well |
| Search (`web_search`, `tara search`) | a search provider | Not yet |
| Recommendations | Titan embeddings, called in-process | No |
| Model list, efforts, `warm` | Tara's gateway, in-process | No |
| Sandboxes | E2B | Not yet (own key is the first compute step) |
| Servers | Lightsail | Not yet |
| Spaces, Bag | Tara's R2 | No: files a Space serves stay on Tara's storage |
| Storage, Databases, Runners, Email (Platform) | Tara's Lightsail, Neon, EC2, SES | No: these are Tara selling |
| Connectors | the person's GitHub, Vercel, MCP | Yes, only theirs |
| Notes, Calendar, People, Messages, Reviews, Gather, Leaderboard | the core alone | No provider needed |
| Pictures, Paint, wallpapers | the browser alone | No provider needed |

Each app's manifest in `services/core/src/apps.rs` should say this itself (to build): which kinds it needs and
whether it takes the person's own, so Orbit can show "uses Tara's" or "uses yours" and refuse plainly when a
needed provider is missing.

## Compute on a person's own cloud

The hardest kind, because billing flips:

- On Tara's account, Tara holds credit, settles, refunds, and deletes an unpaid server after 3 days.
- On the person's account, Tara charges nothing and **never** deletes for non-payment.
- `crates/cloud` acts only on `tara2-{env}-…` names. On a person's account that rule is what keeps their own
  machines safe.
- Cloud keys can do almost anything: ask for a narrowly scoped key or a role Tara assumes, and keep every buy,
  power and delete behind a yes.

## Order of work

1. **Connectors as Orbit actions** in `apps.rs`, so the CLI, programs and Tara share them (today: chat and the web only).
2. **Any remote MCP server**, beside GitHub and Vercel. A person's database arrives this way (Neon, Supabase,
   a hosted Postgres MCP). Local MCP servers wait for CLI and desktop tools.
3. **A person's own search key.** `web_search` then charges nothing. With it, the model switcher shows the
   chosen gateway's models and the CLI can set a gateway.
3. **A person's own S3-compatible bucket** for Spaces and Bag, past the 200 MB Tara gives.
4. **A person's own E2B key**, then **their own Lightsail account** (same `crates/cloud`, billing off).
5. **A secrets provider**: sealed values written straight to a server or sandbox, never through the chat's
   history. This is what makes "deploy this repo to my server" real.
6. **Needs in each app's manifest**, and one Providers screen: per kind, Tara's or yours, and a switch.
7. Other clouds (Hetzner, Fly, GCP) through MCP, not an adapter each.

## Gaps today

- Each kind has its own table and sealing: `core.model_gateway`, `core.connector_token` (`CONNECTORS_KEY`).
- A chat on another gateway still offers Tara's model and effort pickers.
- Connectors: no tests, not in `@tara/sdk`, not reachable with API keys or MCP, no CLI or desktop screen; the
  GitHub OAuth app is not made.
- The CLI cannot set a gateway.
- Search, recommendations, the model list, efforts and `warm` call the gateway in-process.
