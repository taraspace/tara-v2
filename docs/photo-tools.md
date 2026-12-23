# Photo restoration and more tools for Tara (ideas, not built)

> **Out of date about pentool (2026-12-23).** The program and its RAW and paint features are gone. Exact edits are now
> `crates/pentool/src/photo.rs`, inside the core; its steps are listed in `docs/areas/images.md`. Built since: denoise,
> despeckle, clarity, tint, and deterministic `stroke` brushes (clone, heal, smudge, dodge, burn, blur, sharpen,
> saturate, desaturate, paint) that Tara and `/v1/images/pen` can call. Still ideas: auto damage masks, AI face/colour
> restoration, editor brush UI parity, and automatic analysis/histogram tools.

Status: a plan, written 2026-12-19. **Nothing here exists yet** unless it is marked "today". It builds on what is
already in the repo: pentool (`pentool/`, run by `crates/design/src/photo.rs` and `run.rs`), the browser editor
(`apps/web/lib/images/editor.ts`), the Gateway's image routes (`/v1/images/edit`) and Tara's tools. Facts about
pentool are from its own docs in `pentool/docs/` (`image-workflow.md`, `photography-v1.md`, `raster-paint-v1.md`);
facts about outside models (Stability, Gemini) are from memory and **unchecked**. Measure before promising anything.

## 1. What we have today

| Piece | What it does | Who can use it |
| --- | --- | --- |
| `edit_photo` (pentool, no model) | crop, rotate, brightness, hue, blur, sharpen, grayscale, text; fixed list, ranges checked; same steps give same bytes | Tara (`edit_picture_file`), programs (`/v1/images/pen`) |
| Browser editor | brush, eraser, select, crop, extend, adjust, sharpen, shrink, shapes, layers; all in the browser | the person only |
| AI edits (`/v1/images/edit`) | prompt edit, inpaint, erase, replace, recolor, sketch, outpaint, background, upscale | the person (Tara only opens the screen with words filled in) |
| `.pen` designs | vector shapes live with Tara | both |

Tara can now turn the editor's photo controls herself (`adjust_picture`, see `docs/areas/images.md`). Gap that matters for
restoration: she sees the open photo only when the person sends it with a message.

## 2. What pentool can do that we do not use yet

From its docs (verify against the version in `PENTOOL_BIN` before building on any of it):

- **Image operation stack** (`image op`): `levels` (black, white, gamma), `curves`, `hue-saturation`,
  `brightness-contrast`, `blur`, `sharpen`, `grayscale`, `resize`, `crop`, `rotate` (90s only). We expose only a
  subset. `levels` and `curves` are the real tools for faded prints.
- **`image analyze`**: dominant colours, alpha share and a focal point, read-only. Useful as Tara's eyes without
  sending the picture to a model.
- **Photography engine** (`photo` nodes, v7): RAW and photo development, auto white balance, auto tone, auto
  upright, local masks, merges, variants and recipes, deterministic 16-bit output. Large and not exposed at all.
- **Raster paint layers** (`raster`): editable pixels in tiles, brushes with a replayable journal, selections. Could
  hold retouch strokes Tara makes and the person can undo.
- **Colour and print profiles**, mockups, export to PNG, SVG, PDF.
- **Limits**: 8-bit sRGB, no denoise, no inpaint, no face tools, no AI. Anything "smart" must come from a model.

## 3. Restoration, split by how it is done

Three kinds of tool, because each has a different cost and trust level.

### A. Free and exact (pentool, runs on our server, no credit)

These are the cheap, repeatable steps Tara can chain without asking.

1. **Auto levels**: read the picture's brightest and darkest values, set `levels` black and white points. Fixes
   faded and washed-out scans. Needs a histogram read; `image analyze` gives colours but not a histogram, so this
   is either a small addition in `crates/design` (decode, count, compute) or done in the browser.
2. **Auto white balance and colour cast removal**: grey-world or highlight estimate, then `curves` per channel
   (pentool `curves` may be per-channel; check).
3. **Fade fix**: contrast plus saturation lift in one named preset ("restore faded colour").
4. **Sepia and tint removal / toning**: hue-saturation presets.
5. **Straighten and crop**: detect the scan border or horizon, rotate by a small angle (pentool `rotate` takes only
   90s, so small angles need either its photo engine's upright or a browser step).
6. **Sharpen by amount**: already there, but give Tara named strengths.
7. **Contact sheet and before/after**: compose original and result side by side as a `.pen` and export.

Each becomes one named preset in `photo.rs` (a list of the existing checked steps), so no new trust surface: the
steps and ranges stay fixed, only the recipe is new.

### B. Browser tools Tara can drive (free, picture never leaves the person's computer)

Same idea as `place_picture`: Tara calls a tool, the open editor runs it on its canvas.

- `editor_adjust` (brightness, contrast, saturation, hue, blur, sharpen), `editor_crop`, `editor_shrink`,
  `editor_rotate`, `editor_extend`, `editor_select` (a box), `editor_undo`.
- `editor_look`: send Tara a small preview (for example 512 px, JPEG) **only when she asks and the person allows
  it**, so a vision model can judge "too dark, yellow cast". Today she never sees the picture, and that rule exists
  for privacy and for context size; it stays the default and this is an explicit opt-in per call.
- `editor_histogram`: numbers only (256 bins per channel) so she can decide without seeing the picture. This is the
  cheap way to give her useful eyes.

### C. AI tools on credit (Gateway, asks first when spending)

Stability on Bedrock and Gemini are already wired for edits. Restoration-shaped uses of them:

1. **Scratch and tear repair**: person paints the damage (a mask), `inpaint` fills it. Exists as `inpaint`/`erase`;
   what is missing is a **damage detector** that proposes the mask (see section 4).
2. **Upscale**: exists. Needs the Shrink fit (done) and, in the future, a tiled upscale for big scans so the 1 MP
   input limit does not apply (cut into overlapping tiles, upscale each, blend). Unverified: the real limit; the
   raw provider reason is now shown to find out.
3. **Colourise** black-and-white photos: Gemini prompt edit ("colourise naturally, keep faces unchanged"). Quality
   and faithfulness are unmeasured; always show before/after and keep the original.
4. **Face restore**: a dedicated face-restoration model through the Gateway or `taraference`. Not available today.
5. **Remove stains, folds, dust**: inpaint with an auto mask from section 4.
6. **Background**: exists.

Rules for every AI restoration tool: the original is never overwritten (result is a new layer or file); the result
shows beside the original; the price is shown before the run; a failed run is refunded (already true for edits).
Restoration invents detail, so label results "restored by AI", especially for family and historical photos.

## 4. Eyes for Tara: analysis without a model

Cheap measurements Tara can read as numbers, so she can plan before spending credit:

- histogram and clipping share (shadows, highlights), average colour cast, sharpness score (variance of a
  Laplacian), noise estimate, dominant colours (pentool `image analyze` today), border detection, resolution and
  megapixels, estimated damage share.
- A **damage mask proposal**: thin bright or dark lines and isolated specks (morphological filtering) written as a
  mask the person can accept or edit. Classical code, no model, can run in Rust (`crates/design`) or the browser.
  Quality unknown until tried on real scans.

These return numbers and masks, never the picture, so they fit the current privacy rules.

## 5. Tool list (proposed names)

Free, server (pentool recipes in `crates/design/src/photo.rs`):
`photo_analyze`, `photo_auto_fix` (levels, white balance, contrast), `photo_restore_faded`, `photo_tone`
(black and white, sepia, tint), `photo_levels`, `photo_curves`, `photo_before_after`.

Free, browser (device asks like `place_picture`): `editor_adjust`, `editor_crop`, `editor_shrink`, `editor_rotate`,
`editor_extend`, `editor_select`, `editor_undo`, `editor_histogram`, `editor_look` (opt in).

Credit, Gateway (ask first, price shown): `restore_scratches`, `restore_upscale`, `restore_colourise`,
`restore_face` (needs a model), `restore_batch` (an album; one approval, a spending cap, results in a Space).

Each tool follows the App contract: declared once in the manifest, `ask_first` where it spends, a `show` so the
Images app opens on the result.

## 6. Order to build it

1. **Presets in `photo.rs`**: auto fix, faded, tone, levels, curves, before/after. Smallest change, no new risk,
   all free, testable with the real pentool when `PENTOOL_BIN` is set.
2. **`editor_histogram` and `editor_adjust`/`editor_crop`/`editor_shrink`**: lets Tara actually "do adjustments
   and stuff" on the open picture, answering the question this plan came from.
3. **Damage mask proposal** (classical), then wire it to the existing `inpaint`.
4. **`editor_look`** with a per-call yes.
5. **Tiled upscale** and **colourise** once the real limits and quality are measured on real photos.
6. **Batch albums** last: needs spending caps (the sandbox key's cap is the pattern) and a Space to write results.

## 7. Open questions

- Which pentool version does `PENTOOL_BIN` point at, and does it have per-channel `curves` and the `photo` engine?
- Is a histogram worth adding to pentool itself (so every client gets it) or only to the browser editor?
- Which model does face restoration, and can it run on our own GPU through `taraference` (cheaper) or only on a
  provider (credit)?
- Do we keep the original and the result both in the person's Space by default? (Storage quota counts them.)
- Licences: pentool is open source (its own repo); Stability and Gemini terms for restoring other people's photos
  are unread.

## 8. Not claimed

No tool above has been built, run on a real photograph, or priced. Quality of AI restoration, the upscaler's real
limits, and the damage detector are all unmeasured. Treat section 3's AI items as hypotheses until a test on a
dozen real scans says otherwise.
