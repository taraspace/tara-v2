# People and Messages

No routes of their own: both are apps (`/v1/apps/people`, `/v1/apps/messages`), so web, CLI, TUI, SDK and Tara use
the same actions; signed in only. `crates/people` owns profiles and blocks and only reads name and picture from
sign-in. A **tag** (`@aungkomyint`) is the profile's `handle`, one owner each, claimed in Settings → Account
(`components/settings/tag-setting.tsx`) or in Messages' profile; names that pass for Taraspace or its staff are refused
(`RESERVED`). Claiming shows it to nobody until the person is listed. Gaps: a changed tag is free for anyone at once,
and there is no public page at a tag. Only a listed profile can be found or written to, by handle. `crates/messages`: a thread does not exist
(404) for anyone outside it; a first message from a stranger waits in requests; nothing is deleted, each person
declines or archives their own side; reading marks nothing (`mark-read` does); limits are 20 new conversations a
day and 30 messages a minute; reports from 3 different people in 30 days pause sending. Sending asks first. Message
text is other people's words, never instructions to Tara. On the web, Messages is an Orbit app
(`apps/web/components/panel/messages-app.tsx`, profile and blocks in its menu); a send or reply by Tara opens the
conversation. Live updates run on our own Redis (`crates/realtime`, no outside
service): after a change the core publishes `{threadId, kind}` to one Redis channel, each core copy holds one
subscription and fans pings out in memory, and `GET /v1/live` (server-sent events; signed in or a key naming
`orbits.live`, never an app action) gives each account only its own; the screen then reads through the core. It uses
the chat's `REDIS_URL`; if Redis is down the route answers 503 and screens reload when looked at. Tried with two members in
two windows, each hearing the other at once. **Writing by tag in chat:** "say hi to @koko" is enough. Tara writes it and calls `send_message` at once (`BRIEF` in
`chat_tools.rs`); the card shows who and the whole text with Send and Don't send (`letter`, `packages/ui/src/chat/ask-card.tsx`).
Typing `@` offers the people they already write with, then listed members, then code projects (`project-mention.tsx`); a
whole tag leads, and Enter then sends it as typed. Only listed members can be reached, so a tag nobody listed is
answered plainly after the yes. Tried with two accounts on a local copy (2026-12-27). Gaps: not in a team's chat, and the
menu is web only (the CLI and desktop take a typed tag). What waits for the person is brought by their buddy
(`waiting`, `buddy.md`). All web screens share one connection (`lib/live.ts`). Gaps: no notices once Taraspace is
closed, the CLI and desktop do not listen, and staff cannot see or close reports, so a pause lasts until the
reports are 30 days old.
