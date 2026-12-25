# Image tools: 2026-12-26

How well Tara's picture tools let a chat model do an editor's work. It measures **the tools, not the model**: the model is the
same on both sides, and only the core (its tools and what they tell the model) changes.

## What ran

- `scripts/image-bench`: 20 jobs written the way a thumbnail artist, a photo editor, a brand designer, a shop owner or someone on
  a phone asks for them. Each is checked by reading what is left: the saved design, the files, the pixels that should not have changed.
- **Before:** `origin/main` at 3b0e5af. **After:** the tools of this change.
- **Model:** `nexus-auto` (real, and billed). **Picture models: stand-ins** on this machine that always do the same plain thing, so
  luck and picture prices are left out. Real Gemini and Stability results were not measured.
- A throwaway Postgres and Redis on this machine. Nothing touched production or its gateway.

## Results

| | Before | After |
|---|---|---|
| Jobs done | 9 of 18 | 19 of 20 |

| Job | Before | Calls | After | Calls |
|---|---|---|---|---|
| Thumbnail from one selfie | no, never cut out | 53 | yes | 5 |
| Cut out only my photo in the design | no | 47 | yes | 2 |
| New title, then a JPG | yes | 3 | yes | 3 |
| Words behind the person | not run | | yes | 7 |
| A second version to A/B test | yes | 2 | yes | 3 |
| Remove a thing from a photo | yes | 5 | yes | 3 |
| Rescue a dark photo | yes | 7 | yes | 8 |
| Restore a cracked old photo | repaired, too many calls | 19 | repaired, too many calls | 25 |
| Crop for Instagram 4:5 | yes | 3 | yes | 3 |
| Change the shirt colour | no, drew the person again | 58 | yes | 1 |
| Extend to a 16:9 banner | no, drew the scene again | 4 | yes | 1 |
| Sale post with the company's logo | no, not the real logo | 4 | yes | 15 |
| Product ad from the asset library | no | 67 | yes | 9 |
| Keep our logo for next time | no such tool | 39 | yes | 4 |
| Asks for an asset that is not there | yes | 12 | yes | 9 |
| Post to story size | yes | 4 | yes | 2 |
| A sticker with no background | yes | 2 | yes | 3 |
| AI backdrop behind everything | no, told the person to do it | 6 | yes | 8 |
| Three product photos, three cut-outs | not run | | yes | 9 |
| Change my mind (undo) | yes | 4 | yes | 3 |

## Read these numbers with care

- **One run a job**, and a model does not answer the same way twice. A difference of a few calls means nothing.
- "After" is the newest run of each job, not one run of all 20: 12 are from the first build, 5 from the second and 3 from the third,
  each made after fixing what the one before showed. The finished code has not been run on all 20.
- Two "before" jobs were cut off when the run was stopped.
- Some checks were corrected after looking at the pictures: they had asked for an AI call where a free edit gave the same result, and
  at first missed photos that had been drawn again from shapes. The table is by the corrected checks.
- The test photos are flat drawings. Hair, shadows and real faces are harder.

## What it found, now fixed

- A cut-out keeps its old colours under what is see-through, and Tara was shown those: she saw no change and paid to cut again.
- A leftover patch (the gap in a handle) could only be tried again with AI. `clear` removes it, exactly and free.
- `list_assets` named a picture `space/file`, which `edit_image` did not take.
- A backdrop took two calls, and was on top of everything in between: `generate_image` has `behind`.
- Files saved at the same moment each made their own "Sandbox files" Space.

Still open: restoring a cracked photo takes too many passes; when sandboxes are off Tara looks for one anyway.

## Run it

`bun scripts/image-bench/run.ts <core program> <name> [job,job]`. **It spends real money** at the chat model's provider: all 20 jobs
took 9 to 14 million tokens. It stops at `BENCH_MAX_TOKENS` (3 million if left out). Use a key of its own, not production's.
