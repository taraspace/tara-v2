# Crafts archive

> Removed on 2026-12-24 (nobody used it). The code is in git history before that date; this page is kept as a record.

`/v1/apps/crafts` (`crates/crafts`); signed in, or a Gateway key. The ASEAN crafts archive: 80 traditional crafts of
11 countries, each with Wikimedia Commons pictures (title, author, licence, page) and ranked sources with a short
extract. It is a **read-only SQLite file inside the core's binary** (`crates/crafts/data/crafts.sqlite`,
`include_bytes!`), written once to the temp folder under a name that changes with its contents and opened
read-only and immutable; nobody writes to it, so nothing asks first. Rebuild it from the archive pipeline's
`data.json` with `bun crates/crafts/data/build.ts path/to/data.json`. Pictures are not kept: each links to its
Commons page and a 640px file there, and wherever one is shown its author and licence are named. A craft marked
`sensitive` may be sacred or restricted and carries a note to check with its community before publishing. Tara has
`crafts_search`, `crafts_read`, `crafts_countries`. The screen is the Orbit app `crafts`
(`apps/web/components/panel/crafts-app.tsx`). Anyone, signed out, reads the whole archive at `/crafts` and one craft
at `/crafts/{id}`, from `GET /v1/public/crafts[/{id}]` (`services/core/src/public_crafts.rs`): it holds nothing about
any member. Gaps: `open_app` cannot open one craft,
the long extracted source texts of the pipeline are left out (other sites' words), no CLI or desktop screen beyond
the actions.
