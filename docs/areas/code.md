# Code

Coding in two places, both through chat.

- **Files first:** a project's files live in `core.file` and the Files tab reads and writes them with no machine (actions `list_files`, `read_file`, `write_file`, `delete_file`). `import_files` (asks first) loads a GitHub project's text files from its branch (the default branch if that one is missing) with the member's connector token (`Connectors::github_files`, at most 500 files, 1 MB each). Gap: the machine does not yet load these on Run or write them back on Save or Stop, so a running machine and the stored copy can differ; never run against real GitHub; no test for `import_files`.
- **@ in chat:** typing `@` at the end of the message box lists the member's code projects (`components/chat/project-mention.tsx`); picking one writes `@name` and, on send, adds a line with its `projectId` so Tara uses the code file tools on it. Web only, no core change; Tara's own text is a note in the message, not a saved link. Gap: not tried in a window, no CLI or desktop picker.
- **Remote:** `crates/code`, the Code app (`/v1/apps/code`, signed in only, someone else's project is a 404). A
  project is a sandbox at the size the person chose, with its files in `/home/user/project`, and one of three homes
  between sessions, chosen per project: `snapshot` (a tar.gz in the Spaces bucket at `code/{account}/{project}.tar.gz`,
  without `node_modules` and build output), `github` (cloned, committed as Tara and pushed only to the project's
  branch, `tara` by default; the GitHub connector's token goes on each git command and is never written to the
  machine), or `pause` (the machine is paused as it is). Opening spends credit and asks first; inside, Tara uses the
  sandbox tools. `core.code_project` (`0027_code.sql`). The web screen is the Orbit app `code`
  (`apps/web/components/panel/code-app.tsx`); "Work on it" puts the ask in the message box. Files opens a running project in Monaco
  (`code-editor.tsx`, `@monaco-editor/react`): a file tree from one `find`, files read and written through
  `/v1/sandboxes/{id}/files`, Ctrl+S writes to the machine (the project keeps it once saved).
- **Branches, commits and pull requests (GitHub projects, no machine):** `crates/code/src/git.rs` and `crates/connectors/src/github.rs` work on the stored `core.file` files straight against GitHub's API with the member's token. Actions `branches`, `changes` (files added, changed or removed against the branch, by git blob id), `commit` (ask first; blobs, tree, commit, ref moved without force; the branch is made from the default branch if missing), `switch_branch` (ask first; `create` branches from the current one, otherwise the branch's files replace the project's and uncommitted changes refuse unless `discard`), `open_pr` (ask first; into the default branch, gives the existing one if open), and `import_files` is Pull. Binary files are never committed or taken for deleted, and a repository over 500 text files shows no deletions. Web: `code-git.tsx` (branch menu in the project's top row, Changes with commit box, Pull, Open a pull request). **Orbit apps:** `code` is "Code projects" (the list) and `editor` is the Editor, one tab per open project (`stores/editor-store.ts`, not saved across reloads; Orbit itself allows one tab per app). Gaps: a running machine's own clone is not switched with the branch, no CLI or desktop screen, no tests for these actions or their refusals, never run against real GitHub, lint, tests and the web build were not run.
- **Preview:** `preview_sandbox` opens the page inside Orbit (Code app, `code-preview.tsx`), over whatever app is open, and loads it again when that reply ends. A link in the chat to a page on a machine opens there too, only when the core says the machine is the person's own and running (`lib/orbit/preview-link.ts`); any other link asks before leaving. One slim bar over the page: reload, open in a tab, and a menu for the code, the terminal, the port and starting the server. When the machine's time is up the screen says so and offers to start it again. Gaps: a stopped machine's link goes outside to a dead page; not in a team; web only.
- **Environment (`.env`):** a project's variables (Overview, `code-env.tsx`) are set at `PUT /v1/code/{id}/env`, listed (names and times only) at `GET`, removed at `DELETE .../env/{NAME}` (`services/core/src/code_env_routes.rs`, signed-in session only, API keys refused, someone else's project a 404, a refusal test in `services/core/tests/apps.rs`). Each is a vault secret named `ENV_{first 8 hex of the project id}_{NAME}` (`Code::env_set`, tara_may_use off), so values are sealed, never shown again and never reach Tara (no tool or app action takes or returns one). `Code::open` writes them to `/home/user/project/.env` (mode 600; removed when none are left; added to `.git/info/exclude`), and a change while the machine runs rewrites it at once. `.env` and `.env.*` (except `.example`, `.sample`, `.template`) are refused as stored project files (`tara_files::check_path`) and left out of snapshots, so they are never committed. Gaps: a machine that is paused (not reopened) is not rewritten until it opens; no CLI or desktop screen; a value is one line (no multi-line keys); not tried against real E2B or in a window; no DB test of set, list and remove; lint, tests and build not run.
- **Local:** `tara local "task" [--folder path] [--mode ask|edits|yolo]` (`apps/cli/src/local.ts`). The send carries
  `device: {folder, os, shell}` (the folder's name only, `core.turn.device`), and Tara is offered the `local_` tools
  (`crates/chat/src/device.rs`): list, read, write, edit, search, run. Each call becomes an ask of kind `device` that
  only the CLI answers (`{ok, result}`, 200k characters); they do not count toward the 10 asks and are never offered
  to subagents. The CLI refuses any path outside the folder, links included. `ask` confirms every call, `edits` lets
  file reads and changes run and confirms commands, `yolo` confirms nothing. Ctrl+C stops the reply. The web shows a
  device ask as waiting for the terminal.
- **One set of files (`machine.rs`, `0097_code_machine.sql`):** a project's files (`core.file`) and its machine are kept
  the same, so no file is written twice. Opening copies onto the machine what changed since `files_at` and deletes
  `removed` (a GitHub project only once `files_at` is set, so an old copy never undoes the repository). While it runs, the
  `*_code_file` tools write to both and take the machine's newer copy of that file first. Saving (and commit, import, a branch switch) reads the machine's text
  files back, up to 1 MB each and 500 in all; if that fails the save itself still stands and a warning is logged.
- **A website in one step (`start_website`):** the Next.js starter in `crates/code/starter/nextjs` (pinned versions with its
  `bun.lock`), put in a new project on a machine that is opened, served and shown in one call. `open_code_project` serves too: `serve` installs with
  Bun when `package.json` changed, starts `dev` on port 3000 and waits for it; a page that does not come up is said in
  `page.log`, and the project stays open. With `E2B_TEMPLATE_WEB` set, the `web` size starts with the packages installed
  and the dev server running; without it, `small` installs them. Build that template again after changing the starter.
- **A page is checked when it is saved:** `save_code_project` asks the running page (`check`, never an install or a start) and answers `page.ready`, with the log when
  it is broken; a working page is then shown. Tara saves by itself after her last change and may not call a page done before that is true: on
  2027-01-01 a site in production was called fixed while its build was failing (an icon `lucide-react` does not have).
- `/v1/code`, `/v1/deployments`, `/v1/designs` and `/v1/background-jobs` need their own lines in `apps/web/next.config.ts`; without one an address goes
  to the sign-in service and is a 401. Gap: `/v1/ads` and `/v1/tools` have none, so they do not work on the website.
- While a file is being written, the reply's stream says `{"type":"writing","name","path"}` once per file, and web and desktop show "Writing app/page.tsx…".
- **Taking a project out (`publish.rs`), all `ask_first`:** `save_to_github` makes a repository on the person's GitHub (private
  unless they asked for public), pushes everything but secrets and packages, and the project lives there from then on.
  `deploy_to_vercel` sends the files (pictures too, 4 MB in all) and the project's Environment values through Vercel's MCP
  server with the person's sign-in, waits for the build and gives the project's public domain: a deployment's own address
  asks strangers to sign in. `vercel_project` and `site_url` on `core.code_project` keep where it went. Both were tried for
  real on 2027-01-01; a site with Environment values was not.
- **On the person's own server (`deploy_to_server`, `0100_code_server.sql`):** `to_server` packs the files and
  `Deployments::put_site` (`crates/deployments/src/site.rs`) builds them there with Docker: the project's Dockerfile, or one
  made for a `package.json` or an `index.html`. The new container takes the old one's place only once it answers on its
  port. It shares the apps' Caddy, so it has a certificate and a free `sslip.io` address; a domain of theirs may be added. The
  Environment values are a build secret and the container's environment, in no image layer. A server under 3.5 GB gets 2 GB of swap.
  Needs `taraAccess`. Tried for real on 2027-01-01: a Next.js site on the 1 GB plan, 124 seconds the first time. Not tried:
  a project's own Dockerfile or database, a domain of theirs, Environment values. The free address changes with the server's.
- A new machine's `FOLDER` is cleared before a clone or a saved copy is put there: the website machine comes with the starter in it.
- Gaps: no screen button for GitHub, Vercel or a server, only Tara; the CLI does not show `writing`; no MCP for Code (`ask_first` guards chat only); no save before a machine's time runs out, so unsaved work
  on an expired machine is lost; never run against real E2B; Monaco loads from the jsDelivr CDN, not from our own build; a closed project's
  files cannot be read without opening it; desktop has no
  screen and no local tools; the CLI polls the chat every second rather than watching the stream; a device ask left
  open (the CLI quit) waits its 24 hours unless stopped.
