# Sandboxes

`/v1/sandboxes` (`crates/sandboxes`) is for signed-in people and API keys; each reaches only its own, and anything
else is a 404. Starting one holds credit for its whole lifetime; stopping or expiry settles the seconds it ran
(`tara_wallet::hold_for`, so the wallet's clean-up does not give a long hold back early). API keys cannot spend free
credit. Commands, output and files are never logged or stored. A preview address is public while the sandbox runs;
the provider's control port is never handed out. Off without `E2B_API_KEY` in `services/core/.env.local`. The client
is `createTaraSandboxes` in `packages/sdk`. **Terminal:** `GET /v1/sandboxes/{id}/terminal` streams a login shell with a real PTY as server-sent events (`pid`, `data` base64, `exit`, `fail`); `POST .../terminal/input` and `.../terminal/size` carry typing and resizes by pid; `?pid=` joins the same shell again after a reload (envd `Connect`). Nothing typed or printed is kept. The web screen is the Terminal tab of the Code app (`code-terminal.tsx`, xterm). Tara's `start_sandbox` asks first, so clients that cannot ask are not
offered it. **Keeping a file:** `save_sandbox_file` (`services/core/src/chat_tools.rs`, offered only with sandboxes and Spaces storage) reads any file up to 20 MB from a running sandbox and keeps it in the person's own Space through `Spaces::save_file` (default: a private "Sandbox files" Space made on first use; nothing opens a door), so they download it from the Spaces app and the sandbox can stop. It needs no yes (a private Space of theirs); it counts against the Spaces quotas. **One step for a whole job:** `start_sandbox` also takes `command` (run as soon as the machine is up), `files` ([attachments.md](attachments.md)) and `stopAfter` (stopped when the command ends well; after a failure it stays up). Sizes are small, medium and large; E2B fixes CPU and memory per template, so medium and large need
`E2B_TEMPLATE_MEDIUM`/`_LARGE`/`_WEB` (built once with `scripts/e2b-templates.ts`) and are not offered without them. A
sandbox can be paused and resumed (status `paused`, `resumed`). Gaps: no screens of their own in web, CLI or desktop;
the E2B Hobby plan runs 10 sandboxes at once for the whole of Tara; what a paused sandbox costs E2B to keep is not
measured or charged.

**Long commands (`jobs.rs`):** Tara's `run_command` waits up to `seconds`; a command that takes longer goes on by itself in the
sandbox (`~/.tara/jobs/<call>`: command, output, exit code) and she gets a `job` for `check_command`, which waits for the rest or
stops it. The same call again joins the same job, so a step tried twice runs its command once. `/v1/sandboxes/{id}/exec` for
people is as before.

**Whose sandbox (`places.rs`):** a person's chats and helpers share their places (3, `SANDBOX_MAX_PER_ACCOUNT`).
`list_sandboxes` says `from` for each live one; `stop_sandbox` refuses one that other work, still going on, started; and
`start_sandbox` waits up to 4 minutes when every place is busy, instead of failing. An idle chat's sandbox is not stopped or
paused for her: the person may have its preview open, so she is told and decides. Found on 2026-12-28 with seven jobs at once,
when one chat stopped three others' machines.

**Tara in the sandbox (`enable_sandbox_ai`, `0052_sandbox_keys.sql`):** an addition to the tools above, none replaced. Tara may give a running sandbox its own Gateway key (`tara_auth::add_sandbox_key`): models only, `expires_at` is the sandbox's, `sandbox_id` set, and a **spend cap** (`spend_cap`/`spent` on `core.api_key`, 50 to 20,000 units) that the gateway holds before each call (`reserve_spend`, 402 past it) and settles or gives back after (`settle_spend`; `User.key_id` and the `cap` on `Meter` and `Bill`). It asks first, naming the cap. The core writes it to `/home/user/.tara/env` (`TARA_API_KEY`, `TARA_URL`, mode 600) and revokes it when the sandbox stops, pauses, is discarded or expires (`take_keys`). Code in the sandbox then calls models in parallel itself and Tara reads only its report. Anything running there can read the key; the cap is what a leak costs. Needs `SANDBOX_TARA_URL` or an https `WEB_ORIGIN` (else the tool is not offered). Templates (`scripts/e2b-templates.ts`, now also `tara-small`) carry `tara-ask`, a curl helper; drawing is done by the core's Design app, never in a sandbox (a template published before 2026-12-23 still has the old `pentool` until it is rebuilt). Gaps: **never built or run against real E2B**, the template script is untested, `tara-ask` needs `python3` in the image, no DB test for the cap, a call in flight when a sandbox stops may still finish, and no Tara SDK or CLI inside the image yet.
