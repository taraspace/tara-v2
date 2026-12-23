# RingOS Arcade

The Orbit app `arcade` (`apps/web/components/panel/arcade-app.tsx`, `lib/arcade/ring.ts`) plays the RingOS games free,
signed out too, in the browser: nothing is sent to a server and best scores stay in localStorage. The engine is
`apps/web/public/arcade/ringweb.wasm` (about 90 KB, the games built in), a **prebuilt file** built from `ringos/` (`web` crate):
`cargo build -p ringweb --release --target wasm32-unknown-unknown` there, then copy
`ringos/target/wasm32-unknown-unknown/release/ringweb.wasm` here. Never build it in CI. The VM stops after each frame
(`Host::yields`, `Exit::Frame`) and the page calls `tick` 60 times a second; keys are RingOS's (arrows, A/Z/Space,
S/X/Shift, Enter, Esc pauses) and touch screens get buttons. RingOS is PolyForm Noncommercial (`ringos/LICENSE`), the only engine here under that licence: free play only, never
sold or behind credit. **Five games only** (`breaker`, `orbit`, `serpent`, `stack`, `starfall`); the ten older ones were deleted for scoring under 45/100. A game stays only at 95/100 on the fun rubric (`ringos/FUN.md`, skill `ring-fun`): 40 points from `node fun/eval.mjs GAME` (bots in `ringos/fun/bots/`, which play from the picture alone) and 60 judged by reading the game. Current judged totals are 83 to 91, so none has reached 95 yet and no human has played them. Gaps: the canvas code is a copy of the kernel's `gfx.rs` (keep them in step), no public page,
no CLI or desktop screen, players cannot load their own `.ring` games, beeps are one square wave at a time.
