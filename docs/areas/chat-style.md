# Chat style

What a person sees in a chat is one saved choice for every app (`docs/chat-style.md`). The settings are in
`packages/sdk/src/thread-style.json` (the core checks saves against it) and what a reply shows is decided by
`replyParts` in `@tara/sdk`: apps draw its answer and add no rules of their own. No style may hide words, artifacts,
questions, approvals or errors.

**One of a kind (Alt+B, or Settings, Appearance, Backdrop):** each press makes a new look from one random number: backdrop, little shapes, accent and a name (`lib/one-look.ts`). Alt+Shift+B goes back. Only the number is saved, in the browser. Every lightness, glass and shape strength is held to WCAG AA (4.5) in all palettes, light and dark, by `test/one-look.test.ts`: change those numbers only with it passing. Gap: phones have no Alt+B, only the Settings button.

**Buddy (Settings, Appearance):** one of 16 little characters on the message box (`components/chat/look-buddy.tsx`), with a name and a choice of what it throws. "Surprise" (the default) shows one only with a One of a kind backdrop. It moves only when clicked, each kind with its own move and treat (`ACTS`), and only that is let past the "no motion anywhere" rule in `globals.css`, also where the device asks for less motion. Decoration only: hidden from screen readers. Saved in the browser. Gap: web only, not the CLI or desktop.
