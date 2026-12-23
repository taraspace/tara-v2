# On-device AI

The Orbit app `local-ai` (`apps/web/components/panel/local-ai-app.tsx`, `lib/taraference/local.ts`) chats with a small
model on the person's own graphics card through taraference's WebGPU engine, free and signed out too: no prompt,
reply or model byte goes to a Tara server, and nothing is charged. The browser downloads Qwen2.5 0.5B Instruct Q8_0
(Apache 2.0, 676 MB, pinned to one Hugging Face commit) straight from Hugging Face and keeps it in Cache Storage
(`taraference-models`); ⋯ removes it. The engine is `apps/web/public/taraference/` (`taraference_web.js` and its wasm,
about 670 KB), a **prebuilt copy** of `taraference/web/wasm/pkg` (build it as `taraference/web/wasm/README.md` says,
then copy those two files here); never build it in CI. Each reply feeds the conversation again from the start, the
oldest messages left out past 2048 tokens. **Browser tools:** a switch in the app (off by default, kept in
localStorage, `lib/taraference/tools.ts`) makes each message this tab sends carry `device: {kind: "browser"}`, and the
core offers that reply `local_gpu` (what the graphics card can do), `local_ai` (asks this model) and `local_js` (runs
code in a frame with `allow-scripts` only and a CSP with no network, 30 s at most). They are device asks like
`tara local`'s (`crates/chat/src/device.rs`), answered by the tab that has the chat open (`watchBrowserCalls` in
`stores/workspace-store.ts`); a computer is never offered them and a browser never gets the computer's. The app's chat
and `local_ai` share one loaded model and take turns on it. Gaps: Qwen2 models only and no picking another; no Markdown in replies; the
conversation is not kept; nothing on a browser without WebGPU (most phones, Firefox); no CLI or desktop screen; taraference's other features (background removal, speech, embeddings, Qwen3.5, images) are not in the browser yet, see `docs/taraference-browser.md`.
