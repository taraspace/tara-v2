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
- **Environment (`.env`):** a project's variables (Overview, `code-env.tsx`) are set at `PUT /v1/code/{id}/env`, listed (names and times only) at `GET`, removed at `DELETE .../env/{NAME}` (`services/core/src/code_env_routes.rs`, signed-in session only, API keys refused, someone else's project a 404, a refusal test in `services/core/tests/apps.rs`). Each is a vault secret named `ENV_{first 8 hex of the project id}_{NAME}` (`Code::env_set`, tara_may_use off), so values are sealed, never shown again and never reach Tara (no tool or app action takes or returns one). `Code::open` writes them to `/home/user/project/.env` (mode 600; removed when none are left; added to `.git/info/exclude`), and a change while the machine runs rewrites it at once. `.env` and `.env.*` (except `.example`, `.sample`, `.template`) are refused as stored project files (`tara_files::check_path`) and left out of snapshots, so they are never committed. Gaps: a machine that is paused (not reopened) is not rewritten until it opens; no CLI or desktop screen; a value is one line (no multi-line keys); not tried against real E2B or in a window; no DB test of set, list and remove; lint, tests and build not run.
- **Local:** `tara local "task" [--folder path] [--mode ask|edits|yolo]` (`apps/cli/src/local.ts`). The send carries
  `device: {folder, os, shell}` (the folder's name only, `core.turn.device`), and Tara is offered the `local_` tools
  (`crates/chat/src/device.rs`): list, read, write, edit, search, run. Each call becomes an ask of kind `device` that
  only the CLI answers (`{ok, result}`, 200k characters); they do not count toward the 10 asks and are never offered
  to subagents. The CLI refuses any path outside the folder, links included. `ask` confirms every call, `edits` lets
  file reads and changes run and confirms commands, `yolo` confirms nothing. Ctrl+C stops the reply. The web shows a
  device ask as waiting for the terminal.
- Gaps: no MCP for Code (`ask_first` guards chat only); no save before a machine's time runs out, so unsaved work
  on an expired machine is lost; never run against real E2B; no preview link in the Code screen; Monaco loads from the jsDelivr CDN, not from our own build; a closed project's
  files cannot be read without opening it; desktop has no
  screen and no local tools; the CLI polls the chat every second rather than watching the stream; a device ask left
  open (the CLI quit) waits its 24 hours unless stopped.
