# Teams (`crates/teams`, `apps/web/components/teams`)

What the owner wants, now and later, is `docs/teams.md`. This file is what is built.

**Who sees it.** `TEAMS`: `on` everyone, `off` nobody, anything else (the default) active people in `core.staff`
(`Open::allows`). While closed to someone, `GET /v1/teams` answers `open: false` and every other route is a 404.

**A team is an account.** `core.team.id` is also a row in `core.account` (`account_kind = 'team'`) that nobody signs in as, so the
wallet, holds and the ledger work unchanged. `chat.account_id` is the team (it pays), `chat.member_id` the one member who may
read it, `turn.account_id` that member (who asked).

**Access.**
- `tara_teams::place(db, team, who)` is the only proof of membership; anything of a team takes a `Place`. Not in it, closed or not
  there: the same 404.
- Every query on `core.chat` by owner uses `core.opens_chat(account_id, member_id, who)`, never `account_id = $n`. A new one
  that forgets this opens members' sessions to nobody, or worse.
- A removed member loses access at once: requests, the open stream (checked each second) and a running reply.
- A new chat's title is its member's first words, so other members get `tara_teams::TITLE_FOR` (the Brain's title, else
  "Private session"). Never select `c.title` for someone else.

**Money.** `tara_wallet::hold_as(db, team, Some(member), …)` checks membership, the team's credit, the member's limit and the
team's limit under the wallet lock. The member comes from `x-tara-actor`, believed only beside the service key. A team never falls back
to a member's own credit or their own gateway. Adding credit moves the member's own paid credit once per key and is not given back.

**Tara.** In a team session only `ChatTools::team_specs` (shared notes, web search when allowed) and chat's own ask, context and
subagent tools exist, by allow-list and checked again on the call. Approval is always the asking kind. In Personal,
`team_list`, `team_notes`, `team_read_note` and `team_work` read teams; not for someone with their own model gateway.

**Shared notes** (`crates/notes/src/shared.rs`): a change names the version it was made from, else 409 with the current note.
Each version is kept. Any member edits; the owner and admins archive.

**Brain.** People, titles, summaries and touched notes; never message text. Drawn by `components/brain/force-map.tsx`, the same map as
the personal Brain. Summaries are written only with `BRAIN_WRITE=on` (after four replies), paid by the team.

**Fellows in a team** (`crates/fellows/src/team.rs`, `0083_team_fellows.sql`): off until the owner or an admin turns them on. Same
screens as Personal (`fellow-list.tsx`, `fellow-workspace.tsx`), through `fellowsClient(team)`.
- `core.fellow.member_id` is whose it is; NULL is the one shared Fellow, whose chats every member opens (`chat.member_id` NULL in
  a team's chat). So "is it a team's chat" is a join to `core.team`, never `member_id IS NOT NULL`.
- The shared one: the owner and admins make, change and give it tasks; every member reads it and may ask it something once. Messages
  carry who wrote them; a question it asks is answered by whoever asked it, and stopped by them, the owner or an admin.
- Its scheduled runs are made as the team itself (`turn.account_id` = team), counted apart, with a limit of their own
  (`core.team.fellow_limit`). Members' Fellows, and talking to the shared one, count to that member.
- A scheduled run writes notes and changes the words of old ones with nobody to say yes, because every version is kept
  (`Tools::alone_in`, `team_tools::alone`). Whatever people cannot undo stays out of that list.
- A picture sent to the shared one is the sender's own file. The attachment route also opens it to people in the team now
  (`services/api/src/uploads/shared.ts`, a read of the core's tables); any other chat's picture is the sender's alone.
- A member's own are private. The owner and admins see name, maker and state, and may pause them; everyone sees name and brief in the
  Brain. When the maker leaves they stop, and `adopt` gives their tasks to the shared one.
- Controls: `fellows`, `fellowsEach` (0 to 3), `fellowsEvery` (15, 60 or 1440 minutes; it also slows tasks made before). `PUT controls`
  takes all five controls.

**Orbit in a team is the same shell** (`RightPanel` with `team`): home, tabs or rail, resizing and Settings' looks. It offers only
`TEAM_APPS` (`lib/orbit/apps.ts`), drawn by `components/teams/team-app.tsx`; what is open is in `team-store`, so Personal's apps wait
untouched. An app joins `TEAM_APPS` only once its data belongs to the team, never to show the person's own.

**Rules.** `crates/teams/src/rules.rs` says who may do what. One owner always: change owners only through `swap_owner`, with the team
row locked. `controls.rs`: a new paid feature gets a control and starts off.

**The routes are session only**, not actions in `/v1/apps`: no API key and no Tara tool can change members or money.

**Gaps.** No CLI or desktop screens. No Projects, Calendar, Files, API keys, secrets, Code or outside modules in a team. Big
attachments and a computer's tools are refused there. Team data already read into a personal chat stays in it.
Fellows in a team: a scheduled run cannot ask, so it never archives a note; no limit for one member's Fellow (it
counts to its maker's); only the owner and admins manage the shared one (no separate right yet); a member who
asked for a one-time task cannot stop it, the owner and admins can; personal Fellows have no team tools of their own beyond Tara's.
