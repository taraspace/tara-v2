# Garments, a first test

Replaced on 2026-12-29 by `scripts/e2b/garment.mjs`; see `docs/areas/garments.md`. Kept for its notes.

Flat pattern pieces are sewn and draped on a body with the CPU only. Not part of the product, and nothing calls it.
Copy the folder outside the repo, then: `bun add delaunator`, `node sew.mjs dress 1` (name, size factor), `tara-render3d scene.js dress.mp4 --seconds 8`.

Measured on 2026-12-28 on a laptop: about 16 s for 5,195 points. A dress of 84.7 cm on a hip of 95.2 cm stretched 11.8% (12.4% by arithmetic).
Not there: cloth touching itself, sleeves, darts, grading, real fabric values, a real body (Anny, Apache 2.0 with CC0 data, is the candidate).
Do not use the simulator of GarmentCode (its fork of Warp has unclear terms); GarmentCode itself is MIT.
