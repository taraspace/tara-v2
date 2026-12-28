# Garments

Body measurements in words, or a picture of clothes, become a sewing pattern to print, and the garment worn in 3D with its fit in colours. CPU only.

**The program (`scripts/e2b/garment.mjs`, `tara-garment` in the medium and large sandbox images):** `spec.json` (centimetres) in; out come
`pattern.pdf` (real size on any paper: a5 to a0, letter, legal, tabloid, own size, or `roll`, each piece whole), `drawing.pdf` (one big technical drawing at real size: every piece whole, with its measurements), `pattern.svg`,
`pattern.dxf` (R12, millimetres, layers CUT, SEW, GRAIN, NOTCH, TEXT), `garment.glb`, `report.json` (finished size, room, fit, zip, cloth, pages)
and `wear.js` and `fit.js` for `tara-render3d`. It has no tool of its own: the sandbox guide (`guides.rs`) tells Tara the steps, and the words
that load it are in `kits.rs`. After changing the program, build the images again (`scripts/e2b-templates.ts`).

**How it works:** front and back are drawn from the girths, filled with triangles, sewn at sides and shoulders around a mannequin scaled until
a tape around it reads the person's bust, waist and hip, and dropped (position based, 72 steps a frame; fewer sag like rubber and spoil
the fit). Front and back do not pass through each other. A skirt's waistband is held at the waist. The cloth rests on the body itself: a
gap of 4 mm there added 2.5 cm to every girth and called a good fit tight.

**Sleeves, necks, fabrics (2026-12-29):** one set-in sleeve, cut twice; its cap is made as high as it must be to be 1% longer than the armhole.
It starts as an open tube around the arm and is sewn on with the rest. The neck is round, V or square, of any depth and width. A fabric
(cotton, linen, denim, wool, satin, chiffon) changes weight, how easily it folds and the shine: **estimates, not measured cloth**.

**Outfits, circle skirts, stripes (2026-12-29):** `outfit` is one top and one skirt on one body: each has its own pattern files (`top-pattern.pdf`,
`skirt-pattern.pdf`), one `garment.glb` wears both. They are draped apart, so the top must end near the waist: a longer one is refused.
A skirt's `cut` can be `half-circle` or `circle`: a ring, started as a cone around the waist. `stripes` run around the hem, as a small picture
in the `.glb`; the pattern says in words where to sew them, it does not draw them.

**Real sewing software (2026-12-29, `tara-tailor`, `scripts/e2b/tailor.mjs`):** for trousers, shirts, jackets, hoodies and the rest, the patterns are
FreeSewing's (MIT, 74 designs, 4.10.2) and the cloth is sewn and draped by Blender (GPL-3.0, `bpy` 5.3.1, run as a program, about 1 GB of the medium and
large images). Ours only joins them: it fills in sizes a person did not give (from FreeSewing's nearest standard size, named in `estimated_cm`), says
which edges are sewn (`assembly`), and prints (`tiles.py`, `drape.py`). Nine designs are draped (`DRAPES`: trousers, shirts, T-shirt, sweater, tank, pencil
skirt); every other is a pattern to print only. A drape leaves out collar, cuffs, pockets and waistband, and says so in `left_out`. Tara keeps `tara-garment` for
dresses, circle skirts and outfits. Its skill is `scripts/e2b/SKILL.md`, in the image and printed by `tara-tailor --help`: the short way, where each size goes,
and what to do for each error, so Tara does not read source code or repeat a failing command. Add to it when she gets stuck. Three parts of `tara-garment` are shared: the mannequin, the paper sizes and the 3D view.

**From a picture:** nothing reads the picture but Tara herself. The guide tells her which numbers to read off, to ask for the wearer's own sizes, never to
guess the body or name of somebody in a photo, and to look at the result (`see_video`) beside the picture. It makes a plain garment of
the nearest shape; prints and logos are not copied, and the back is a guess.

**Measured on 2026-12-29 in a real medium sandbox:** 16 s to drape 4,979 points, 27 s for an 8-second 720x960 video, 10 s for one picture.
On Bun the drape took 25 to 27 s, so it runs on Node; Bun is in the images for other work.

**3D view:** Spaces opens any `.glb` (`model-view.tsx`, `lib/spaces/model-page.ts`) in a sandboxed frame that can load the pinned three.js and
nothing else. A material with `extras.plain` gets the "Show fit" button. An artifact cannot hold one: 200 KB a file, and no network.

**Licences (read on 2026-12-28):** Anny, an adjustable body, is Apache 2.0 with CC0 data (not its `smplx` download: non-commercial).
GarmentCode is MIT, but its simulator, a fork of NVIDIA Warp, has unclear terms: not used. Seamly2D is GPL-3.0: copy no code. SMPL needs a paid licence.

**Gaps:** `tara-garment` draws dress, top and skirt only, with no collars, darts, pleats, gathers, straps, facings or zip. `tara-tailor` drapes nine designs, one garment at a time; jackets, hoodies and coats are print only. No layers. No stretch cloth.
A piece does not collide with itself. The body is a simple mannequin. **No pattern has been printed and sewn yet.** A `.glb` is seen by the
Space's owner alone, and the viewer needs the internet for three.js. CLI and desktop have no 3D view: the files can be downloaded.
