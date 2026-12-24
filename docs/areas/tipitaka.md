# Tipiṭaka

`/v1/apps/tipitaka` (`crates/tipitaka`); signed in, or a Gateway key. The Pali canon with its commentaries, to read,
search and study. Actions `books`, `read` (40 paragraphs a page), `search`; Tara has the same as `tipitaka_books`,
`tipitaka_read`, `tipitaka_search`. The screen is the Orbit app `tipitaka` (`apps/web/components/panel/tipitaka-app.tsx`):
shelves, a reading page, search, Roman, Myanmar or Thai letters, and **Ask Tara** (the open passage goes with the next
message).

- **Its own database:** `TIPITAKA_DATABASE_URL` (a serverless Postgres), tables `section` and `para`, read only. The core
  connects on first use. Off without the address: no tools, and the app says it is not set up.
- **Loading:** `TIPITAKA_DATABASE_URL=… bun crates/tipitaka/data/build.ts <checkout>`, where the checkout is
  tipitaka.org's XML (`romn`, `mymr`, `thai`, `tipitaka.org/<script>`). It drops and remakes its two tables, so run it
  only against this database; needs `psql`. Loaded from commit `bb88045` of `aungkomyint222/tipitaka-xml`: 2,975 tree
  entries, 522,708 paragraphs, about 590 MB. Not run on deploy.
- **Search, two ways** (words is the default; the screen and Tara have both): `words` is Pali in Roman, Myanmar or Thai letters (converted to Roman), marks optional, in every collection,
  every word in one paragraph, each also matching longer forms. `meaning` is a question in any language, in the root
  texts (Mūla) only: `data/embed.ts` saves Gemini vectors (`gemini-embedding-2`, 768) of chunks in table `chunk`
  (pgvector `halfvec`, exact scan), and the core asks Gemini for the question's (`GOOGLE_API_KEY`). The platform pays;
  nobody is charged, and nothing about the asker is sent. Run `embed.ts` after `build.ts`, which drops the table.
  All 28,999 chunks are saved; of 26 test questions over the whole Mūla, 22 had the expected passage in the top five. No rate limit
  of its own.
- **Scripts:** `src/script.rs` writes Pali between Roman, Myanmar and Thai by rule (action `convert`, tool `pali_convert`).
  On every hundredth paragraph, words match the texts 100% (Thai both ways, Myanmar to Roman) and 99.94% to Myanmar.
- **Terms:** the texts are the Vipassana Research Institute's, "freely available for non-commericial use" with credit.
  Tara Space sells credit: **written permission has not been asked for yet.** Do not charge for the app.
- **Gaps:** three tree entries have no heading of their own and sit in the section before; one book in the tree
  (`e0814n`) has no file upstream; editors' notes on variant readings are left out; no translations (Tara's are her
  own); no bookmarks or notes; no CLI or desktop screen (the actions work there).
  The screen has not been tried in a window.
