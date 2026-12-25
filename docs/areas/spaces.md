# Spaces

`/v1/spaces` (`crates/spaces`, [docs/spaces.md](../spaces.md)). Who may enter, upload and see is decided only in
`rules.rs`. Someone a Space does not let in gets a 404. Looking works signed out where the door allows; changing
needs a signed-in session, and API keys are refused. A new Space is private, uploads are off until the owner turns
them on, and Tara asks before opening a door or inviting. Files go to a private R2 bucket (`SPACES_R2_*`) and are
only ever served by the core. The client is `createTaraSpaces` in `packages/sdk`; the web screen is an Orbit app
(`apps/web/components/panel/spaces-app.tsx`). Deleting files is for good
(`Spaces::erase`: up to 100 a request, all theirs or none). A new file type needs its bytes checked in `media.rs` and
the same in `sniff` (`apps/web/lib/spaces/client.ts`). Gap: no web address for a Space, nothing in CLI or desktop, and no
staff takedown.
