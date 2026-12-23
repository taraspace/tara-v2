# Photo restoration and the compare loop: plan

Status: plan, written 2026-12-24. No code changes are included in this document.

## Current state

Built and passing targeted checks:

- **Deterministic restoration steps** in `crates/pentool/src/photo.rs`:
  - `denoise`, `despeckle`, `clarity`, `tint`
  - `descratch`: finds thin bright scratches/cracks above the local tone and inpaints them
  - `stroke` brushes: `clone`, `heal`, `patch`, `inpaint`, `smudge`, `dodge`, `burn`, `blur`, `sharpen`, `saturate`, `desaturate`, `paint`
  - points and radius are fractions of the picture; strokes are repeatable and deterministic
- **`compare_picture`** in the core:
  - compares two Spaces files as `side-by-side`, `split` or `difference`
  - returns brightness/contrast/sharpness/bright-share/changed metrics
  - attaches the comparison PNG to Tara's next model step as an image
  - can optionally save the comparison PNG in the Space
- **Restoration loop instructions** in Tara's brief:
  - work in passes, never overwrite the original
  - save the result as a new file
  - call `compare_picture` after a pass and inspect the attached image
  - fix only what still remains
  - at most 4-6 passes, stop when nothing meaningful remains
- **Design fixes already in the working tree:**
  - design and Images editor tools pinned
  - operation `op` accepted as an alias for `type`
  - missing ids auto-generated for new design objects
  - clearer design guide and quality rules
  - session-scoped `load_tools` / `unload_tools` with history cleanup

## Goal

Let Tara restore old or damaged photos in a safe loop:

1. inspect the original
2. apply a focused restoration pass
3. compare before and after visually and numerically
4. fix only the remaining defects
5. stop at a sensible limit
6. keep the original untouched and save the result as a new file

## Plan

### 1. Validate the full loop on the old photo

- Use the original old photo and a restored copy stored in Spaces.
- Run a complete restoration sequence:
  1. tone and colour cast: `levels`, `curves`, `temperature`, `color`, `grayscale`/`tint`
  2. thin scratches: `descratch`
  3. thick cracks and missing strips: `stroke` with `heal` / `patch` / `clone`
  4. painted thin cracks: `stroke` with `inpaint`
  5. local shading: `dodge`, `burn`, `smudge`
  6. finish: `denoise`, `despeckle`, `clarity`, light `sharpen`, light `vignette`
- Call `compare_picture` after each pass and inspect the attached image.
- Stop when the comparison shows no new meaningful improvement.
- Save each pass as a new file; never overwrite the original.

### 2. Tune restoration quality from real results

- `descratch`: test threshold and radius on the actual cracks; avoid catching hair highlights, eyes or teeth.
- `inpaint`: tune diffusion fill for thin cracks; check radius and iteration count.
- `patch` / `heal`: check skin and hair seams; tune colour matching and feathering.
- Add a protection rule so face/eye regions are not aggressively smoothed or sharpened.
- Add a regression test on a small damaged fixture image.

### 3. Close the editor and Spaces gap

- `compare_picture` currently reads two files from Spaces.
- Add a clean path for the open Images editor:
  - before snapshot + current picture -> comparison
  - without requiring the person to save both files first
- Make sure the person can see the comparison in the editor as well as Tara seeing it in chat.

### 4. Add editor UI parity

- The new brushes currently run in the core when Tara sends steps.
- Add interactive browser editor controls for:
  - `clone`, `heal`, `patch`, `inpaint`
  - `smudge`, `dodge`, `burn`
  - `blur`, `sharpen`, `saturate`, `desaturate`, `paint`
- Keep the same step shapes so the editor and Tara produce identical results.

### 5. Add loop guardrails and evaluation

- Enforce a hard pass cap in code, not only in the prompt.
- Stop early if `compare_picture` shows `changedPercent` below a threshold.
- Track and report:
  - number of passes
  - model steps
  - image tokens
  - credit spent
  - whether the result improved
- Add tests:
  - no duplicate comparison attachments on retry
  - comparison image is hidden from chat history after the reply
  - original file is never modified
  - comparison image is attached exactly once per call

### 6. Ship

- Run the full check:
  - Rust fmt, clippy, tests
  - web typecheck, lint, tests, build
  - engine checks if touched
- Review the whole diff.
- Commit on the working branch.
- Push and open a PR when asked.
- Merge and deploy only when the person says yes.

## Risks and open questions

- Diffusion `inpaint` is deterministic and cheap, but large tears may look blurry; `patch` / `clone` should handle those.
- `descratch` may catch bright hair or teeth; threshold tuning and face protection matter.
- Comparison images add image tokens to the next model step; the loop needs a pass cap and token awareness.
- The current compare tool needs both pictures in Spaces; the editor path needs a bridge.
- AI face restoration or colourisation is intentionally not part of this loop; it can invent details and spends credit.
