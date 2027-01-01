# Myanmar: Yangon buses and a small library

`/v1/apps/myanmar` (`crates/myanmar`); signed in, or a Gateway key. Free, read only, nothing about a person. Actions and
Tara's tools: `route` (`yangon_bus_route`), `stops` (`yangon_bus_stops`), `line` (`yangon_bus_line`), `library`
(`myanmar_library`). The screen is the Orbit app `myanmar` (`apps/web/components/panel/myanmar-app.tsx`,
`lib/myanmar/client.ts`): Route, Stops, Bus, Library.

- **Source:** the public "Burma Project Ideas API" (`burma-project-ideas.vercel.app`, source at
  `sannlynnhtun-coding/burma-project-ideas-api-with-nestjs`). **Permission:** Tara's owner said on
  2027-01-01 that we have it and that the project is open source. The repository itself still had no licence file that day, `package.json` said
  `UNLICENSED`, and it does not say where the bus data is from. So it is only read live and kept in memory for a day, and **none of it goes in
  this repository, a fixture or a database** until a licence there says it may. The word list (WTFPL) and the prayers taken from PhayarSar (MIT)
  have a licence of their own.
- **Reading it:** the five bus files (`/ybs/*.json`, 2.7 MB, at most once a day) are read whole and the routes worked out here, so what
  a person asks is never sent to the site. 15 s timeout, 30 s rest after a failure, and the old copy stays in use while the
  site is down. A core that has just started while the site is down has nothing and says so. `MYANMAR_DATA_URL` is
  another address with the same files.
- **What the bus data has:** 138 bus numbers (145 with their A and B), 285 one-way lines, 3,094 stops with coordinates and
  order, 45 townships, 153 shops for the YPS card. **No fares, times, live buses or English stop names.** Its files last
  changed on 2026-11-20, which says nothing of when a route was checked on the road; every answer and the screen say so.
- **Its mistakes:** in 15 places a line names a stop across town with the same name as one on its way ("Emergency
  department" in Insein, not downtown); `correct` in `bus.rs` takes the one on the way and the line says so. 27 jumps of over
  5 km are left, some real (Kawhmu, Kungyangon) and some surely not (buses 111 and 123): a journey over one gets `check` and
  comes last. Buses 9, 47, 49, 56, 57 and 58 have a way with one stop only.
- **Names (`names.rs`):** stops are in Burmese only. An English spelling is compared by sound (`sound`, then `key`: voiced and
  unvoiced are one, vowels are five), a Burmese one by letters and sound, so misspellings work. `sounds_like` is made by rule
  and is no official name. Stops of one name within 500 m are one place. A name that fits places far apart gives `choose`
  and never a guess; a weak match gives `not_found` with the closest names. The airport has no stop, and is refused by name.
- **Routes (`bus.rs`):** one bus, or two with one change, walking up to 300 m (800 m from a point or a landmark). Ranked by
  stops, a change costing 12. Buses that do the same trip are one option (`or_bus`).
- **Library:** 870 proverbs, 60 recipes, 38 farming guides, 12 months with festivals, prayers, public holidays 2024 to 2027.
  All in Burmese. Left out on purpose: fortune telling and dreams (`astrology` has its own), food said to be harmful
  together (health claims with no source), artists' pictures, and scanned books.
- **Gaps:** no map; no "near me" (the site's own policy turns geolocation off, `next.config.ts`); no journey with two
  changes; Zawgyi text is not understood; holidays are volunteers' and not checked; the CLI and desktop have the actions but
  no screen.
- **Try it on the real data:** `MYANMAR_LIVE=1 MYANMAR_ASK='yangon_bus_route {"from":"Hledan","to":"Sule"}' cargo test -p
  tara-myanmar --test live -- --nocapture`. Other tests use a made-up network and no internet.
