# TaraSpace

**Tara** is an AI assistant you talk to in a chat, with a panel of small apps beside it (**Orbit**) that Tara can
open, read and use for you: notes, calendar, messages, files, code sandboxes, servers, design, data analysis and
more. Everything runs through one public API, so the website, the terminal and the desktop app do the same things.

In production at [taraspace.space](https://taraspace.space), with real members since December 2026.

## How it fits together

| Where | What |
| --- | --- |
| `services/core` and `crates/` | **The core (Rust).** The one public API: chat and replies, the model gateway, the wallet (the only code that writes credit), and one crate per product area (artifacts, sandboxes, spaces, messages, calendar, notes, and so on). |
| `services/api` | Sign-in (Better Auth) and booking, TypeScript. Booking is moving to the core. |
| `apps/web` | The website and Orbit (Next.js, screens only). |
| `apps/hq` | Staff screens, deployed on their own. |
| `apps/cli` | The `tara` command line and terminal UI. |
| `apps/desktop` | Native desktop app (Tauri). |
| `apps/android` | LinguaLocal, a live interpreter app (Kotlin, still a reference). |
| `packages/sdk`, `packages/ui` | The client every app uses, and the shared design system and chat drawing. |
| `tarac/` | **Tarac**: our C-native training stack (CPU and CUDA, exports ONNX). |
| `ml/` | The ML lab (Python): simulators, PyTorch training, ONNX tools. Never serves anything. |
| `tarafold/`, `taraference/`, `taralab/`, `doorway/` | Engines brought in from their own repos, each with its own workspace and licence. |

The rule: **apps show, servers decide.** Money, API keys and the model gateway belong to the core; apps call it
through `@tara/sdk`. [`AGENTS.md`](AGENTS.md) is the detailed map of every area, its rules and its known gaps;
[`docs/plan.md`](docs/plan.md) is the direction. The pages under `apps/web/content/docs/` are drafts and are not
a source of truth.

## Run it locally

You need [Bun](https://bun.sh), Rust, Redis and a Postgres database.

```bash
bun install
cp services/api/.env.example services/api/.env.local   # fill in, never commit
bun run db:migrate                                     # sign-in tables and the core's tables
redis-server                                           # sessions, limits, replies in progress

bun run dev:api                                        # http://127.0.0.1:4871
CORE_API_KEY=some-long-development-key bun run dev:core
bun run dev:web                                        # http://localhost:3000
```

Sign-in is Google: set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, with the redirect address
`http://localhost:3000/api/auth/callback/google`. The core needs `DATABASE_URL`, `CORE_API_KEY` and `REDIS_URL`;
features that call outside services (sandboxes, search, storage, providers) stay off until their keys are in
`services/core/.env.local`.

```bash
bun run tara help        # the CLI (`bun run tara` opens the chat)
bun run tara tui         # menus in the terminal
bun run dev:desktop      # desktop app (needs Rust)
bun run dev:hq           # staff screens
```

The CLI reads `TARA_API_URL` and `TARA_CORE_URL`. The desktop app takes `TARA_URL` when built.

## Check your change

```bash
bun run lint && bun run test && bun run typecheck && bun run build
```

The Rust money, gateway and chat tests run only when `TEST_DATABASE_URL` points at an empty throwaway Postgres
(chat tests also need `TEST_REDIS_URL`); without it they are skipped locally and fail in CI. CI must finish in
5 minutes (10 for the Rust jobs when their cache is cold). Pushes to `main` deploy to production (blue-green, see [`deploy/README.md`](deploy/README.md)), so
work on a branch and open a pull request.

## Audit us

The code that runs taraspace.space is public, so you can check what we do with your data. [SECURITY.md](SECURITY.md) says
where to look, and [docs/google-verification.md](docs/google-verification.md) lists every Google permission and why.

## Licence

Tara is source-available under the [Elastic License 2.0](LICENSE): you may read, use, modify and self-host it, but you may not offer it to others as a hosted or managed service, or remove its licence-key checks. Folders that carry their own `LICENSE` (`tarafold`, `taralab`, `doorway`) keep it.
