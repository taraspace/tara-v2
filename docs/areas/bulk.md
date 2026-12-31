# Data work and bulk jobs

**Data work is Tara's, the fast machine is one step of it.** The kit `data` (`services/core/src/kits.rs`, guide `DATA` in
`guides.rs`) tells her how to look into a database or a file, clean, join, analyse, chart, move and load data: SQL and Python in
the person's sandbox, a database address as a secret (`{{secret.NAME}}`), a new table for results, and asking before she changes
one that exists. The core itself never connects to a member's database.

**Bulk jobs** (`crates/bulk`, tools `bulk_sample` and `bulk_run`; no route, no Orbit screen): one instruction over up to 20,000 rows
(10 MB; CSV, TSV or text, from Spaces, an attachment or given as texts). Three jobs, and no other (`task.rs`):

- `classify`: one of the labels given.
- `extract`: fields copied out. **A text or number that does not stand in the row is left out** and the row gets a `problem`:
  the model is small and must never be a source of facts. `yes_no` and `choice` are its judgement.
- `segment`: a text cut into labelled parts. The core cuts the sentences and the model only labels their numbers, so the words are
  always the row's own. 40 sentences at most.

Never questions, facts, translation, summaries or writing: do not add a job whose output cannot be checked against its row.

`bulk_sample` runs 5 rows and gives `about` and `most`; `bulk_run` asks first and is refused when the job can cost more than the
`most` it was given. It may go on in the background (`slow`). The result is a CSV in "Sandbox files": the columns that came, the new
ones and `problem`. A job of 20 minutes stops and keeps what it has; so does a stopped one, and both charge only for that.

**Money:** one hold for the job at the true maximum (a token is at least one byte), one charge at the end on the tokens in and out of
the rows **without a problem**, never above the hold, taken after the file is saved. The price is `tara-bulk` in
`config/routes.json` ($0.10 in, $0.40 out per million): **a placeholder**.

**The machine** is ours: `agkomyint/taraference`, branch `batch-engine` (`crates/batch`, Qwen2.5 7B, Q8; not in this repo's `taraference/`) on one Modal H100, `POST {base}/batch` with
`{system, inputs, max_tokens}`. Gateway kind `bulk` (`crates/gateway/src/bulk.rs`, migration 0095): **not a chat model**, never in
`/v1/models`, refused by `/v1/chat/completions`. It is on when `BULK_API_KEY` and `BULK_BASE_URL` (ending in `/v1`) are set; it does
not need to be in `PROVIDERS`. Without them the two tools are not offered. It stops 30 seconds after the last request.

Measured 2026-12-31 on 10,000 made-up customer messages, 7 fields each, from a laptop straight to the machine: 60.7 seconds, 165 rows a
second, 22,839 tokens in and 9,302 out a second, all fields right (they were easy). First answer from cold: 23 seconds. On 600 with
missing fields: every row readable, 43 of 3,000 cells wrong or missed, almost all the writer's name. The wording in `Task::system` was
picked by that trial (the one before it lost 147 rows of 600): measure again before changing it.

Gaps: one GPU for everyone, and jobs wait for each other; a small job costs us more than it brings in, since starting and stopping the
machine takes about a minute of it; 1,792 tokens for a row, its instruction and its answer; weak in Burmese (seen, not measured) and
not tried in Thai; no pictures, PDFs or Excel (a sandbox turns them into CSV); no job that repeats by itself. The live test is
`cargo test -p tara-bulk -- --ignored` with `BULK_LIVE_URL` and `BULK_LIVE_KEY`.
