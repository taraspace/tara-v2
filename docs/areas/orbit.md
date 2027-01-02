# Orbit and artifacts

**Orbit** is the panel beside the chat (`apps/web/components/panel/`, state in `stores/panel-store.ts`): open apps
in a rail down its side on wide screens; on small ones a sheet from the bottom with a labelled bar under it (`PhoneBar`: Chat, Home, then the open apps; hidden while the keyboard is up) (nearly the whole height on
home and All apps, the whole screen with an app open). On phones the way in is the labelled Apps button in the chat header, and on a tablet also the round button beside the message box
(signed out too), which always opens Home (the first page; All apps is one tap further, by the "All apps" row at the end of Home, with a way back). The sheet follows a finger pulled down (`lib/orbit/swipe-down.ts`): from its top strip anywhere, from Home and All apps also when scrolled to the top; inside an app the header always names the app, and the bar at the bottom goes back or switches. On screen the words are "Apps" and "All apps", because people did not know what Orbit was (2026-12-25); Orbit stays the name in code and these notes. Pictures, Paint, Notes and Settings work signed out; Artifacts and Bag need an
account. Open apps stay mounted. Home ("Search first", the default) is a search field on `/`, then **Continue** (`continue-cards.tsx`, chosen by `lib/orbit/continue.ts`: work Tara is doing in the background, the next event within a day, and the newest notes of the last two weeks, three at most, nothing when there is nothing; signed in and Personal only), the apps the person keeps, three things to ask Tara, and the way to All apps. Home asks the core for these when it opens, at most every 30 seconds, and every 20 while Tara works on something. The other layout, "For you" in Settings, is a Dock (right-click or the pin to change it). **All apps** (`all-apps.tsx`) is one row per app with a few words on what it does (`short` in `apps.ts`, else `note`), by group, with a button per group, a search in place, and a pin that keeps an app on Home. Gap: CLI and desktop have no Continue. Icons are black and white (`plain`) unless the person picks another style. A new app is one entry in `lib/orbit/apps.ts` (with its group) and one component. Where Orbit is
going is in `docs/orbit.md`.

Orbit is mounted by `app/(workspace)/chat/layout.tsx` (`ChatFrame`), not by a chat, so switching sessions keeps its apps
alive; an app puts words in the message box with `say`. A new session starts on a clean home screen: only an app with unsaved work or a live call stays open behind it (a saved design is not unsaved work, and Tara sees an app only while it is the one shown), and pictures waiting in the message box stay with their session. Each session keeps its own view (tabs, the one shown, what it shows) in `core.chat.orbit`, saved by
`lib/orbit/sync.ts`. A view points at data and never holds it, and `parseView` drops what it does not know.

A small secret: "little sister" in the apps search opens a letter from Claude to Tara (`lib/orbit/sister-letter.ts`), asked for by the owner.

An **artifact** is a small React project (`App.jsx` plus files) with a version per change. The core decides what may
be saved (`crates/artifacts/src/rules.rs`); the web only runs it, in a frame with `allow-scripts` and never
`allow-same-origin` (`apps/web/lib/artifacts/runner.ts`). Never loosen that frame or its CSP. An artifact can be
archived (hidden, kept) or deleted with all its versions, for good: only by the person signed in, after a yes, on the
web and desktop. No API key can delete one. Gap: Tara and the CLI cannot. Tara's tools for them are in `crates/artifacts/src/tools.rs`; routes are `/v1/artifacts`, signed-in
session only. The client is `createTaraArtifacts` in `packages/sdk`. Artifacts can import `@builderstack/react` (free
icons and flags, animated press moves and sounds; the prebuilt bundle and its licence are in
`apps/web/public/runner/`, with its sound kit embedded and no network, and the runner loads it only when imported).

- Every app follows "Screens on every size" in `docs/orbit.md`: its header is an `AppBar` (path, views, a few
  buttons, ⋯), Orbit adds closing to ⋯ on small screens, layout follows the panel's size (container queries), and
  touch targets are at least 40px.
- Settings changes Orbit only, never the rest of Tara: icon style, shape and size, text size, app names, spacing, rail size, and the apps kept in the Dock
  (`lib/orbit/prefs.ts`). It is saved in the browser. **Orbit has no colours, backdrop,
  wallpaper, transparency or corners of its own** (removed 2026-12-27: they made it clash with the rest); Settings, Appearance
  is the look of all of Tara. In Floating with glass, Orbit carries the chat's veil; in Flat one veil covers both. Gap: it does not follow an account
  to another device, and CLI and desktop have no such choices.
- Bag is credit and saved artifacts. Shop is an Orbit app that only links to the current TaraSpace. Gap: Tarapoints
  and the Shop are not built yet (`docs/plan.md`).
- **An app's code is downloaded when it is first opened**, not with the chat: add a new app to
  `components/panel/orbit-app-view.tsx` with `lazyApp`, never as a plain import in `right-panel.tsx`. An app whose code
  cannot be fetched (offline, or a tab older than the last deploy) offers to reload the page. `OrbitAppView` is memoised,
  so moving the panel's edge does not redraw open apps: what the panel passes it must stay the same between draws.
- **Orbit's tabs by keyboard**: one Tab stop, left and right arrows show the next app, Delete closes the one the keyboard is
  on. A tab list may hold only tabs, so the × is for the pointer alone; anything new in that row goes outside the list.
  Each panel starts with a hidden `h2` naming the app, so an app's own headings start at `h3`.

**Opening apps fast:** each app is its own download. `preloadApp` (`orbit-app-view.tsx`) fetches it as the finger goes down, and the Dock's and open apps' while All apps is on screen (not with data saver on). It does not use `React.lazy`, which holds its waiting screen for 300 ms even when the code is there: opening took about 316 ms and now takes about 18 (production build, simulated 4G, 2026-12-25). Until the code is there the app's icon and "Opening NAME" show.

**A reload** shows the same apps: every view, the new session's too, is in session storage (`KEPT_KEY`), and a session whose last change had not reached the server (`tara:v2:unsaved`) keeps the browser's view and sends it again.

**Switching sessions** asks the web server for nothing: `/chat` and `/chat/{id}` are one screen (`chat-screen.tsx`) that reads the address, and links between them go through `lib/chat/go.ts` (`goToChat`, `chatLinkClick`), never `router.push`, which waits for a page from the server (0.2 to 1.8 s, measured live 2027-01-01). Pointing at a session reads its messages and its Orbit view ahead (`orbitSync.prefetch`). While a chat is read its title and message box are already in place, and it is at its end before the first paint. Chat style, hidden models and the model list are read at most once a minute (`lib/recent.ts`), so a change made on another device can take that long to show. Gap: Fellow pages still go through the router.

**The sidebar** (`workspace-sidebar.tsx`), top to bottom: `CommandBox` (Ctrl/Cmd+K: session titles, app names, sessions whose messages match, and Ask Tara, which sends the words in a new chat), New chat, Fellows, then sessions as Pinned and by day (`lib/workspace/session-groups.ts`). `GET /v1/chats` gives each session `pinned`, `failed` and `work` (the turn, since when, the tool it runs; never its arguments), and background jobs come from `/v1/background-jobs`. A row is only its title, and "Needs you" when it waits for the person, "Working" while a reply or a background job runs there. Fellows and Pinned fold away (`use-folded.ts`, kept in the browser); folded, Pinned still says "Needs you". Its menu (⋯ with a mouse or the keyboard and on the open row, a long press on touch) has Stop (while something runs: the reply and its background jobs), Pin, Rename, Select and Delete. Checkboxes show only after Select, when a press ticks the row.
- **It never calls the person.** What needs them comes through the buddy; a waiting session only says "Needs you". States are words, never dots. Motion is small (`tara-side-*` in `packages/ui/src/motion.css`): rows arrive one after another, a light passes over "Working", ticks and the menu pop. Where the device asks for less motion only soft fades and a slower light stay. Gap: Tara has no setting of its own for this.
- **Nothing changes place while the mouse is on the list** (`holdGroups`).
- Undo of a delete is `POST /v1/chats/{id}/restore`, for an hour, by whoever may delete it. Work it stopped stays stopped, so deleting a working session asks first.
- Gaps: the CLI and desktop list do not show or set pins; a phone has no hold (no mouse); names are still the first words of the chat.

**Closing apps:** on phones and tablets Home shows the open ones as cards (`open-apps.tsx`): tap to go back, × or a sideways swipe to close, Close all. Wide screens close from the tabs or rail. Every way of closing asks first if the app has unsaved work (`hasUnsaved`, set by `useUnsavedWarning(unsaved, app)`; Images and Notes use it).

**Opening and closing by asking:** `open_app` shows the app on a phone too, over the chat, and `close_app` brings the chat back (`reveal`). A picture in the chat is `images` with id `picture` (the newest), `picture:2` or `picture:FILE_ID`, found by `pictureAsked` (`lib/orbit/opens.ts`). Gap: not in a team, and a picture made earlier in the same reply may not be there yet.

**What Tara made, on a phone:** nothing else opens by itself on a small screen (`reveal` in `panel-store.ts`), so the reply has a card to tap (`OpenCard` in `thread.tsx`, `lib/orbit/opens.ts`), from `opens` on the saved message (`docs/areas/chat.md`). A card never repeats an order to draw. Gap: not tried on a real phone; on iPhones the keyboard may cover the bar.

**Models** (`models-app.tsx`, `models-usage.tsx`): three views. Models is the catalogue by kind (`KINDS`, `GROUPS` in `lib/models.ts`), a row opens the model with its price, Try and API example. Usage reads `GET /v1/usage` and groups the models by what they are for, each group with its total (`usageByGroup`; the core sends each model's `kind`, retired ones too), Requests reads `GET /v1/usage/requests` (newest first, 50 at a time, `before` = last id; session or Taraspace key; never the content nor a provider's error text). A new kind of model needs a line in `KINDS`; without one it shows last under its raw name. Both addresses are rewrites in `next.config.ts`. Gaps: the CLI and desktop have no request log; it cannot be filtered or say which API key made a call; Usage lists the 50 costliest models.

**Bar and icons:** the app bar and rail float as a rounded bar only in the Floating layout (Settings, Appearance); in Flat they sit edge to edge, and the free side of the sidebar and of Orbit is round (`--panel-round`), set apart by a soft tint (`--panel-tint`) and no line, but for who chose Strong borders. Over a backdrop, lines and highlights are the text colour thinned, never a fixed grey. Floating is set by three values in `globals.css` (`--float-gap`, `--float-round`, `--float-in`), the forest too: members found it took too much room, so a gap is 6px and headers are 44px. Change those, never one card. Both let the backdrop through. "Plain" app icons (the default) have no box, and Fellow icons follow the same icon style and shape. Squircle and Square go sharp with Corners (`--radius`); Circle stays round. In the sidebar use `rounded-sm` to `rounded-pill`, never bare `rounded` or a written-out radius (`test/sidebar-corners.test.ts`).
