# Cost check: is Tara cheaper to use?

A saving cannot be judged on the day it ships. We measure before, ship, wait **3 full days** of real use, then run the
same query and compare. Model prices stay as they are: only what Tara sends changes.

This repo is public, so this page holds sizes and averages only. Money totals and anything about members stay out.

## Status

| | |
|---|---|
| State | **Experiment: changes 1 to 3 released together** |
| Released (UTC) | 2026-12-26 |
| Check on | **2026-12-30**, for 27, 28 and 29 December (`from=2026-12-27`, `to=2026-12-30`) |
| Result | _keep, change or undo, and why_ |

The day of the release is left out. If the deploy slips to another day, move both dates with it. These are holidays, so
expect fewer replies.

## What we are trying

| # | Change | State | Risk to watch |
|---|---|---|---|
| 1 | Drawing tools and their guide are sent only in a chat that needs them | released | Tara misses that a chat is about a picture |
| 2 | Old tool results are cut shorter, 8 messages at a time, so providers can reuse more of the prompt | released | replies of 4 to 10 steps send a little more |
| 3 | A picture counts as a picture, not as the length of its file | released | none known |
| 4 | Long replies are summarised earlier than about 400,000 tokens | not started | a detail is lost from a long task |
| 5 | Helpers may run on a cheaper model than the main reply | idea, not decided | weaker work on hard parts |
| 6 | Fewer or shorter web search results | idea, not decided | Tara has less to read |

About 3: `context::tokens` measures the JSON, picture data included. From 24 to 26 December, steps on Nexus that were
summarised looked like 319,000 tokens on average and were really 20,000, so summaries were paid for with no need.
Fix this before 4: a lower limit would make it happen more often.

About 1: from 20 to 26 December, 101 of 129 chats never used a drawing tool and still paid for all of them on every step.

About 2: the first version cut 16 messages at a time. Replayed on the message sizes of 390 real replies, it made replies
of 4 to 30 steps 11% to 12% longer, which members would have paid for. At 8 the replay gives, against what is live:

| Steps in the reply | Sent (members pay) | Not reusable (providers charge in full) |
|---|---|---|
| 4 to 10 | +5% | -20% |
| 11 to 30 | -1% | -22% |
| 31 or more | -18% | -15% |
| All | -12% | -19% |

This is the reply's own messages only, without instructions, tools and earlier replies, and it is a replay, not a result.

## Before

The 3 days up to 2026-12-26 18:23 UTC, just before the release: 1,235 steps in 166 replies.

| Model | Replies | Steps per reply | Input per step | Input per reply | Cached |
|---|---|---|---|---|---|
| All | 166 | 7.4 | 41,831 | 311,210 | 61% |
| kimi-k3.1 | 64 | 11.2 | 51,899 | 580,621 | 58% |
| nexus-auto | 71 | 4.7 | 26,990 | 126,967 | 69% |
| muse-spark-1.3 | 17 | 6.5 | 30,709 | 200,513 | 54% |

| Measure | Before |
|---|---|
| Tools offered per step | 46 |
| Tool definitions per step (our estimate) | 15,103 |
| Instructions per step (our estimate) | 4,789 |
| Input per step in replies of 31 or more steps | 57,888 |
| Share of all input sent by those replies (8 of 166) | 58% |
| Biggest single step | 192,725 |
| Steps that wrote a summary | 64 of 1,235 |
| Web search result | 3,348 characters |
| Replies that failed | 10.4% |

## After

_Fill in the same two tables from the query, and write the days measured._

## How to measure

`scripts/cost-check.sql` is read only and prints no chat content, no people and no totals of money. On the production
server's database, with the first day and the day after the last (UTC; a time works too, `2026-12-26T18:23`):

```sh
psql -X -P pager=off -v from=2026-12-27 -v to=2026-12-30 < scripts/cost-check.sql
```

**Measure "before" again on the 3 days just ahead of the deploy**, so other releases are not mixed in.

## How to read it

- Compare **input per step, for the same model**. Totals only show how busy the days were.
- **Input per reply** depends on what people asked. Trust it only when steps per reply are close to before.
- A few long replies move everything. With fewer than about 50 replies on a model, wait longer before deciding.
- **Two bills:** more cached input lowers what we pay providers. Members pay for all input, so they save only when input
  per step goes down.
- **Keep it** if input per step is at least 20% lower on kimi-k3.1 and nexus-auto, and failed replies are not clearly above
  10.4%. The 20% is a goal, not a forecast.
- **Change or undo it** if failures rise, or people say Tara forgets things or cannot find her drawing tools.
- Several changes shipped together cannot be told apart. Ship 1 to 3 together, and 4, 5 and 6 each on its own.

## Log

| Date | What happened |
|---|---|
| 2026-12-26 | Measured "before". Found that pictures are counted as text. Changes 1 to 3 written; the caching change went from 16 to 8 messages after a replay. All three released together. |
