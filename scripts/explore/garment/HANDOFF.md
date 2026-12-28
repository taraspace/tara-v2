# Handoff: 3D in Tara, and the Garments test (2026-12-29)

Read `AGENTS.md` and `RULE.md` first. Branch: `explore/garments`, local only, not pushed. It holds this folder and nothing else.

## 1. 3D video: finished and live (PR #190)

- Tara writes a three.js scene and `tara-render3d` draws it to MP4 or PNG in an E2B sandbox, with no graphics card.
- Code: `scripts/e2b/render3d.mjs`, `scripts/e2b-templates.ts` (images `tara-medium`, `tara-large`), the 3D guide in
  `services/core/src/guides.rs`, tests in `services/core/tests/tool_use.rs`, notes in `docs/areas/video.md`.
- Measured: a 20-second 720p wave took 22 s on medium and 16 s on large.
- Not tested: Tara doing the whole job by herself in a real chat.

## 2. Garments: a test only, nothing in the product calls it

- `sew.mjs`: a flat pattern (front and back) becomes triangles, is sewn at sides and shoulders, and drapes on a dummy body.
  It writes `<name>.data.js` for the video and `<name>.svg`, the pattern in real mm with a 10 mm seam allowance.
- `scene.js`: draws it. `heat = true` colours the cloth by stretch. It reads `dress.data.js`.
- How to run it: `README.md` here.
- Measured on the laptop, not in a sandbox: 13 to 16 s to sew 5,195 points, 25 s for an 8-second 720x960 video.
- Fit: a dress of 84.7 cm on a hip of 95.2 cm stretched 11.7% (12.4% by arithmetic); a loose one 0.4%.
- 72 steps a frame matter: with 24 the cloth sagged like rubber and the fit colours were wrong. 144 changed the loose dress's
  middle stretch from 0.4% to 0.23%, so the last bit of sag is still there.

Missing: cloth touching itself, sleeves, trousers, collars, darts, sizes, real fabric values, a real body, any way to type in
measurements (they are numbers inside `sew.mjs`). The SVG has not been printed or sewn.

## 3. Licences (read at the source on 2026-12-28)

- Anny, an adjustable body: code Apache 2.0, MakeHuman data CC0. Do not use its optional `smplx` download: non-commercial.
- GarmentCode, patterns from code: MIT. Its simulator, a fork of NVIDIA Warp, has unclear terms: not used.
- Seamly2D is GPL-3.0: do not copy its code. SMPL needs a paid licence for commercial use, by what a search found.

## 4. Suggested, not decided by the owner

- A "Garments" app inside Tara: measurements in words, then pattern, 3D view and fit colours, then "make it longer".
- Open question: people sewing real clothes first (suggested), or people making 3D pictures and videos.
- Next steps: measurements as input, then run it in a sandbox and time it, then Anny as the body, then sleeves and self-contact.

## 5. Take care

- `feat/colab-connector` belongs to another agent and changes chat, connector and sandbox code.
- Untracked files in the main folder are the owner's; leave them out of commits: `.claude/launch.json`, `.tmp-dev/`,
  `github-health-thread.html`, `packages/persona/`, `x-post-visualizer.html`.
- Every push costs money: push or merge only when the owner asks.
