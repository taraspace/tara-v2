# ARGUS

`/v1/apps/argus` (`crates/argus`); signed in, or a Gateway key naming `orbits.apps.argus` (`PAID_APPS`). A member makes
a project for a place they watch and adds pictures to it; the core reads each one with a model through Tara Gateway on
their credit (`muse-spark-1.3` unless `ARGUS_MODEL` names another chat model that takes pictures), keeps what it saw as
observations, and raises an alert for the surest defect at or above the project's `alertAt` (0 to 100, default 60),
which the member approves or dismisses. **It has its own database**: `ARGUS_DATABASE_URL` (in production the `argus` database of `appdb`; schema `argus`, its own
migrations in `crates/argus/migrations`, run by `tara-core migrate` when the URL is set, or alone by
`tara-core migrate-argus`); it never touches `core.*`. Off without it (the app is listed, calls answer 503). Pictures
(JPEG, PNG, WebP, GIF, checked by their bytes, 8 MB, 200 a day, 50 open projects) go in through
`POST /v1/argus/projects/{id}/pictures?name=` and out through `GET /v1/argus/pictures/{id}` (raw bodies, so not app
actions); they are kept in the Spaces bucket at `argus/{account}/{upload}`. A worker in each core copy reads 4 at a time,
claimed with `SKIP LOCKED`; a picture left reading 10 minutes is queued again, 3 tries at most. Changing a project and
reviewing an alert ask first. Someone else's project, picture or alert is a 404. The screen is the Orbit app `argus`
(`apps/web/components/panel/argus-app.tsx`, client `lib/argus/client.ts`). Pictures and what was seen are never logged.
The old Next.js ARGUS (`apps/argus`) is removed; its tables (schema `argus` in Tara's own database) are left in place
and unused. Studio: the worker records each step (a model read and a code check, times, tokens, observations kept, never content) in `argus.trace` (`0002_trace.sql`), read by the `argus_trace` action; a project in Orbit shows the Studio's bottom timeline (replay, zoom, Simple/Steps/Everything) and an Observatory tab (`argus-studio.tsx`), ported from the `D:\argus` Studio. Gaps: no lanes, flows, products, monitor wall, Ask ARGUS, MCP or share-replay yet, no tests for the trace, and `0002_trace.sql` is not yet run anywhere; pictures only (no video, recordings, SAM, live
sources, exports or evidence packs yet); no CLI or desktop screen beyond the actions; the model's price is a
placeholder and it has never run against a real Meta key; the DB tests are not written (only who is refused).
