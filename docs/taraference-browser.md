# Taraference in the browser: what is left

Written 2026-12-13. Taraference (`taraference/`) has more features than its browser build runs. The browser build is
`taraference/crates/web`, and the Orbit app On-device AI uses it (see AGENTS.md). This page lists each feature, where
it stands, and what bringing it to the browser would take. Nothing here is started.

## Each feature

| Feature | In the browser | What it would take |
|---|---|---|
| Chat with Qwen2/Qwen2.5 (GGUF) | **Yes**: On-device AI, Qwen2.5 0.5B Q8_0 | Done. Limits: context 2048, Qwen2 dense only. |
| Background removal, BiRefNet Lite (`crates/background-removal`, 115 MB) | No | **Least work.** `wgpu_birefnet.rs` already runs it on Burn's wgpu backend, which also runs on WebGPU in wasm. It needs async loading, weights from bytes instead of a path, and a wasm entry in `crates/web` (or its own crate). Check the model's licence first. |
| Burmese text-to-speech, F5-Myanmar-TTS v2 (`crates/tts`, `wgpu_f5.rs`) | No | Also on Burn wgpu. The model and its pipeline (Vocos vocoder, text normalising) are bigger. **CC BY-NC 4.0**: free in Tara only, never sold or behind credit. |
| Text embeddings, Qwen3-Embedding-4B | No | The wgpu engine has no embeddings and no Qwen3 (per-head q/k norm, no qkv bias). The 4B model (about 2.5 GB) is too heavy for most browsers, so use Qwen3-Embedding-0.6B in the browser. Qwen3 support would also let the chat use small Qwen3 models. |
| Chat with Qwen3.5 (hybrid attention, DeltaNet) | No | Not in the wgpu engine at all; new WGSL kernels. Large. |
| Image generation, SDXS-512 (`crates/imagegen`) | No | ONNX Runtime only, with no Rust GPU path. Either port to Burn or add onnxruntime-web (a new library). Large. |
| Burmese speech-to-text, myanmar_asr (`tts/src/asr.rs`) | No | ONNX Runtime only (Apache 2.0). Same choice as image generation. |
| MMS-TTS Burmese (`tts/src/mms.rs`) | No | ONNX Runtime only. CC BY-NC 4.0. |
| API server, model downloader, bench, doctor | Not needed | These are for a computer; in the browser the app does the download. |

## Order when we do it

1. Background removal: its own Orbit app, or a button in Pictures.
2. Qwen3 in the wgpu engine, then embeddings with Qwen3-Embedding-0.6B (and small Qwen3 chat).
3. Burmese text-to-speech (free only).
4. Qwen3.5 chat and image generation, each its own project.

For each: run it natively with the wgpu engine on a real GPU first, then build it for wasm, then make the Orbit
screen. The wasm stays a prebuilt file in `apps/web/public/taraference/`, never built in CI. Each model is downloaded
by the browser from its own pinned source, never served or stored by Tara.

## Tara using the browser

Tara in chat can already call this browser when the person turns it on in On-device AI: `local_gpu`, `local_ai`
(this model) and `local_js` (a sandbox with no network). Each feature above that reaches the browser can become one more
such tool (for example `local_cutout` for background removal), added to `BROWSER` in `crates/chat/src/device.rs` and
run in `apps/web/lib/taraference/tools.ts`.
