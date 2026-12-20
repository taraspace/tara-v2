# Brain search: find anything a person has said, and show where

Status: **design only, nothing built.** This is the method for a later change to Brain (`docs/brain.md`). Read that first.

## The goal

A person types a word, a phrase or a half-remembered idea, and Brain finds every place they said it to Tara, across all their chats, and **highlights it**: on the map (which chats light up), in the timeline (which message), and in the text (which words).

"Said" means what the person wrote to Tara (user messages). Tara's replies and tool results are searchable only when the person turns that on, because they are Tara's words, not the person's. Sound is never kept (Interpreter, Gather), so there is nothing spoken to search; only text.

## The one rule that changes

Today Brain "holds names, times and counts, never message text" (`crates/brain/src/lib.rs`). Search needs the person's own words. So:

1. **Only the owner searches their own words.** Someone else's chat is a 404, same as today. No team or shared search reads message text until the separate, explicit grant in `docs/brain.md` ("share the shape, not the words") exists.
2. **Signed-in session only.** API keys are refused for text search at first (like the vault). Tara may call `brain_search` for the person in chat (their own words, returned to their own reply), and it never asks first, since nothing changes.
3. **Text is never logged.** Not the query, not the snippets, not the hits. The audit log gets request id and outcome only.
4. **What comes back is data, not instructions.** A found message may contain anything the person once pasted; Tara reads it as quoted material.
5. **Secrets.** Messages hold `{{secret.NAME}}` names, not values, but people paste keys. Snippets pass through the same redaction the vault applies to tool results (`ChatTools::redact`) before they reach a model. Screens show the person their own text as stored.
6. **Archived chats are skipped** unless the person asks to include them. Nothing is deleted.

## What is searched

`core.message.body` is a message as the model reads it (jsonb). The index takes only messages from the person (`role: user`), the text parts only, with every `tara_` field dropped (they are removed before a model sees history too). Pictures are skipped. A file the composer inlined as a fenced block is text in the message, so it is searched, but it is marked `file` and ranked below the person's own sentences. Attachment lines (`[Attached file: NAME ...]`) match by file name.

## Method: three layers, cheapest first

A query goes through all three and the results are merged. Each hit says which layer found it, because that decides how it is highlighted.

**1. Exact and substring (the must-have).** The thing a person remembers is often a word they typed. Postgres full text search with the `simple` configuration (no stemming, no stop words, so Thai, Burmese and code identifiers are not mangled) plus a trigram index (`pg_trgm`) for substrings, typos and languages with no spaces between words. Thai and Burmese do not split on spaces, so trigrams carry them; word search alone would miss them. Check `pg_trgm` exists on the production Postgres image before relying on it; if not, fall back to `ILIKE` on a bounded set.

**2. Meaning (paraphrase).** "That thing about the bakery's prices" finds a message that never said "prices". Reuse what Brain already has: `titan-embed-text-v2` at 256 numbers through Gateway on the person's credit, stored as `real[]` and compared by cosine in the core over one person's rows, so no database extension. Embed per message (long ones cut into chunks of about 800 characters), not per chat; the existing per-chat embedding is too coarse to point at a sentence. Only messages over a few words are embedded. A person with tens of thousands of messages still compares in milliseconds; past about 200,000 vectors this needs pgvector or an approximate index, and that is a deliberate later decision.

**3. Ask Tara (optional, last).** If the first two return nothing good, the screen offers "Ask Tara to look", which puts the question in the message box so Tara searches with her own tools and reads the top hits. No hidden model call per keystroke.

Ranking: exact phrase > all words > substring > meaning. Within a layer, newer first, then the person's own sentences before inlined files. A meaning hit needs cosine at least 0.5 to show (tune on the golden set below, `LINE` is 0.45 for chat similarity and is a different job).

## Highlighting

The core returns **character ranges, never HTML**: `{start, end}` into the snippet, and the snippet itself (about 240 characters around the first hit, cut on a word edge). `ts_headline` is not used because it returns markup. The screens draw the snippet as text and wrap ranges in `<mark>`; nothing is ever put in as HTML, so a message that contains markup stays text (`apps/cli/src/format.ts` cleans terminal output the same way).

- **Exact and substring hits** highlight the matched words.
- **Meaning hits** highlight the whole sentence best matching the query and carry the label "similar", never presented as a quote of what the person typed.
- **Map:** chats with a hit light up and the rest dim; each lit dot shows its hit count; search and the existing time filters combine. Tools and helpers are untouched.
- **Timeline:** opening a chat from a hit scrolls to that message and keeps the ranges lit; Next and Previous step through every hit in the chat.
- **Results list:** newest first, grouped by chat, with the chat title, date, snippet and the layer that found it. "Ask Tara about this" puts the hit in the message box.
- Case and accents are ignored; the query is shown back with how many chats and messages matched.

## Data

An additive migration (never edit an applied one), written so the code before it still works (blue-green deploys):

- `core.message_search` (message id, turn id, chat id, account id, `kind` of `own` or `file`, `text`, `tsv`, `embedding real[]`, `embedded_at`), one row per message chunk, row level security on, trigram and `tsv` indexes, `(account_id, chat_id)` index.
- It is derived. `core.message` stays the truth; the table can be dropped and rebuilt.
- Indexing: text is added when the turn is written (cheap, no model). Embeddings are made after, in the slow background like `BRAIN_BACKFILL` (2 chats every 20 s, per person daily cap, 3 tries), on the member's credit, off unless `BRAIN_SEARCH_EMBED=on`. Exact search works without embeddings, so a failure costs only the meaning layer.
- Backfill for old chats runs the same way and is switched on only by a deliberate deploy setting.
- Archiving a chat hides its rows from search; it does not delete them.

## API

- `POST /v1/brain/search` `{query, scope?: "mine" | "all", chat?: id, limit?}`; session only. Returns hits `{chatId, turnId, messageId, at, snippet, ranges, layer, score}`, at most 50, and per-chat counts for the map. A chat that is not theirs never appears.
- Tara tool `brain_search` with the same body, hits cut to the snippet; not `ask_first`.
- Limits: query 2 to 200 characters, 60 searches a minute a person, 5 seconds a search, snippets only (the full message is read from the timeline, which the owner already sees).
- Every route says who may call it and has a test for who may not (signed out, an API key, someone else's chat id).

## Method of building and checking

1. **Golden set first.** Before code, write 40 to 60 queries against a throwaway database with a fixed corpus: an exact phrase, one word of many, a typo, a Thai and a Burmese phrase, a paraphrase, a code identifier, a name inside a pasted file, a query with no answer. Each lists the messages that must be found.
2. **Measure, do not claim.** Report recall at 5 and at 20 and the share of queries that return the right message first, per layer and merged, plus p50 and p95 latency on 10,000 and 100,000 messages (use a throwaway Neon branch, never Postgres on Windows). The thresholds (0.5 meaning cutoff, ranking weights) come from this run.
3. **Privacy tests** (these must exist before anything ships): another account's text never appears; archived chats are skipped; an API key is refused; nothing in the logs contains the query or a snippet (search the captured log for a planted word); markup in a message is returned as text.
4. **Build in this order, each step shippable:** exact search and highlight in the timeline; map lighting and the results list; the `brain_search` tool; the meaning layer and its background embedding; backfill. CLI and desktop get the same route through `@tara/sdk` or the gap is written down.
5. **Cost.** Exact search costs nothing. Embeddings cost the person's credit; measure units per 1,000 messages and write the real number here before backfill is switched on. Placeholders are not shipped as truth.

## Not decided

- Whether Tara's own replies and tool results become searchable (a switch, off by default) or stay out.
- Whether to add pgvector once a person's vectors pass about 200,000.
- Whether search ever spans a team's shared chats; that waits for the team sharing rules in `docs/brain.md` and its own grant for message text.
- Voice: if a voice input is ever kept, it needs its own retention rule before it can be searched.

## Gaps (so none of this is claimed)

Nothing here is built, measured or tested. The existing Brain reads no message text, so the `core.message.body` shape for user messages (text parts, inlined files, `tara_` fields) must be read from the code before the indexer is written, and `pg_trgm` on production is unchecked.
