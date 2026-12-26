# Chat style

What a person sees in a chat is one saved choice for every app (`docs/chat-style.md`). The settings are in
`packages/sdk/src/thread-style.json` (the core checks saves against it) and what a reply shows is decided by
`replyParts` in `@tara/sdk` (`threadParts` on screens, which can also fold the work into one line): apps draw its answer and add no rules of their own. No style may hide words, artifacts,
questions, approvals or errors.

**The settings screen** (`components/settings/chat-style-section.tsx`) keeps the preview and the choices both in sight, beside each
other or, where narrow, the preview above; it fills the dialog and scrolls its choices itself. A new group in the spec needs a tab
in `TAB_OF`, else it shows under Look.

**One of a kind (Alt+B, or Settings, Appearance, Backdrop):** each press makes a new look from one random number: backdrop, little shapes, accent and a name (`lib/one-look.ts`). Alt+Shift+B goes back. Only the number is saved, in the browser. The backdrop stays within 20 degrees of one hue (`FAMILY`), because the sidebar, the chat and Orbit each lie over another part of it. Every lightness, glass and shape strength is held to WCAG AA (4.5) in all palettes, light and dark, by `test/one-look.test.ts`: change those numbers only with it passing. Gap: phones have no Alt+B, only the Settings button.

**Forest (Settings, Appearance; off by default):** a ray traced forest in four lights behind the whole workspace (`scene` in `lib/appearance.ts`, `app/scene.css`). While on it covers the palette, surface, backdrop, borders and a One of a kind colour; those stay stored, and Off brings them back. Flat or Floating, corners, font and a chosen accent stay the person's. Choosing a covered setting, Alt+B or "Surprise me" turns it off. Words are held to WCAG AA over the brightest and darkest part of each picture, dark and light, by `test/scene.test.ts`. The pictures are the landing page's (`components/marketing/landing/forest/`, made by `scene.py` there). Saved in the browser only. Gap: web only, not the CLI or desktop; nothing moves in it.

**Corners (Settings, Appearance)** reach everything, Orbit, the message box and avatars too: use `rounded-*` or, for pills and round buttons, `rounded-pill` (`tokens.css`); `rounded-full` only for a true circle (dots, sliders, progress).

**Buddy (Settings, Appearance):** one of 16 little characters on the message box (`components/chat/look-buddy.tsx`), with a name and a choice of what it throws. "Surprise" (the default) is the whale, or whoever came with a One of a kind backdrop. It moves only when clicked or when something was answered, each kind with its own move and treat (`ACTS`), and only that is let past the "no motion anywhere" rule in `globals.css`, also where the device asks for less motion. It also brings what needs the person (`buddy.md`); where that is closed it is decoration, hidden from screen readers. Saved in the browser and with the account. Gap: web only, not the CLI or desktop.
