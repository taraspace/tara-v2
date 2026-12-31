# Spaces

`/v1/spaces` (`crates/spaces`, [docs/spaces.md](../spaces.md)). Who may enter, upload and see is decided only in
`rules.rs`. Someone a Space does not let in gets a 404. Looking works signed out where the door allows; changing
needs a signed-in session, and API keys are refused. A new Space is private, uploads are off until the owner turns
them on, and Tara asks before opening a door or inviting. Files go to a private R2 bucket (`SPACES_R2_*`) and are
only ever served by the core. The client is `createTaraSpaces` in `packages/sdk`; the web screen is an Orbit app
(`apps/web/components/panel/spaces-app.tsx`). Deleting files is for good
(`Spaces::erase`: up to 100 a request, all theirs or none). **Any other kind of file** (a zip, a program, a data set) is kept for the Space's owner alone: served only as a download (`media::OTHER`), always `hidden`, never shown to a visitor, and refused from a guest. `copy_space_file` (Tara) copies, moves or renames between the person's own Spaces; into one that is not private only when told it is shared. A new file type with a preview needs its bytes checked in `media.rs` and
the same in `sniff` (`apps/web/lib/spaces/client.ts`). A 3D model (`.glb`) is such an "other" file to the core, and its owner's screen shows it in 3D ([garments.md](garments.md)). Sound and video stream by parts (`Range` in `content`,
`routes.rs`), at most 2 MB an answer (`PART`), read from storage at once: a paused player used to leave a half-read download
open there, and two of them held up every other file. The player is `components/media/player.tsx` (sound shapes, next and
back, speed); what is playing goes on in a small bar inside Orbit (`mini-player.tsx`, `lib/media/deck.ts`) when the file is
closed. Any player that is taken away calls `letGo` (`lib/media/keep-playing.ts`), which closes its connection. The owner's
**New video** and a file's **Edit** open the editor ([video.md](video.md)). Gaps: one quality only (nothing is converted), 20 MB a file, every byte
passes through the core (no CDN), video stops when its file is closed (sound goes on), the sound shapes stand still on iPhone, no web address for a Space, nothing in CLI or
desktop, and no staff takedown.

**From the chat:** a file a reply kept (`save_sandbox_file`, `edit_video_file`, `narrate`) is a card at the end of that reply, which opens the Space on it
(`files` on a message in `crates/chat/src/store.rs`, `filesOf` in `lib/orbit/opens.ts`). When her words name some of them, only those show. Gap: the CLI prints names only.

**The screen, like a drive (2026-12-29):** home has the newest files of the four Spaces changed last, then every Space as a
folder card. In a Space (`space-files.tsx`): search, kinds, order, grid or list (remembered in the browser), a ⋯ menu on each
file, files dropped anywhere on it, and how full the storage is. Finding and ordering are in `lib/spaces/browse.ts` and happen in the
browser, so a search, a kind or another order first reads every file of the Space, a hundred at a time. "Hidden" is not written on an
"other" file, which nobody but its owner can ever see. Gaps: **no folders inside a Space** (the core has none), search looks in
one Space and at names only, a file is moved or renamed only by Tara, and deleting is for good (no bin).

**Tables:** a CSV, TSV, Excel file, or JSON list of objects opens as a table (`table-view.tsx`; logic without a screen in `lib/spaces/table.ts`, reader shared with chat attachments in `lib/chat/table.ts`), up to 200,000 rows and 200 columns; `table-grid.tsx` draws only what is in sight.
Search, sort, filters (several values of one column mean any of them), hide and widen columns, a summary of each column, a whole row at a time, and a download of the rows shown. **Compare** (`table-compare.tsx`; its view in the header, or tick two to six tables and press Compare) matches rows by a key column, guessed by `likelyKey` and changeable, or by order, and shows rows added, removed and changed, the cells that differ and the commonest changes. `1.0` equals `1`, but `007` is not `7`. Nothing here changes a file. Tara opens either with `show_table` (`crates/spaces/src/table.rs`): files, key, words, filters and sort, refused when a file or a CSV's column does not exist; the screen gets it as `table:{...}` (`readShown`). It gives her no rows. What is on screen (counts and column names, never cells) goes with the person's next message. Gaps: only a workbook's first sheet is compared; it runs in the page, so files near 20 MB pause it for a second or two; the CLI and desktop have none.

**Previews (`preview.rs`):** a list asks for a photo with `&small=1` and gets at most 480 pixels, made the first time, kept in the bucket as
`<photo>.small`, checked at the same door and deleted with the photo. GIFs and photos under 48 KB are sent as they are. A file address stays
the same for ten minutes and pictures may be kept by the browser that long; sound and video are not (a half-read one makes others wait).
Gap: videos have no preview from the server.

**Direct links (`Storage::direct`, `SPACES_DIRECT=1`, off):** a picture, sound or video may be given a `direct` address on the bucket itself, for
5 to 10 minutes, to whoever was just let in; players fall back to `url` when it fails. **Off because it was slower**: on 2026-12-28 the
bucket (APAC) gave a laptop in Bangkok about 0.1 MB/s, at random 20, against about 1.7 through our own server; California read it at 10.
Cloudflare's CDN was fast from the same laptop, so the way to try next is a custom domain in front of the bucket, which needs the domain's
DNS at Cloudflare. Sound and the editor also need a CORS rule for GET. Measure from Thailand and Myanmar before turning it on.
