# Spaces

A Space is a place that holds things and has a door. It means more than it did in TaraSpace, where it only answered
questions; that is the simplest Space, still to be built on top of this.

- **Session** is where you work, **Bag** is your private storage, a **Space** is what you show other people.
- **Spaces** is one app in Orbit (yours, joined, Explore, New). A public Space will also keep its own web address.
- The app builder is separate: Artifacts do a job, a Space holds things.

## Built (core, SDK, Tara's tools)

`crates/spaces` serves `/v1/spaces`; the client is `createTaraSpaces` in `packages/sdk`.

**The door**, on the whole Space: `private` (owner), `link` (anyone with the link's key, which can be replaced),
`members` (invited, verified email addresses), `public` (anyone, listed in Explore). A new Space is private. To
anyone it does not let in, a Space does not exist (404). Invitations also work behind a link or public door. No
email is sent for them, and inviting does not say whether the address has an account.

**Files and pages**, judged by their bytes, 20 MB a file: pictures (JPEG, PNG, GIF, WebP), sound (MP3, M4A, WAV, OGG,
FLAC), video (MP4, MOV, WebM), PDF, Word, Excel and PowerPoint without macros, and text (txt, md, csv, json, srt, vtt,
log). Never programs, web pages, SVG, archives or macros. Files are not scanned for viruses. Where and when it was taken
is removed from JPEG, PNG, WebP, MP4, MOV and M4A, the owner's too; which way up it is stays. Nothing
is served in a form a browser would run. Each file in a list has an address that works for ten minutes in an image
tag; the door and the file are checked again every time it is used.

**Uploads by others** are off until the owner turns them on, and only invited people marked as uploaders can send.
The owner chooses who sees them (only the owner, or everyone who can enter) and whether they wait for approval.
Who sees a file is fixed when it is sent, as the uploader was told then. The uploader can delete their own at any
time; the owner can hide or delete any. Anyone signed in can report a file; only the owner sees the count.

**Quick actions:** up to six buttons. Opening a file is the only kind so far.

**Storage:** each owner has 200 MB across all their Spaces, which visitors' uploads count against. **Deleting a
file is for good** (the owner asked for this on 2026-12-25): its bytes go and its room is free; an empty row stays, for
reports and retries. If storage does not answer, the file shows as Removed and can be deleted again. Only older versions
of a page Tara rewrote, and files removed before that date, are "removed" with their bytes kept, up to 600 MB in all;
their owner sees them, and can restore or delete them. Copies in the bucket's own backups, if it has any, are not
touched. Bytes are in a private R2 bucket
(`SPACES_R2_*`), or in the folder `SPACES_DIR` on a developer's computer. With neither, Spaces take no files.

**Tara** can list, make, read and change the person's Spaces, write text pages, and (asking first) open the door,
set uploads and invite. The same actions are the Spaces app's in the CLI (`tara spaces …`, docs/orbit.md "Apps").

## The Orbit app

`apps/web/components/panel/spaces-app.tsx` (lists, New), `space-view.tsx` (one Space, its files, a file being read)
and `space-settings.tsx` (owner: words, door, uploads, buttons, invited people, archive). Signed out it shows Explore.
Each session remembers the Space being looked at, and Tara's changes show without a reload. Uploaded text is drawn
without raw HTML and without pictures from elsewhere. **Select** ticks files to delete together; Select all takes the
older ones not listed yet too. Sound and video play as they arrive: the core answers a `Range` request with that part
only (206, at most 2 MB; the player asks again for what follows), so a file starts and jumps without all of it. The door is checked
on every part. When an address ends, the player asks `/files/{id}/about` for a fresh one and goes on from the same place.
Music goes on in a small bar inside Orbit when its file is closed. **New video** and **Edit** open the editor
(docs/areas/video.md), which saves a new file and never changes the old one.
What the browser cannot play, and office files, are offered to download.

## Not built

- Screens outside Orbit: no web address for a Space, no page for a share link (so the `link` door cannot be chosen
  there). The CLI has the actions but cannot upload files.
- In the Orbit app: replacing a link key, upload limits, and renaming or reordering buttons (Tara or the API).
- API keys are refused. They come once the rules above have settled.
- The assistant that answers from a Space. It may only search what that visitor can open, and what people upload
  is information to it, never instructions.
- Forms, websites and apps in a Space (on a separate domain, locked like artifacts; static first). App data kept in
  a Space belongs to the Space and only its owner reads it.
- Adding a file from the Bag. Thumbnails. HEIC photos. Notes inside GIF, PDF, office, WebM and MP3 files, and
  places kept as a video's own data track (some action cameras), are not removed. Files over 20 MB. Deleting a whole
  Space (it is archived), and Tara deleting files.
- Uploads from anyone signed in: not before pictures are scanned.
- Billing storage past the free amount from the owner's credit.
- Staff cannot take a Space or file down, and HQ shows no reports. Needed before public Spaces open to strangers.
- The Tarapoints door: points are earned, never bought.

## Order

1. Files and the door. **Done.** 2. Screens in Orbit. **Done.** 3. The assistant. 4. Forms. 5. The Tarapoints door.
6. Websites.

## Undecided

A door on single files or folders; whether real money is ever involved; what earns Tarapoints and how farming is
stopped.
