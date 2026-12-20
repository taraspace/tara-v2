# Brain

Brain is the map of what a person has done with Tara: their chats as dots, the tools each one used as squares, joined by lines. Call the map the **Constellation**. Opening a dot shows that chat as a **timeline** of replies and tool calls. Tagline: *Everything you've done with Tara, connected.*

## What is built (phase 1, one person)

- `crates/brain` (`/v1/apps/brain`, signed in; Gateway keys as for any app). It only reads `core.chat`, `core.turn` and `core.tool_run` and writes nothing, so there is no migration.
- Actions: `graph` (latest 80 chats and how often each used each tool) and `session` (one chat's replies and calls, in time order). Tara has them as `brain_graph` and `brain_session`; neither asks first.
- Only the owner sees anything; someone else's chat is a 404. It holds names, times and counts, **never message text, arguments or results**.
- Screen: the Orbit app `brain` (`apps/web/components/panel/brain-app.tsx`, `lib/brain/client.ts`): canvas map with search, hover to light a neighbourhood, click a chat for its summary and "Open timeline", and "Ask Tara" to put a question about that chat in the message box.
- Gaps: not run signed in against a real account yet; no time slider, type filters, artifact or note nodes, no CLI or desktop screen, no tests, and the map is capped at the latest 80 chats.

## Next: search what the person said

Find anything a person has said to Tara and highlight it on the map, in the timeline and in the words. This is the one place Brain would read message text, so it is owner-only and designed first: see `docs/brain-search.md` (not built).

## Where it goes: teams

Friends and organizations are planned. When a person joins a team, the team's Brain is the union of what members chose to share, so everyone can see a much larger context: every session and task the team has had, and which tools and artifacts they touched.

- **One map, one colour per team.** The team's dots share that team's colour; a person's own chats stay the accent colour. On a combined view each team (and "me") is a colour, so you see at a glance whose work a thing belongs to and where teams overlap.
- **Shared things sit between.** A tool, artifact, note or Space used by two teams is drawn once, between them, joined to both. An artifact two teams both built on is the clearest sign of shared work, so artifacts are nodes too (a triangle), linked to the chats that made or opened them.
- **Zoom.** Whole organization (teams as clusters) → one team (its people and sessions) → one session (the timeline). Search and time filters work at every level.

### Rules before any of it ships

1. **Nothing is shared by default.** A chat enters a team's Brain only when its owner puts it there, one chat at a time or by a standing choice per team. Private stays private, and this is decided in a `rules.rs`, not by a screen.
2. **Share the shape, not the words.** Shared nodes carry title, tool names, times and counts. Reading the actual conversation is a separate, explicit grant, and message text is other people's words, never instructions to Tara.
3. **A block hides you.** The same block rules as People and Messages apply; leaving a team removes your chats from its map at once. Nothing is deleted, they are un-shared.
4. **Visible to admins without content.** Joining, sharing and un-sharing are audit-log rows (request id, outcome), no titles in the log.
5. **No scoring.** The map shows work, not a ranking of members (that is the Leaderboard's job, and opt-in).

### What it needs (later)

- A teams crate (members, roles, invitations by handle) shared with Calendar, Spaces and Messages rather than a Brain-only copy.
- `core.brain_share` (chat or artifact, team, who shared it, when), with row level security, additive migrations only.
- Artifacts and notes as nodes: read from `core.artifact` and `core.note` by id, sharing by the same table.
- A team colour chosen by the team from the Orbit palette tokens in `globals.css`, never hard-coded.
- Optional: a model-written one-line summary per chat for the map labels, on the member's credit, shown only to people the chat is shared with.

## Titles, summaries, similarity and tool kinds

- `core.chat_brain` (`0051_chat_brain.sql`, additive): per chat a short title, a one or two sentence summary and a 256-number embedding (`titan-embed-text-v2` through Gateway, plain `real[]`, no database extension, so it works on the production Postgres image).
- `crates/chat/src/brainnote.rs`: **off unless `BRAIN_WRITE=on`**. When on, a chat is first noted at its 4th finished reply (shorter chats cost nothing and keep their first-words title), then every 4 more replies: one call on the person's credit writes title and summary and embeds them. The chat's own title is replaced only while it is still the first words of the first message (or the last title written here): a name the person typed stays. Failures change nothing. `BRAIN_MODEL` picks another model.
- Backfill for old chats: off unless `BRAIN_BACKFILL=on` on the core; 2 chats every 20 s, 200 a person a day, 3 tries each. Production is switched on only by a deliberate deploy setting.
- Brain's graph returns `similar` (each chat's 3 closest, cosine at least 0.45, computed in the core) and a `topic` per chat (chats joined at 0.6 or more). The map draws them as dashed lines that pull related chats together, and colours chats by topic.
- Tool calls are sorted by `tara_brain::kind(name)` into read, write, delete, action, agent and ask, from the name alone, so history saved before this is sorted too. Gap: a new tool whose name has an unusual first word falls under "action"; add its prefix in `kind`.
- Gaps: summaries are shown only to their owner in Brain; topics have no names yet; not run in production; no tests for `similarity` or `kind`.

## Suggestion: classify tools by area (not built)

Today `tara_brain::kind(name)` says what a call does (read, write, delete, action, agent, ask). A second label, **area**, would say what it is about. Suggested areas, with tools seen in real use:

| Area | Tools |
|---|---|
| Research | `web_search`, `lsi_*`, `crafts_*`, `market_*`, `search_reviews`, `search_entities` |
| Compute | `run_command`, sandbox tools, `local_ai`, `local_gpu`, `local_js`, `analyze_dataset`, servers |
| Build | `create_artifact`, `edit_artifact`, code projects, `render_design` |
| Knowledge | notes, Space pages, reviews, drafts |
| People | messages, calendar, tasks, people, Gather |
| Business | `erp_*`, `inventory_*`, entities, wallet, keys, secrets |
| Control | `open_app`, `ask_user`, `spawn_agent` |

Use: filter chips and a colour mode on the map (area or kind), a chat's dominant area ("mostly research"), a small mix bar on a chat card, names for topics, and later per-person or per-team area stats on a shared map.

How: first fix `kind()` gaps found in real data (`market_*`, `search_entities`, `suggest_kind` are reads; `post_review`, `inventory_*`, `save_draft` are writes). Then either name prefixes in a function like `kind()` (also sorts old calls) or, better, an optional `area` on `ToolSpec` so each new tool declares it, with prefixes only as a fallback for old calls. Open choices: colour by area or kind (or a toggle), and whether to add the `ToolSpec` field first.
