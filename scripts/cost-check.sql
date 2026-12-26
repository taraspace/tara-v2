-- What a chat reply costs, for docs/cost-check.md. Read only: sizes and averages, never content, people or totals.
-- Run with psql -v from=2026-12-24 -v to=2026-12-27 (UTC days; `to` is not included).
SET default_transaction_read_only = on;
SET statement_timeout = '50s';

\echo == 1. By model: tokens and cost per step and per reply
WITH step AS (
    SELECT t.id AS turn, t.model, (m.body->'tara_meta'->'usage'->>'prompt_tokens')::bigint AS input,
           (m.body->'tara_meta'->'usage'->>'completion_tokens')::bigint AS output,
           coalesce((m.body->'tara_meta'->'usage'->'prompt_tokens_details'->>'cached_tokens')::bigint, 0) AS cached
    FROM core.turn t JOIN core.message m ON m.turn_id = t.id
    WHERE m.created_at >= :'from'::timestamp AT TIME ZONE 'UTC' AND m.created_at < :'to'::timestamp AT TIME ZONE 'UTC'
      AND jsonb_typeof(m.body->'tara_meta'->'usage') = 'object'
)
SELECT coalesce(model, 'ALL') AS model, count(DISTINCT turn) AS replies, count(*) AS steps,
       round(count(*)::numeric / count(DISTINCT turn), 1) AS steps_per_reply,
       round(avg(input)) AS input_per_step, round(percentile_cont(0.5) WITHIN GROUP (ORDER BY input)) AS median_input,
       round(sum(input) / count(DISTINCT turn)) AS input_per_reply, round(avg(output)) AS output_per_step,
       round(100.0 * sum(cached) / nullif(sum(input), 0)) AS cached_pct
FROM step GROUP BY ROLLUP (model) ORDER BY count(*) DESC;

\echo == 2. What each step sends (our own estimate, higher than the provider counts)
SELECT count(*) AS steps, round(avg((tokens->>'instructions')::bigint)) AS instructions, round(avg((tokens->>'tools')::bigint)) AS tool_definitions,
       round(avg(tools)) AS tools, round(avg((tokens->>'earlier')::bigint)) AS earlier_replies, round(avg((tokens->>'current')::bigint)) AS this_reply,
       count(*) FILTER (WHERE digests > 0) AS steps_that_summarised
FROM core.context_step
WHERE at >= :'from'::timestamp AT TIME ZONE 'UTC' AND at < :'to'::timestamp AT TIME ZONE 'UTC' AND prompt_tokens > 0;

\echo == 3. By length of reply
WITH reply AS (
    SELECT m.turn_id, count(*) AS steps, sum((m.body->'tara_meta'->'usage'->>'prompt_tokens')::bigint) AS input,
           max((m.body->'tara_meta'->'usage'->>'prompt_tokens')::bigint) AS biggest
    FROM core.message m
    WHERE m.created_at >= :'from'::timestamp AT TIME ZONE 'UTC' AND m.created_at < :'to'::timestamp AT TIME ZONE 'UTC'
      AND jsonb_typeof(m.body->'tara_meta'->'usage') = 'object'
    GROUP BY 1
)
SELECT CASE WHEN steps <= 3 THEN '1-3' WHEN steps <= 10 THEN '4-10' WHEN steps <= 30 THEN '11-30' ELSE '31+' END AS steps, count(*) AS replies,
       round(sum(input) / sum(steps)) AS input_per_step, max(biggest) AS biggest_step, round(100.0 * sum(input) / sum(sum(input)) OVER ()) AS share_of_input_pct
FROM reply GROUP BY 1 ORDER BY min(steps);

\echo == 4. Web search
WITH call AS (
    SELECT m.turn_id, c.value->>'id' AS id
    FROM core.message m, jsonb_array_elements(CASE WHEN jsonb_typeof(m.body->'tool_calls') = 'array' THEN m.body->'tool_calls' ELSE '[]' END) c
    WHERE m.created_at >= :'from'::timestamp AT TIME ZONE 'UTC' AND m.created_at < :'to'::timestamp AT TIME ZONE 'UTC'
      AND c.value->'function'->>'name' = 'web_search'
)
SELECT count(*) AS searches, round(count(*)::numeric / nullif(count(DISTINCT call.turn_id), 0), 1) AS per_reply_that_searched,
       round(avg(length(m.body->>'content'))) AS result_chars
FROM call JOIN core.message m ON m.turn_id = call.turn_id AND m.body->>'tool_call_id' = call.id;

\echo == 5. Did quality hold: how replies ended
SELECT status, count(*) AS replies, round(100.0 * count(*) / sum(count(*)) OVER (), 1) AS pct
FROM core.turn WHERE created_at >= :'from'::timestamp AT TIME ZONE 'UTC' AND created_at < :'to'::timestamp AT TIME ZONE 'UTC'
GROUP BY 1 ORDER BY 2 DESC;
