---
name: sewing
description: Make a sewing pattern to print and show the garment worn in 3D, with tara-tailor and tara-garment. Read it before the first command, and again when a command fails.
---

# Sewing with tara-tailor

This is all there is to know to use it. Do not read the program's source or FreeSewing's: a run costs less than the reading.

## The short way

1. Pick a design. Worn in 3D: charlie (chinos), titan (plain trousers), teagan (T-shirt), aaron (tank top), sven (sweater), brian (plain long-sleeved top), simon and simone (button shirts), penelope (pencil skirt). `tara-tailor list` has every other one: those are patterns to print, with no 3D. A dress, a circle skirt, or a top with a skirt: use `tara-garment`.
2. Write `spec.json`, in centimetres. Only `design` is required; leave out what the person did not say.

       {"design": "charlie", "name": "Olive chinos", "color": "#6b6b47", "fabric": "cotton", "fit": "women",
        "body": {"height": 170, "waist": 74, "hip": 98}, "measurements": {"inseam": 78}}

3. `tara-tailor spec.json out --paper a4`, one design at a time, waiting up to 180 seconds. The drape alone takes about a minute: silence is not a failure, and starting it twice makes both slower.
4. Read what it printed: `warnings`, `estimated_cm` and `drape`. All of it is in `out/report.json` too.
5. Look at it yourself: `tara-render3d out/wear.js look.mp4 --seconds 6 --fps 4 --draft`, `save_sandbox_file` it, then `see_video` (the "video" kit). Say it looks right only when you have seen it; if you have not, say the numbers were fine and you did not look.
6. Save `out/pattern.pdf`, `out/drawing.pdf` and `out/garment.glb`, named after the garment. Each gets its own card in the chat, and the `.glb` card opens in 3D: do not call `open_app` for them (the Pictures app does not show files from Spaces). Tell the person which sizes were estimated and what the 3D leaves out (`left_out`).

## Where each size goes

- `body` takes only height, bust, waist, hip, shoulder, arm. Everything else goes in `measurements`, by FreeSewing's names.
- Trousers: `measurements.inseam` sets the length of the leg. Nothing to work out. `waistToFloor`, if you give it, wins over it.
- `options` are what `tara-tailor show charlie` prints, in the unit it prints: `"lengthBonus": 5` is 5%.

## When something goes wrong

| It says | Do this |
|---|---|
| `... is not known` | A misspelt name, or a size in the wrong place. The message lists the right ones. |
| `... must be A to B cm` | Millimetres or inches were given. Use centimetres. If it is really that size, ask the person to measure again. |
| `options.X must be A to B` | Take the nearest value allowed, and say so. |
| `FreeSewing could not draw this` | Take `options` out and run again. If it draws, put them back one at a time. |
| `a pattern to print only` | Not an error. Give the pattern, and say there is no 3D of this design. |
| `the drape did not settle well` | The pattern is still good. Run once more without `options`. If it says it again, show the 3D as a rough look and say so. |
| The command ran out of time | Run `tara-tailor spec.json out --paper a4 --pattern-only` (seconds) and give the pattern first. Then the drape once more, alone. |
| `tara-tailor: not found` | The machine is small. Start a medium one. |

The same command with the same spec gives the same answer: change something, or stop. After two failed tries give what works, which is nearly always the pattern, and say plainly what did not.

Do not use `--draft` for the person: trousers come out twisted.
