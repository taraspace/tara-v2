# Chat

Replies are made by the core, never by an app. Sending saves the message and a `core.turn` job and answers at once;
any core copy takes the job. Apps only watch (`/v1/turns/{id}/events`) and only `stop` ends a reply. The client is
`createTaraChat` in `packages/sdk`.

- **Screens get everything; how to show it is theirs to choose.** A reply keeps its reasoning (`tara_reasoning`) and
  how the model call went (`tara_meta`: finish reason, usage, request id, time, reasoning time); a chat shows these
  with the model, time and each tool call's arguments, result and timing. Long arguments and results are only their
  start (`cut`), the whole at `GET /v1/turns/{id}/calls/{call}` (owner, signed in). Live events carry `reasoning`
  as it arrives. Every `tara_` field is removed before a model sees the history.
  Whatever else a provider sends (reply id, timings, metrics, new kinds of piece) is kept as it came, up to 32 KiB,
  and shown as `extra`, so a new provider field needs no change to be stored.
- How long each part of a reply took is kept in `core.turn_profile` (`crates/chat/src/profile.rs`): the worker's
  marks (`core`), what each stream connection delivered and how late (`stream`), and what an app measured (`web`,
  `cli`, `desktop`, posted to `POST /v1/turns/{id}/profile`, owner only). Times and counts, never content. Read them
  with `tara-core profile [turn or chat id] [--last N]`. One tailer per core copy reads Redis for every watched turn
  and fans pieces out in memory; it starts each turn where its first watcher's read of the log ended
  (`follow_from`), so no piece is skipped. Sending opens the connection to the model's provider ahead of the call
  (`Gateway::warm`). Gap: the web does not post its profile yet, and the CLI reads a reply when done, not as it streams.
- A message may name `effort` (`reasoning_effort`). Bedrock gets it only for models AWS documents a control for
  (Nova 2: `low` or `medium`; Kimi K3.1: `none` to `high`), in `crates/gateway/src/bedrock.rs` (`efforts`); GLM
  has none. Nemotron on NVIDIA takes `none`, `medium` (not Lightning) and `high`, sent as
  `chat_template_kwargs` (`crates/gateway/src/nvidia.rs`). Those levels are `efforts` on each chat model in `/v1/models`; chat refuses any other (400),
  and the web shows the switch, the Settings model cards and their API example only with them. A new level is
  offered only after a measured call shows it changes the reply.
- With no `effort`, the model decides, except Muse Spark, which is asked for `minimal` on Tara Gateway (`usual_effort`,
  `crates/gateway/src/meta.rs`): left alone it thought for 16 to 22 s before the first word of a plain question, 2 to 3 s
  on `minimal` (2026-12-30). A longer voice makes it think longer, so time Spark after changing `voice.rs`.
- Chats run in parallel; one reply at a time, in order, inside a chat. `CHAT_PER_ACCOUNT` (16) replies and subagents
  run at once per account and `CHAT_PER_COPY` (256) per core copy; the rest wait. A message sent while a reply runs
  waits its turn (10 waiting per chat, 100 per account) unless it was sent with `steer: true`.
- **Steering** (`steer`, sent by the web and desktop while a reply runs): the running reply pauses and the message starts at once
  as the next reply, with everything done so far in view and a note to carry on (`CARRY_ON` in `worker.rs`). It pauses between
  steps, so a tool is never cut off or run twice; while thinking, at the next heartbeat (3 s); while writing its answer, after 8 s
  more (`FINISH_SAYING`), as most answers end by then. Only the writer's own reply gives way, never a helper, a run the clock started
  or a teammate's. The clock button on the web sends "after this reply" instead. Gaps: a reply waiting for its helpers reads the
  message when they end; the CLI still holds messages until the reply ends.
- **Stop** (`POST /v1/turns/{id}/stop`) ends a reply and its subagents in any phase: thinking, writing words or a call's
  arguments, running a tool, waiting for the model. The route writes `stop_requested`, then publishes the turn on Redis
  (`tara:stop`, `live.rs`), so the worker on whichever copy looks at once and drops what it was doing; a lost message is
  caught by the next heartbeat (3 s). A reply nothing is working on (queued, waiting to retry, for the person or for helpers)
  ends in the route, which publishes its `end` event. What was written is kept, except a half-written call; a tool cut off is
  not run again and the model is told it may or may not have happened. Unlike steering, Stop does not wait for anything. In
  the web the press shows before the server answers: words freeze, the button and status say "Stopping…", and a message sent
  meanwhile waits for the end and does not steer. A failed request says so and can be pressed again (`stopping` and
  `stopFailed` in `workspace-store.ts`). Gaps: Tara Gateway reads a cut stream to the end and charges for all of it, so the
  provider may go on writing after Stop; a tool's own service may go on too; background jobs have their own Stop, which
  shows no "Stopping…" in the sidebar; the desktop, CLI and Orbit's code side chat do not show it early.
- A session has no end: auto context (`crates/chat/src/context.rs`) keeps what each step sends inside a budget (the
  model's window, at most 400k tokens). Earlier turns that do not fit are summarised into `core.chat.digest`; inside
  a reply, old tool results are cut to their start (8 messages at a time, `CUT_EVERY`, so providers can reuse the start of
  the prompt between cuts), then old steps are summarised into `core.turn.digest` by the
  same model on the person's credit. Everything stays saved; only what the model rereads shrinks. A reply has
  no step limit (`progress.rs`): the same call with the same answer 4 times, or one error 5 times, gets it a note to try
  another way; after a second one (forgotten after 20 good steps) the third takes its tools away and it must say what is
  done and what is not. Every 50 steps it is asked to compare its work with what was asked. Notes are saved in the turn
  and never shown as the person's words. Gap: a loop whose calls and answers differ each time is only caught by that
  look, so credit is then the limit. Model windows are in `context::window`; a model not listed is taken as 128k. A picture counts as 1,600 tokens
  whatever its file size (`PICTURE_TOKENS`, an estimate).
- **Progressive tools load per chat session:** `load_tools` adds tools to the session and `unload_tools` removes
  them; loaded tools stay offered on later replies in the same chat until unloaded. A new chat starts with only the
  pinned tools. The session set is replayed from saved `load_tools`/`unload_tools` calls in the chat's main turns
  (`Claimed::tool_messages` in `store.rs`; a subagent sees only its own turn). `search_tools` marks loaded cards,
  the session cap is 48 (code and sandbox together need 33), and unloading frees a slot. Earlier replies' meta-tool calls are hidden from model history
  (`forget_tool_loading`). Pinned tools are always offered (`ChatTools::pinned`), so each is paid for on every step.
- **Tools come by kit, in one step:** a kit (`services/core/src/kits.rs`) is every tool one kind of work needs. `load_tools` takes
  `kits`, `names`, or `need` (plain words, which it searches itself); a full session drops the tools used longest ago to make room.
  Words in a message that name a kit's work (`Kit::ready`, English, Burmese, Thai) put it in place before the first step, two
  at most, and the brief says so. `search_tools` answers "nothing does this" honestly, and stops after two in a row. Every tool
  must be in exactly one kit: `services/core/tests/tool_use.rs` checks that and measures finding over the real catalog
  (`--nocapture` for the table). Calls of one step run side by side, approved ones too. Measured live on 2026-12-28, one run
  each: a sandbox question went from 6 steps to 2 (30 s to 15 s), a translation from 6 to 2 (26 s to 13 s).
- **Every step pays for the start again, so it is kept small** (2026-12-28): a kit's guide (`services/core/src/guides.rs`,
  `Kit::guide`) is told only while the kit is in the chat's list (`brief_now`); the brief (`BRIEF`) keeps what every chat needs.
  Small apps (artifacts), attachments and secrets are kits, no longer pinned: `create_artifact` alone was about 2,400 tokens a
  step. `tool_use.rs` fails when the pinned tools or the brief grow past 6,000 bytes each. Measured live with `nexus-auto`: the
  first step of "hi" went from 12,300 tokens to 4,600, and jobs of the same number of steps cost 18 to 36% less.
- **A subagent can be opened:** `GET /v1/turns/{id}/agent` (the chat's owner only) gives its thinking, tools and answer as saved,
  and the web shows them live over the open app in Orbit (`agent-view.tsx`, `lib/chat/agent.ts`). Gap: not in the desktop app
  (it has no Orbit) or the CLI.
- **Drawing tools come only when a chat needs them** (`Tools::on_demand`, `DRAWING` in `services/core/src/chat_tools.rs`):
  they and their long guide are pinned once the person sent a picture, used one of `DRAWING_WORDS` (English, Burmese, Thai)
  or Tara loaded one of them, and then stay for the whole chat. Until then a one-line hint says how to load them. A word
  missed costs one step. Team chats have their own list and are not touched. Gap: words in other languages are not listed.
- Load: `crates/chat/tests/load.rs` (ignored; `scripts/load.ps1`) runs one core copy with a stand-in model and Tara Gateway
  over HTTP; results in `docs/benchmarks/`. Point `TEST_DATABASE_URL` at a throwaway Neon branch, never Postgres on
  Windows (100 ms or more a statement). The ceiling is database round trips and locks, not CPU or RAM. Gap: not yet
  run from a server in the database's region.
- A reply may start up to 50 subagents (`spawn_agent`), one level deep. Each is its own job and spends the person's credit.
- A copy that dies loses only its unfinished step. A tool call is recorded before it runs and is not repeated unless
  its manifest says `repeatable: true`. A tool is offered to chat only when its manifest says `chat: true`.
- **Background jobs** (`crates/chat/src/background.rs`, `core.background_job`): a call that takes long may go on after the
  reply moved on. The person presses "Run in background" on a call running for 5 seconds
  (`POST /v1/turns/{id}/calls/{call}/background`), or Tara gives a slow tool (`Tools::slow`) `background: true`. The reply
  gets "it runs in the background" and carries on, the chat is free, and when the job ends its result starts a new reply
  in the same chat by itself (a hidden note with `tara_job`; `after` on the messages it leads to). That reply costs credit
  like any other. It starts only when nothing else in the chat is open, so it never closes a question that waits.
  - A reply that is going on in the chat is given what ended before its next step (`read_now`, since 2026-12-31), with no
    second reply; what the person wrote goes first. A slow call (`Tools::slow`) older than 5 seconds (`GIVE_ROOM`) moves to
    the background by itself when the person has written or a result waits, because Tara reads only between steps.
  - Only in a person's own chats: not for subagents, scheduled runs, a Fellow's channel or teams. At most 5 at once
    (`MOST`), 6 hours each (`LONGEST`), and Tara starts at most 10 in a row with no word from the person (`CHAIN`; a reply
    to the person's own words counts from 0).
  - The core copy that runs it keeps a lease, as for a turn. If that copy dies, a job that would only join its own work
    (`repeatable`, or `Tools::again`: `run_command`, Colab's `execute_code` with an `executionId`) is joined by another;
    any other is told to Tara as `interrupted` and never run twice. A command still running in its sandbox is followed
    there (`Tools::rest`), and Stop ends it there (`Tools::stopping`).
  - `GET /v1/background-jobs`, `POST .../{id}/stop` and `/seen`: the owner only. A chat read has its own `jobs`. Stopping a
    reply does not stop its jobs; deleting the chat does. A stopped job starts no reply. The buddy brings a reply nobody
    has read (`buddy.md`). Logs have the job, tool, outcome and time, never what went in or out.
  - Gaps: the CLI and desktop show what a call does but have no button, list or Stop; there is no list across chats; Stop on
    a service's call (Colab too) ends our waiting, and the service may go on; a sandbox still ends at its own time limit.
- **What a running call shows:** `callWords` in `@tara/sdk` says "Google Colab · create runtime" and the command or
  search it was given, not only `connector_act`; the web and desktop show it live with the time so far, and open to
  everything it was given.
- Asking the person: an app that sends `ask: true` gets two things. Tara may put a question (`ask_user`), and tools
  whose manifest says `ask_first: true` are offered, each call running only after the person says yes to its exact
  arguments. The reply is `waiting` and holds no worker. It is answered at `/v1/turns/{id}/calls/{call}`; no answer
  in 24 hours, a new message or `stop` closes it with nothing done. Subagents and apps that do not send `ask` are
  never offered either, and a call made anyway does not run. At most 10 asks per reply. `ask_first` guards chat only,
  not the same tool called through the API or MCP.
- **Tara can look at her own context** (`crates/chat/src/selfview.rs`, built into the worker beside `ask_user`, not offered to subagents): `context_status` (tokens now against the budget, split into instructions, earlier turns, this reply and tool definitions; which turns are only summarised), `context_digest` (the chat's and the reply's summaries) and `context_recall` (a saved turn in full by its number from 1, or a text search of the chat). Read only, free, no yes needed, this chat only. Sizes are estimates. Gaps: never run against a real model or a database (only the pure helpers are tested), she cannot yet change what is kept or pin a fact, and the chat digest's own text still counts turns by `seq` (shared by every chat), not their number in the chat.
- The message box is one slim row, so the chat has the room; words that need a second line move above the buttons at full
  width until the box is empty (`slim`, `chat-conversation.tsx`). On a phone the model is an icon in the slim row. What
  replies cost and the usage policy are in Settings, Usage; only a guest sees the policy link under the box.
- Copying the chat, or saving it as a Markdown file, is inside Context (the % in the header), not a header button of its own.
- The composer's `+` adds pictures, files and opens Connectors. The core takes text and pictures only, so a text
  file (code, Markdown, CSV, JSON) is read in the browser and goes into the message fenced and named
  (`lib/chat/files.ts`, 80 KB in all). Gap: PDFs and Office files need the core to read them.
- Redis holds the pieces of replies being made, so the core needs `REDIS_URL`; Postgres holds everything that lasts.
- The CLI has a chat screen: `tara` or `tara chat [id]` (`apps/cli/src/chat/`, plain ANSI on Bun, no UI library). It
  watches `/v1/turns/{id}/events`, keeps your chats (Ctrl+O), draws Markdown (`marked`, `markdown.ts`), and answers
  approvals and questions; `/usage` and `tara usage` read `GET /v1/usage` (own use and credit, session or Taraspace key).
  Gap: it has no Orbit apps screen and no `local_` device calls inside it (use `tara local`); mobile has no
  chat screen (desktop has one, see Desktop). Tools on the person's computer exist for `tara local` only (see Code);
  two CLIs on the same reply would both answer, and the first answer counts.
- **Drawing the web chat cheaply** (measured in `docs/react-profile.md`): the words (`components/chat/thread.tsx`) are apart
  from the message box, and a message is drawn again only when it, its turn or the style changed. That relies on the
  store keeping unchanged messages, turns and sessions the same objects (`keepSame`, `lib/keep-same.ts`): put anything
  read from the server through it. Sidebar rows are memoised; pass them functions that stay the same.
- **The chat list is read a page at a time** (`store::page`, `lib/workspace/session-pages.ts`). `GET /v1/chats?limit=30`
  (at most 100) gives `chats` (unpinned, newest first by `updated_at` then id), `next` (a keyset cursor for `&cursor=`,
  never an offset) and, on the first page only, `also`: pinned ones (at most 200), every one with a reply or background
  job under way, and `open=<id>`. Without `limit` or `cursor` it is the whole list as before (at most 200), which the CLI
  and desktop still read; a search (`q`) always answers that way and looks at every chat. A cursor only says where to go
  on: the same owner and team rule picks the rows. The web reads the next page as its end comes near (or "Load more"),
  and every refresh (3 s while something runs, on focus) reads the first page only and merges it (`mergeFirstPage`).
  `chat_account_idx` gives the order. Long lists are not virtualised: rows are `content-visibility: auto`, so the DOM
  grows only as far as the person scrolls, and keyboard and held layout see every loaded row. Gaps: a chat older than the
  first page that is renamed, deleted or unpinned on another device shows as it was (unpinned: is missing) until a
  reload; the CLI and desktop do not page (newest 200).
- **One sign-in token for every call** (`authorization` in `apps/web/lib/core.ts`): kept until a minute before it ends,
  asked for once at a time and never through the browser's cache, dropped on sign-out and on coming back to the tab.
- **Keyboard and screen readers**: the first Tab stop is "Skip to message" (`workspace-shell.tsx`). The chat list is one Tab
  stop (`lib/roving.ts`): arrows, Home and End move through it, and Tab goes on to that chat's options. A closed sidebar is
  `inert`. The focus outline is `ring-ring` / `outline-ring` at full strength: `tokens.css` keeps its lightness within
  what can be seen on light and dark pages for any accent, so never fade it (`/50`). Text is never fainter than
  `text-muted-foreground`. Gaps: not tried with a real screen reader or on phones; the Fellows list is still two stops a row.

**`opens` on a saved message** (`opened` in `crates/chat/src/store.rs`): what the reply's successful calls would open in an app, worked out when the chat is read by the same `Tools::show` that opens it live. Closing is left out and each thing is listed once. Nothing is stored, so old chats have it too.

**How Tara talks** is `services/core/src/voice.rs`, first in the instructions of every personal and team chat, whichever model answers: warm, playful, builds on ideas before naming a problem, keeps opinions to herself unless asked, even-handed in politics, honest about being an AI, and safety first when someone may be hurt. Change it only by trying old and new on several models with ordinary, creative, political and crisis messages. No temperature is sent: 0.3 to 1.2 made no clear difference on four models (2026-12-29), so each keeps its own default. Gap: subagents and calls have their own instructions without it.
