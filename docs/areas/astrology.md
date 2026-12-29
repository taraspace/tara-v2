# Astrology

`/v1/apps/astrology` (`crates/astrology`); signed in, or a Gateway key. Code works charts out, Tara only explains them: models get
them wrong. Four actions, all free, read-only and offline: `astrology_burmese` (Myanmar date, weekday sign, Mahabote house),
`astrology_days` (up to 62 days of the almanac), `astrology_chart` (Vedic: Lahiri, whole-sign houses, Vimshottari periods; or
Western: Placidus, aspects) and `astrology_match` (ashtakoota, 36 points). No table and no log: a birth is read, answered and
forgotten. In Orbit it is the plain actions screen (`ACTION_APPS`).

**Where the numbers come from**
- Myanmar calendar: ported from mmcal (MIT; its notice is in `burmese.rs` and must stay). A test holds every day from 1753 to 2100
  to mmcal's JavaScript. Its C++ reads era tables after they are gone and is wrong on some old dates when optimised: do not compare with it.
- Planets: XALEN 0.7.0 (Apache-2.0), young, so pinned exactly. `tests/horizons.rs` holds it to NASA's JPL Horizons (3.5 arcseconds at
  worst). Take a new version only when that passes, and move the sandbox's version in `guides.rs` with it.
- XALEN's `vimshottari_dasha` squeezes the sub-periods of the first period into what is left of it: we use the full cycle instead.

**Rules:** an unknown birth time leaves out the rising sign, houses and life periods, never a guess. The guide tells Tara it is
tradition, and not to foretell death, illness, lottery numbers or investments. Rarer techniques run in a sandbox (`pip install xalen`).

**Gaps:** the full seven-house Mahabote square (sources disagree; needs a Burmese astrologer or a trusted book), Thai astrology,
saved family births, and a screen of its own. The day is counted from midnight, though some astrologers count from sunrise.
Marriage matching is XALEN's and is not checked against another calculator. The sandbox route has not been tried on a real sandbox.
