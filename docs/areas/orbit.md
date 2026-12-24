# Orbit and artifacts

**Orbit** is the panel beside the chat (`apps/web/components/panel/`, state in `stores/panel-store.ts`): open apps
in a rail down its side on wide screens; on small ones a sheet from the bottom with a switcher in its top bar (three-quarter height on
All apps, the whole screen with an app open). On phones the way in is the labelled Apps button in the chat header
(signed out too), which always opens All apps; inside an app the sheet's top bar has "All apps" back and a separate close. Call it Orbit in anything people read. Pictures, Paint, Notes, Unkernel Linux and Settings work signed out; Artifacts and Bag need an
account. Open apps stay mounted. Home is a Dock of the apps a person keeps (right-click or the pin to change it), an All apps tile that shows every app by group, and search on `/`. A new app is one entry in `lib/orbit/apps.ts` (with its group) and one component. Where Orbit is
going is in `docs/orbit.md`.

Orbit is mounted by `app/(workspace)/chat/layout.tsx` (`ChatFrame`), not by a chat, so switching sessions keeps its apps
alive; an app puts words in the message box with `say`. Each session keeps its own view (tabs, the one shown, what it shows) in `core.chat.orbit`, saved by
`lib/orbit/sync.ts`. A view points at data and never holds it, and `parseView` drops what it does not know.

An **artifact** is a small React project (`App.jsx` plus files) with a version per change. The core decides what may
be saved (`crates/artifacts/src/rules.rs`); the web only runs it, in a frame with `allow-scripts` and never
`allow-same-origin` (`apps/web/lib/artifacts/runner.ts`). Never loosen that frame or its CSP. Artifacts are archived,
never deleted. Tara's tools for them are in `crates/artifacts/src/tools.rs`; routes are `/v1/artifacts`, signed-in
session only. The client is `createTaraArtifacts` in `packages/sdk`. Artifacts can import `@builderstack/react` (free
icons and flags, animated press moves and sounds; the prebuilt bundle and its licence are in
`apps/web/public/runner/`, with its sound kit embedded and no network, and the runner loads it only when imported).

- Every app follows "Screens on every size" in `docs/orbit.md`: its header is an `AppBar` (path, views, a few
  buttons, ⋯), Orbit adds closing to ⋯ on small screens, layout follows the panel's size (container queries), and
  touch targets are at least 40px.
- Settings changes Orbit only, never the rest of Tara: wallpaper and its dimming, accent colour, icon style, shape and size, text size, app names, spacing, rail size, and the apps kept in the Dock
  (`lib/orbit/prefs.ts`). It is saved in the browser. Online wallpapers come from Openverse, asked by the browser itself
  (no key; `lib/orbit/openverse.ts`), and keep their credit line wherever they show. Gap: it does not follow an account
  to another device, and CLI and desktop have no such choices.
- Unkernel Linux is a bare shell on a Linux kernel running in the browser (`unkernel`, pinned; `lib/orbit/linux.ts`):
  no network, no disk, nothing sent to a server. The kernel and BusyBox we ship are GPL-2.0. Gap: CLI and desktop have
  no such app.
- Bag is credit and saved artifacts. Shop is an Orbit app that only links to the current TaraSpace. Gap: Tarapoints
  and the Shop are not built yet (`docs/plan.md`).
- **An app's code is downloaded when it is first opened**, not with the chat: add a new app to
  `components/panel/orbit-app-view.tsx` with `lazyApp`, never as a plain import in `right-panel.tsx`. An app whose code
  cannot be fetched (offline, or a tab older than the last deploy) offers to reload the page. `OrbitAppView` is memoised,
  so moving the panel's edge does not redraw open apps: what the panel passes it must stay the same between draws.
- **Orbit's tabs by keyboard**: one Tab stop, left and right arrows show the next app, Delete closes the one the keyboard is
  on. A tab list may hold only tabs, so the × is for the pointer alone; anything new in that row goes outside the list.
  Each panel starts with a hidden `h2` naming the app, so an app's own headings start at `h3`.
