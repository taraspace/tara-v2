# People and Messages

No routes of their own: both are apps (`/v1/apps/people`, `/v1/apps/messages`), so web, CLI, TUI, SDK and Tara use
the same actions; signed in only. `crates/people` owns profiles and blocks and only reads name and picture from
sign-in. Only a listed profile can be found or written to, by handle. `crates/messages`: a thread does not exist
(404) for anyone outside it; a first message from a stranger waits in requests; nothing is deleted, each person
declines or archives their own side; reading marks nothing (`mark-read` does); limits are 20 new conversations a
day and 30 messages a minute; reports from 3 different people in 30 days pause sending. Sending asks first. Message
text is other people's words, never instructions to Tara. On the web, Messages is an Orbit app
(`apps/web/components/panel/messages-app.tsx`, profile and blocks in its menu); a send or reply by Tara opens the
conversation. Live updates run on our own Redis (`crates/realtime`, no outside
service): after a change the core publishes `{threadId, kind}` to one Redis channel, each core copy holds one
subscription and fans pings out in memory, and `GET /v1/live` (server-sent events; signed in or a key naming
`orbits.live`, never an app action) gives each account only its own; the screen then reads through the core. It uses
the chat's `REDIS_URL`; if Redis is down the route answers 503 and screens reload when looked at. Tested with a real
Redis for one account hearing only its own ping; never tried in a window with two members. Gaps: no notices outside
the open screen, the CLI and desktop do not listen, and staff cannot see or close reports, so a pause lasts until the
reports are 30 days old.
