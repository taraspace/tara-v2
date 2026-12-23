# Gather

`/v1/apps/gather` (`crates/gather`): start a call, and "meet someone now"; signed in only. The core signs LiveKit
passes and makes rooms (4 people); sound and picture go between the browser and LiveKit, never through our servers.
A call's code is its key: any signed-in person with the link may join (`POST /v1/meet/{code}/join`). The queue is in
Postgres; a waiting person keeps their place by asking `GET /v1/gather/queue` every few seconds, both say yes within 30
seconds, and the blocked are never paired. The screen is `apps/web/components/panel/gather-app.tsx`, the call
`app/meet/[code]` (cameras capped at 540p, because the LiveKit quota is shared and metered). Gaps: no drop-ins, daily
matching, circles, after-call screen, desktop screen or CLI view of a call; matching has not been tried by two people in
browsers.
