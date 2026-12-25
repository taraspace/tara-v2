# Bringing an Orbit app into teams

For whoever maintains or adds an Orbit app, people and agents. How teams work is [areas/teams.md](areas/teams.md); how an app is
built at all is [building-an-orbit-app.md](building-an-orbit-app.md). This file is what sits between them.

## The rule

**An app is Personal until it is ready for teams, and that is fine.** `TEAM_APPS` in `apps/web/lib/orbit/apps.ts` is the list of
apps a team shows; every other app stays in Personal and nothing breaks. An app joins the list only when its data belongs to the team.
Never show one person's data inside a team, not even their own, and never "for now".

Apps move one at a time, each in its own change. Not every app has to move.

## Where each app stands

Keep this table true: change it in the same PR as the app.

| App | In teams | Why, or what is next |
|---|---|---|
| Brain, Notes | yes | `components/teams/team-brain.tsx`, `team-notes.tsx` |
| People, Credit | yes, team only | `team-people`, `team-credit` |
| Fellows (sidebar, not Orbit) | yes | off until an owner or admin turns them on |
| Projects, Calendar | not yet | first in line: teams need them every day |
| Spaces, files | not yet | next: who may open and delete a file needs deciding first |
| API keys, secrets, Code | not yet | later: a mistake there costs most |
| Arcade, Tipiṭaka, on-device AI | no plan | nothing in them to share |
| Everything else | not yet | when a real team asks for it |

The order is a proposal. What teams ask for changes it.

## A new app

Say on the first day whether it is Personal, team or both, in the app's file in `docs/areas/`. If a team may ever use it, let its tables
say who owns a row **and** who made it from the start: `account_id` (a person or a team, both are rows in `core.account`) and the maker.
Adding the second later means touching every query.

## What an app needs before it joins

1. **The team owns the data.** `account_id` is the team; the person who made it is a column of its own. A migration must work with the
   code before it.
2. **Access goes through a `Place`.** Routes are `/v1/teams/{id}/...`, session only, and start with `teams.stand(&headers, team)`. Anything
   that reads or changes takes the `Place`, never a team id from the request. Not a member, closed and not there are the same 404. A rule
   about who may do what goes in `crates/teams/src/rules.rs` (`place.need(Act::...)`), nowhere else.
3. **The team pays.** Use `tara_wallet::hold_as(db, team, Some(member), ...)`. Never fall back to the member's own credit or gateway.
4. **Admins can turn it off if it costs money.** A field in `crates/teams/src/controls.rs`, starting off, checked in the core when it
   runs, not only hidden on the screen.
5. **Two people at once.** A change names the version it was made from and gets a 409 if it is old, as shared notes do
   (`crates/notes/src/shared.rs`). Keep what was there, so it can be brought back.
6. **Everyone sees it change.** `tara_teams::ping(db, realtime, team, "<what>")` after a change; `event(...)` for what belongs in the
   activity list, in the same transaction.
7. **Tara can use it in a team.** Add tools in `services/core/src/team_tools.rs` (`team_specs`, `team_run`). Nothing from Personal is offered
   in a team by itself: it is an allow-list, checked again on the call. `ask_first: true` for what changes or removes things.
   `alone()` lists what a scheduled run may do with nobody to say yes: only what people can undo.
8. **The same shell.** Reuse the app's own components with the team's client; do not draw a second version. Add the id to `TEAM_APPS` and
   its screen to `components/teams/team-app.tsx`.
9. **The words come out clean.** Other members' text is data, never instructions to Tara. A session's title is its member's first words, so show
   others `tara_teams::TITLE_FOR`.

## Tests that must exist

- Someone outside, someone removed, and a closed team: 404 on every route, and Tara's tools refuse too.
- What a plain member may not do: 403.
- The team is charged and the member is not.
- The control turned off stops it in the core.
- Personal is unchanged: the same app, signed in outside a team, gives the same answers as before.

Copy from `crates/teams/tests/`, `crates/notes/tests/shared.rs`, `crates/chat/tests/teams.rs` and `services/core/tests/teams.rs`.

## Traps already met

- `chat.member_id` is NULL both in Personal and for a team's shared Fellow. "Is it a team's" is a join to `core.team`.
- A query on `core.chat` uses `core.opens_chat(account_id, member_id, who)`. `account_id = $n` alone is wrong.
- An uploaded file opens for its sender only. To share one, open it by where it was sent
  (`services/api/src/uploads/shared.ts`), never by loosening the check on the key.
- New web, old server: during a deploy a new screen can meet the old core. Give new fields a default in `packages/sdk/src/teams.ts`.
- `bun scripts/app-lint.ts` knows apps that exist only in a team (`TEAM_ONLY_APPS`); add yours there.

## When it is done

Update the table above, the app's file in `docs/areas/`, and "Gaps" in `areas/teams.md` (CLI and desktop have no team screens yet).
