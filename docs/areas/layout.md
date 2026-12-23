# Layout

`apps/web` (Next.js, screens only), `apps/hq` (staff screens, its own deployment, see `docs/hq.md`), `apps/cli` (CLI and TUI), `packages/ui` (`@tara/ui`: tokens, primitives, brand and the chat's drawing, shared by web and desktop), `apps/desktop` (Tauri, see Desktop; its Rust shell is its own
Cargo workspace), `services/api` (Better Auth and booking, TypeScript), `services/core` (the Rust server),
`packages/sdk` (the client every app uses), `tarafold/`, `taraference/` and `ringos/` and `taralab/` (engines copied in from their own repos,
`tarafold` at `4939fc6`, `taraference` at `b110b0c` and `ringos` at `fd86aad`; `taralab` has no recorded commit (Elastic-2.0, its own notes in `taralab/AGENTS.md`): each its own Cargo workspace with its own CI,
`tarafold.yml`, `taraference.yml`, `ringos.yml` and `taralab.yml` over the shared `rust-engine.yml`, run only when its folder changes, while
`ci.yml` skips such pushes; `crates/tarafold` still calls the first as a program,
`TARAFOLD_BIN`; the drawing engine is a crate of ours, `crates/pentool` (see `design.md`); taraference, the CUDA and wgpu inference engine `tarafer`, is not called by the core yet and its CI
runs only the GGUF reader's tests, since the engines need a GPU; `taraference/crates/web` builds it for browsers, header and tokenizer anywhere and Qwen2 text on WebGPU, see `taraference/web/wasm/README.md`; RingOS's kernel builds only for UEFI, so its CI lints and tests the rest), `config/routes.json` (providers, and the first routes and prices; the database holds them after that).
`ml/` is the **ML lab** (Python; see ML lab below). `tarac/` is **Tarac**, Tara's C-native training stack (see Tarac below; plain C11, its own `build.sh`, not in the Bun or Cargo workspaces).
`doorway/` is **Tara Doorway** (brought in from `localtoprod` with its history): reach your own computer from a browser, with a terminal, files and the screen, end-to-end encrypted. `doorway/agent` is a Rust program on the computer (its own Cargo workspace) and `doorway/web` a Bun relay and page. It still runs on its own relay; moving the relay into the core, an Orbit screen and Tara's use of it are not built yet. The labels `localtoprod/v1` and `localtoprod-update-v1`, the releases it updates from and its settings folder keep the old name so installed agents keep working.

The core is split into crates, one job each: `crates/db` (connection, `core` migrations, errors), `crates/auth`
(who is calling: sign-in tokens and API keys), `crates/wallet` (the only code that writes credit),
`crates/gateway` (model calls and their billing), `crates/chat` (chats and the jobs that make replies), `crates/artifacts` (the small apps people and Tara make), `crates/sandboxes` (Linux machines that run code, billed by the second), `crates/spaces` (places that hold files behind a door), `crates/attachments` (big files attached to a message), `crates/people` (profiles, finding members, blocks), `crates/messages` (conversations between members), `crates/calendar` (events, invitations, tasks), `crates/reviews` (what members wrote about places and things), `crates/gather` (calls, and meeting someone now), `crates/notes` (a person's own written pages), `crates/mcp` (MCP servers a member adds themselves), `crates/audit` (the site audit), `crates/leaderboard` (who does the most), `crates/video` (video editing with ffmpeg), `crates/foryou` (For You: the task-shaped bundle of tools, context and skills an agent or person sees, `docs/foryou.md`; contract only so far), `crates/cloud` (what is rented from a cloud provider and sold on: Servers), `crates/deployments` (Tara Deployment: one-click open-source apps on a person's Server), `crates/hq` (staff, roles, audit log), `services/core` (server, tools, account routes). A new area
gets its own crate when it exists, not before.

The direction is one public API in the Rust core, with TypeScript kept only for Better Auth. So a product feature
goes in its own crate in the core, never in `services/api` or a web route; booking, which is still in `services/api`,
is to move. Apps are screens.
Next.js here is version 16: read `node_modules/next/dist/docs/` before routing or data work.
