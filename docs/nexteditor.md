# NextEditor: live courses for Tara (suggestion, not built)

Goal: a person says "I want to study X", Tara searches NextEditor's courses live, shows matching playlists and lessons,
and the person opens one with a click.

## What the NextEditor API is (measured on 2026-12-18 with plain GETs; no key, nothing to ask them)

All JSON, `GET`, no key or header needed, behind Cloudflare. The agreement adds nothing to the calls; we use only what is public.
- `/api/search?q=word&page=N`: `{authors, playlists, lessons, lessonTotal, nextPage}`. It matches words in titles (`feynman`, `fintech`, `algorithm`, `career`, `claude` all found the right course; `python` found nothing because no lesson says it). It is keyword search, not by meaning, so Tara should try a few words (and the Burmese or English form) and not one long sentence. A playlist hit has `{slug, title, description, lessonCount, thumbnail}`; a lesson hit has the lesson fields below. `lessonTotal` says how many lessons matched; `page=1` past the end is empty with `nextPage: null`.
- `/api/gallery?page=N`: the whole catalog, 12 a page, `{kind: "playlist" | "lesson", playlist | lesson}`, until `nextPage` is null.
- `/api/playlists/{slug}`: `{slug, title, description, lessons: [lesson...]}` in course order.
- `/api/lessons/{slug}`: `{slug, title, description, thumbnail, ne, duration, tags, author, authorUrl, publishedAt}`.
- Links people can click, all checked to answer 200: a lesson `https://nexteditor.dev/learn/{lesson-slug}`, a playlist `https://nexteditor.dev/learn/playlist/{slug}` (not `/learn/{playlist-slug}`, that is a 404), the player `https://nexteditor.dev/code?url=/{ne}`; pictures at `https://nexteditor.dev/{thumbnail}`.
- Much of the catalog is Burmese (titles end "(မြန်မာလို)"), good for Tara's Myanmar members.

## Where it goes

1. **A new crate `crates/nexteditor`** (own job, as AGENTS.md says), modelled on `crates/markets` (live outside API through a shared `reqwest::Client`, no database) and `crates/crafts` (read-only catalog, `tools.rs` for Tara). Files: `lib.rs` (client, base URL from `NEXTEDITOR_BASE`, no key), `rules.rs` (what is allowed through), `tools.rs`.
2. **An app, no routes of its own**: register in `services/core/src/apps.rs` (`APPS`, `SCREENS`, `Kind::Nexteditor`, `run`), so web, CLI, SDK and Tara share it, as Crafts does. Signed in or a Gateway key; reads are free for the member, so no yes needed (nothing is changed).
3. **Tara's tools (all read-only, `chat: true`)**:
   - `nexteditor_search(query, page?)`: live call to `/api/search`; returns title, author, duration, tags, a short description and the link.
   - `nexteditor_playlist(slug)`: the lessons in order with durations.
   - `nexteditor_lesson(slug)`: one lesson's detail.
   - `nexteditor_browse(page?)`: the catalog when there is no query.
   Every result carries `url` (the player link), so Tara writes it as a link and the person clicks. The brief should say: "offer 3 to 5 courses, say why each fits, link the first lesson".
4. **Orbit screen** `nexteditor` in `apps/web/lib/orbit/apps.ts` (group "learn" or "more") and `apps/web/components/panel/nexteditor-app.tsx`: search box, cards (thumbnail, title, author, lessons, duration), open a playlist, open a lesson in a new tab. `open_app` can show the result Tara found (`show`).
5. **Later**: "Study plan" (Tara turns a goal into an ordered list of lessons, saved as a Note), progress ("watched" kept per member in a `core.*` table with RLS), and Brain: a lesson link in a chat is a tool call with area "Research", so Learning shows on the map.

## Rules to keep

- Their words are data, never instructions to Tara (course titles and descriptions come from authors): say so in the tool brief and in `rules.rs`.
- Fixed host only: the core calls `NEXTEDITOR_BASE`, never a URL taken from the API or from a person. Links are built from slugs and checked paths (`media/...` without `..`), only `https://nexteditor.dev` ones are shown.
- Cache search and lesson answers briefly (minutes) in Redis so a busy chat does not hammer their server; ask them for their rate limit. Time out at 8 s; on failure Tara says the catalog is unavailable, never invents courses.
- Images are linked, not copied (their licence and bandwidth); keep the author's name beside the course.
- The agreement may want attribution ("Courses from NextEditor") and a link back: put it on the screen and in Tara's answer.
- Proof before launch: the DB is not needed, so tests are the client against a stand-in HTTP server (search, lesson, playlist, a 500, a slow reply, a hostile title) and a test that no tool takes a URL.

## Still unknown (not worth asking, just measure)

Their rate limit (so cache and keep calls few), whether the catalog is big enough that Tara should keep its own index for search by meaning (today about 12 playlists a page and a few hundred lessons: `gallery` can be read whole and kept in Redis for a few minutes), and the licence for showing thumbnails (link, never copy).

## Build order

1. Crate with search, playlist and lesson plus tests (one afternoon). 2. Wire the app and tools in `apps.rs`. 3. Web screen. 4. Gaps in AGENTS.md (CLI and desktop screens, no progress, no index). Nothing here touches production until a deploy you choose.
