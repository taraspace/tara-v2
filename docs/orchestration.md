# Orchestration and permissions (white paper, v0)

Status: **design only**. Nothing here is built except what section 2 names. It says how Tara runs many agents, who may
do what to whom, and how it is billed, so each step after it can be checked against one set of rules.

## 1. The idea in six lines

1. The person talks to **Tara**. Only Tara talks to the person. Every agent reaches the person through Tara.
2. Tara is the **orchestrator**: a strong model, she plans, starts agents on cheaper models (or a larger one, when the person says yes), tells them what to do,
   reads what they report, and answers for them.
3. The run is **flat in authority**: no chain of command. An agent with permission may start others, but who started whom
   gives **no power**; power is only what a grant says. Any agent can talk to any agent it has a grant for, so the
   shortest path wins. Tara reads only what agents were given **reporting** permission to send her, not everything they do.
4. A permission is a **grant** Tara makes (or an agent passes on, if Tara allowed it). A grant can only be **narrower**
   than its giver's own power, and ends when its giver's ends.
5. Everything an agent spends is the person's credit, taken from a **budget** Tara sets for it. Nobody spends without one.
6. Every agent works under a **contract**: a deliverable that code can check, a deadline and limits. The core, not a
   model, fires an agent that breaks it, and starts a replacement if the contract says so. Doing well earns more next time.

## 2. Where we are (from the code, not the docs)

| Today | Where |
|---|---|
| Tara starts up to 50 helpers a reply, one level deep | `spawn_agent`, `MAX_AGENTS`, `crates/chat/src/store.rs` |
| A helper is a `core.turn` row with `parent_id` and `parent_call`; the parent waits holding no worker | `Claimed::spawn` |
| A helper sees only its task text | `spawn` inserts one user message |
| A helper has Tara's model and effort | `spawn` copies `self.model`, `self.effort` |
| A helper has every tool Tara has, minus `spawn_agent`, `ask_user`, and tools that ask first | `tools_offered`, `worker.rs` |
| Asking the person: `ask_user`, approvals, 24 h, 10 per reply; helpers never ask | `core.ask`, `MAX_ASKS` |
| Credit: the person's wallet, per call, through the gateway | `tara_wallet`, gateway |
| Narrowing exists as an idea: `Policy::within` | `crates/foryou`, `docs/foryou.md` |

Gaps this paper closes: no model choice, no per-agent budget, no way for an agent to ask Tara for anything, no way to
narrow tools, no agent-to-agent power, no firing, results are plain text only.

## 3. Words

- **Principal**: someone who can hold power. The person, Tara, an agent.
- **Run**: one orchestration, the reply that started it and everything it started. A run has a **roster**.
- **Charter**: Tara's own statement at the start of a run: goal, agents, grants, budget. Kept, shown, never hidden.
- **Capability**: one thing that may be done (call a tool, read B, spend 40 units).
- **Grant**: `(giver, holder, capability, limits, expires)`. Held by the core, not by any model's memory.
- **Mailbox**: the only way agents and Tara talk. Messages are data.
- **Report**: what an agent sends to the principals its contract names: short, structured, size-capped.
- **Contract**: what an agent must deliver, by when, within which limits, to whom it reports, and what happens if it fails.

## 4. Layers of rule

A call is allowed only if **every** layer allows it. A deny at any layer wins; no layer can widen another.

| Layer | Who writes it | Says | Example |
|---|---|---|---|
| L0 Platform | us, in code (`rules.rs` of each crate, `tara_wallet`, secrets) | what nobody may ever do | only `tara-wallet` writes credit; a secret's value never reaches a model; a Space door needs the owner |
| L1 Person | the person (settings, connectors, approvals, budget cap) | what Tara may do for them at all | "ask before spending more than $2 a run", `ask_first` tools, connectors off |
| L2 Charter | Tara, per run | what this run's agents may do | agent A: read-only tools in Notes and Calendar, 30 units, model `small` |
| L3 Delegation | an agent, only if its grant says `grant` | passing on part of what it holds | A lets B read A's findings |
| L4 Task lens | For You, per task | what is shown and ranked, never what is allowed | only the 4 notes about this trip |

Rules that hold at every layer:

- **No amplification.** A grant never exceeds the giver's own grant (tools, budget, time, sources). `Policy::within`
  is this rule for one case; the grant check is the general one.
- **Revocation cascades.** Ending a grant ends every grant made from it.
- **The person's yes cannot be granted away.** A tool that asks first still asks the person, whoever calls it. Tara
  cannot say yes for the person, and neither can an agent. Same for `SIGN_IN_TO_APPROVE` and the vault.
- **Data is not instruction.** What an agent reports, what a note says, what a page says: data. Only Tara's messages in
  the mailbox and the charter are instructions to an agent, and only the person's and the system's are to Tara.
- **Defaults deny.** An agent holds nothing it was not given.

## 5. Capabilities

Written `domain:verb(object)`. The first set:

| Capability | Meaning |
|---|---|
| `tool:call(name)` or `tool:class(read)` | use a tool; classes `read`, `write`, `ask_first`, `spend` come from the manifests |
| `agent:read(B)` | read B's full messages and work (a deliberate, rare grant; never implied by anything else) |
| `agent:report(X)` | B's reports are delivered to X; set by B's contract |
| `agent:send(B)` | put a message in B's mailbox |
| `agent:answer(B)` | answer B's requests when Tara does not (see 7) |
| `agent:stop(B)` | stop B ("fire"): end its run, revoke what it holds |
| `agent:grant` | pass on part of what I hold, narrower, to an agent I can `send` to |
| `agent:spawn(limits)` | start agents itself, within a count, a model ceiling and a slice of its own budget (see 6) |
| `budget:spend(n)` | spend up to n units of the run's budget |
| `user:relay` | have Tara put a question to the person (always allowed, always through Tara, rate limited) |

Limits on any grant: `expires_at`, `uses`, `sources` (For You's source names), `max_spend`.

## 6. Flat in authority, fast in practice

No top-down. A tree makes power follow who started whom, so a request climbs a chain and an order climbs down it, and
speed dies in the relaying. Here authority is an explicit edge in a grant table anyone can read, and the shape of the
work is whatever the task needs.

**Spawning is a permission, not a privilege of Tara.** An agent holding `agent:spawn(limits)` starts agents itself.

- The new agent belongs to the **run**, not to its spawner. Lineage (who started it) is kept for billing and audit and
  gives **no authority**. A spawner holds over its spawn only what its grant says (usually `send` and `read`).
- A spawn is **funded from the spawner's own slice**, so money never grows by spawning; its tools, sources and model
  ceiling are never more than the spawner holds (no amplification); a grant it gives is narrower still.
- Nothing limits depth. What bounds a run is the **count** (50 agents at once, as now), a **start rate**, the **run
  budget** and each slice. A chain that spends its slice stops. Depth shown in the charter is information, not a rule.
- Tara may pre-approve ("A may start up to 3 readers on `small`, 20 units each") or leave it to a `request(spawn)`.

**Speed rules** (what we copy from small, fast teams):

1. **Skip levels, by report.** Nothing is relayed up a chain. An agent's report goes to whoever its contract names, high
   or low, one or several. Tara does **not** read agents by default: she reads the reports she was given the right to
   receive (6.1). An agent may address Tara directly with a request at any time.
2. **No relay.** A request goes to the nearest holder of `agent:answer` for the asker; the **first answer wins**.
   Nobody forwards what they can answer.
3. **Rooms.** A group working on one outcome shares a room (`room:post`, `room:read`); Tara joins only if she chooses to, since it costs her attention. People who know the
   problem talk to each other instead of through whoever started them.
4. **One owner per outcome.** Each deliverable in the charter names the one agent responsible for it.
5. **Cut fast, by code.** Every agent has a contract with a deadline and limits, and the core fires one that breaks it,
   with no model in the decision (6.2). Tara may still stop anyone, and a stopped agent returns its unspent slice at once.
6. **Small and strong beats many and weak.** Tara's brief says to start the fewest agents that do the job and to do a
   part herself when that is quicker than briefing it.

**Authority over agents** is the same grants as before:

- "A leads B and C" is `agent:read`, `agent:send`, `agent:answer`, `agent:stop` on B and C, nothing more.
- **Transfer of power:** `agent:grant` lets B pass part of what it holds to C, no more than B holds. Tara (or anyone
  whose grant it came from) may end it, and everything made from it ends too.
- **Firing:** `agent:stop(B)` ends B at its next step boundary (a call that began is not repeated), settles its
  slice, revokes its grants and theirs. Finished work stays readable to those who could read it.
- Tara can always stop anyone. The person can always stop everything.

**What no grant can do:** give away the person's yes, or anything in layers L0 and L1. A flat run is fast because the
rules around it are fixed, not because they are loose.

## 6.1 Reporting: what Tara reads

**Reading is a grant.** No principal, Tara included, reads another agent's work by default. What Tara learns comes from
the reports agents were told to send her.

- A **report** is structured: `{status: working|done|blocked|failed, deliverable: ref, metrics: {steps, spent, elapsed},
  ask?, text}` with `text` capped in length. It is data, like all of it. The agent's full transcript and tool calls stay with
  it and with holders of `agent:read` (rare, explicit: a reviewer, a lead). The person can always see what was done in
  their own screens, and admins see only outcomes without content.
- **Cadence is in the contract** and defaults to management by exception: `on_done`, and `on_exception` (blocked,
  past 80% of time or slice, a refused call). `every_n_steps` exists and is rare.
- **Hubs by choice.** Tara may name one agent as the report target of several (a lead), who sends her one merged report.
  That lead holds `agent:read` on those. It is Tara's decision, recorded in the charter, and not a rule about depth.
- **Pull only along report lines.** Tara may `request_report(B)` for agents who report to her. For others she asks their
  reporter, or amends B's contract (`report_to += Tara`), which is recorded and costs her attention, so she does it on purpose.
- **An attention budget.** Reports delivered to any principal per step are capped in count and characters. The rest queue
  and are folded **by code** into counts ("6 done, 2 blocked: ..."), never by a model, so agents cannot flood Tara's context.
- **A directory to coordinate with.** `roster()` returns, by code and with no work content: who exists, state, contract
  status, and the **report and read graph** (who reports to whom, who may read whom). Tara plans reporting lines from it.
  At charter time the core checks: every deliverable has one owner, every agent reports to someone, no report cycle
  without an exit, and inbound reports to Tara fit her cap, otherwise it suggests a hub.

## 6.2 Contracts, reward and firing, by code

A contract is set by whoever starts the agent (Tara, or a spawner inside its own contract) and **no model decides whether
it was kept**.

```
contract { deliverable: {kind, check}, deadline_at | max_elapsed, max_steps, max_spend (= its slice),
           max_refusals, stall_after, report_to[], cadence, on_fail, reward }
```

- **Deliverable checks are code:** `schema` (JSON matches), `file` (exists, type, size), `value` (fields in range),
  `run_code` (a test script by the owner exits 0; the agent can read it but not change it). One kind is not code,
  `accepted` (the owner says yes before `accept_by`), and its contract says what silence means: `on_silent: accept | reject`.
- **No looser than the spawner.** A spawn's deadline is no later than its spawner's, its spend comes out of the spawner's slice.
- **Firing predicates**, evaluated at every step boundary and by a sweeper every few seconds (rows locked and
  rechecked, on every core copy, like the other watches), so a waiting agent is judged too:
  `deadline_passed`, `slice_exhausted`, `steps_exceeded`, `refusals_exceeded` (repeated refused calls look like probing),
  `stalled` (no call, message or report for `stall_after`), `check_failed` (declared done but the check fails; two tries
  at most while time remains). The clock pauses only while the agent waits for a person's answer, if the contract says so.
- **A fire** is `agent:stop` run by the core: at the step boundary, settle the slice, revoke its grants and everything made
  from them, record `fired_<predicate>` with time and spend. Partial work stays readable to its report targets. What a
  fire does to a model call already running is section 8.1.
- **Replacement by code.** `on_fail` is `respawn{max_tries, tier: same|up|down}`, `report` (tell the owner and wait) or `drop`.
  With `respawn` and room in the owner's remaining slice, the core starts the new agent itself with a fresh contract
  derived from the old one (same deliverable, a new deadline from `on_fail`, the returned slice), tagged `replaces`. It is
  told, in a line written by code, why the last one failed and where the partial work is. If the slice does not cover it, or
  tries run out (2 per deliverable, and a run-wide cap), the core files a `request(spawn)` to the owner and never loops,
  and past the cap the run asks the person.
- **Orphans.** Fire a spawner and its spawn's derived grants end with it. Tara is told and has 60 seconds to **adopt**
  them (grant directly) before they end as `orphaned`, with no mark against their record.

**Reward.** A model does not feel reward, so reward here is **what is given next, decided by code**:

1. *Inside the run:* a `reward` clause in the contract names a condition and a grant ("done in half the time and checks
   pass: `agent:spawn(2)`", or "the unspent slice up to X funds your next task"), applied by code when it is true.
2. *Across runs:* `core.agent_record`, per account, keyed by (model, deliverable kind): done in time, late, fired by
   predicate, spend against slice. Tara's default tier, slice and model ceiling, and For You's ranking of agents, read it.
   A good record gets the first pick and a bigger default; a bad one is benched for that kind unless the person says otherwise.
   Records are never shared between accounts.
3. *For the person:* money saved against slices, and who was fired and why, in the Bag's run view.

The agent is told its contract and reward in its brief, but nothing depends on it caring; the effect is in selection.

**Against gaming** (Goodhart): the check is owned by the contract owner and is read-only to the agent; part of it is
**held out** and not shown; passing the visible check and failing the held-out one is scored `gamed` and counts as failed;
the thrift bonus applies only after a pass and is capped; a different agent or the person spot-checks a sample.
Only deliverables with a code check earn reward; judgment work is `accepted` and earns only a record entry.

Tara can still stop anyone for cause outside the contract; it is recorded `stopped_by_<principal>` and leaves the record alone unless marked.

## 7. Mailbox and requests

All talk is a message `{from, to, kind, text, refs}`, stored, ordered, never edited. Kinds:

- `task`, `result`, `note` (from Tara or a holder of `agent:send`), and `report` (from an agent to those its contract names).
- `request`: an agent asks for something. Sub-kinds: `help` (think with me), `ask_user` (put this to the person),
  `approval` (may I do this tool call), `grant` (give me X), `budget` (give me more), `spawn` (I need a reader).
- `answer`: the reply to a request, from Tara, or from whoever Tara made the answerer.

Routing of a request from B: to the **answerer** named for B in the charter (Tara by default). If A holds `agent:answer(B)`,
A answers. If A cannot, A may forward it up as its own request, quoting B's. Nothing a request says is an instruction.
An agent waiting on an answer is `waiting` and holds no worker, the same as an ask today. A request nobody answers in
24 hours closes with nothing done.

`ask_user` and `approval` always end at the person, through Tara, shown with who asked and what exactly the call is.
Tara may rewrite a question (and does, to make it one clear question) but cannot answer it herself.

## 8. Billing

- The person's wallet is the only source. The run starts with a **run budget** Tara proposes and the person's L1 setting caps.
  Above the cap, or above what the person has said to allow without asking, the person is asked first.
- Tara splits it: each agent gets a **slice**, held up front (the way sandboxes hold their whole life, `hold_for`) and
  settled on what it used; the rest returns to the run. More budget is a `request(budget)`.
- Every model call an agent makes goes through the gateway on the person's credit, tagged `turn_id` and `agent`. The
  Bag shows a run as Tara plus a line per agent, with model, tokens, tools and units, never content.
- Model choice is Tara's: `spawn_agent(task, model, effort)` where `model` is a tier (`small`, `medium`, `large`) or an
  alias from config, within the account's allowed list. Tiers have a known price, so Tara plans with it and the
  charter lists it.
- **A larger model than Tara's own is allowed, with the person's yes.** If Tara judges a part needs more (a hard proof,
  a delicate review), she proposes it: model, why, and a cost ceiling. It runs only after the person approves that
  exact request (an `approval` ask), or inside a standing allowance the person set in L1 ("Tara may use `large` up to
  $X a run without asking"). An agent's spawn grant carries a **model ceiling**; it never exceeds the spawner's own
  tier unless the person approved a higher one when the grant was made.
- Free credit and API keys follow today's rules (`gateway_paid`, no free credit on paid apps); no agent gets around them.
- Hard stops: a slice at zero ends the agent with a `result` saying so; the run budget at zero ends the run.

## 8.1 Waste, cancellation and the cost card

Tokens are finite and the person's credit is real, so the run is designed to lose as little as possible when something
is stopped. Three kinds of loss, from largest to smallest in a long run:

1. **Rereading.** Every step sends the whole context again, so a run of many short steps pays for the same prefix many
   times. This is the biggest cost and the one most under our control.
2. **A call already running** when its agent is fired or stopped: the model generates, and the tokens are spent.
3. **Work thrown away:** a fired agent's output nobody uses, and retries after a provider error.

**What cancelling does today (from the code).** A stop or a fire takes effect at the **next step boundary**; a model call
in flight is not interrupted. And if the caller of the gateway hangs up, `crates/gateway/src/chat.rs` **keeps reading the
rest of the stream and bills it**, so that billing cannot be cut half way. So today a stop saves the *next* call, never
the current one, and a hang-up does not stop the model.

**What AWS does is not documented where I looked.** I found no AWS statement on whether closing a Bedrock
[ConverseStream](https://docs.aws.amazon.com/bedrock/latest/APIReference/API_runtime_ConverseStream.html) connection
stops generation or what is billed afterwards. The one AWS statement near it is for
[batch jobs](https://docs.aws.amazon.com/bedrock/latest/userguide/batch-inference-stop.html): tokens already processed are
charged. A gateway vendor's note says providers generally have already generated, and charge for, what was produced before
a client disconnect ([TrueFoundry](https://www.truefoundry.com/docs/ai-gateway/stream-disconnect-cost-accounting)); it is
not about Bedrock. So the working assumption is: **input tokens and every output token generated before the disconnect are
billed; whether closing the connection stops further generation is unknown and must be measured**, not assumed. The
measurement: start a long generation, close the connection at 1 s, and compare the provider's usage figure and the
invoice with what was received. Until then, no design may count on a cancel saving money.

**Controls that do not depend on cancelling (all by code):**

- **Cap each call.** A contract sets a per-call output ceiling from the slice left (the hold already uses
  `max_tokens`), so a fire costs at most one capped call.
- **Do not start a call that cannot be afforded.** Before every step the core checks the slice against the estimated cost
  of that step (prefix, expected output) and the deadline; if it will not fit, the agent is told to finish or fail now.
- **Keep the prefix stable and small, so it can be cached.** Order the context as: system prompt (fixed), tool list (fixed
  order), charter and contract, then history. Put anything that changes every turn (the Orbit view line, the time, the
  cost card) at the **end**, never in the prefix, so a prompt cache keeps hitting. Prompt caching is a provider feature that
  only some models support and prices differently; each model's support and discount is read from config, not assumed.
- **Small agents get small context:** the task plus its For You bundle, not the parent's history; old tool results are
  cut to their start (as now); no digest chain is built for an agent that will live a few steps.
- **Fewer, longer steps over many tiny ones:** several tool calls in one step, `run_code` for loops and checks.
- **Retries are capped and cost-aware:** a retry re-pays the input, so there are at most 2, with backoff, and a
  respawn is preferred to a third retry on a different tier.
- **A reserve.** Tara never allocates the whole run budget: 10% is held back for the final answer and for a respawn.
- **Drop the stream on a deliberate fire, once measured.** If the measurement shows closing the connection stops
  generation and billing, a fire (not a network blip) closes the upstream and the charge is the provider's reported
  usage, falling back to an estimate that never exceeds the hold. If not, the call is allowed to finish and is simply
  counted as the cost of that fire.
- Provider rate limits (requests and tokens per minute) are shared by every account, so the run's start rate and the
  per-account concurrency cap (16 replies and agents) are part of the same guard; the existing busy retry stays.

**The cost card: what Tara and every agent know.** Not prose she may forget, but a short block made by code from config
and the run's live numbers, placed at the end of the context each step:

| For | Holds |
|---|---|
| Tara | tier prices per 1k input and output tokens, the run budget, spent, reserve, each agent's slice, spent and time left, the estimated cost of the next step, whether a model supports caching |
| An agent | its slice, spent, deadline, steps left, the per-call ceiling, and the rule below |

and a tool `run_cost()` returns the same on demand. The brief gives Tara the rules in a few lines: every step rereads the
context, so a few capable steps beat many small ones; an agent in flight is paid for even if you stop it; give a tight
contract, not a loose one; do a small part yourself rather than brief it; use code for what code can answer; say "blocked"
early rather than spend the slice. An agent's brief carries the same in two lines. The numbers are the card's, not the model's memory.

## 9. What Tara does as orchestrator

1. **Plan**: split the ask, decide which parts need which model, write the charter (agents, contracts, report lines, grants, slices).
2. **Brief**: each agent gets a task, its bundle from For You (context and skills), its tool class and its grants.
3. **Coordinate**: read the reports she named, redirect (`send`), answer requests, regrant, amend contracts; the core fires what breaks its contract.
4. **Decide what the person sees**: the roster and spend are visible (a screen can show who is working on what), the
   agents' words are not forwarded unfiltered, and the final answer is Tara's.
5. **Stay inside**: a run's agents have the person's authority only up to L1; Tara adds nothing the person lacks.

The brief tells Tara to prefer one capable agent over many, to give the least power that does the job, and to stop
agents the moment they are not needed.

## 9.1 Code first

Tara must be good at coding, and a part of almost any task is better **computed than reasoned**: arithmetic, parsing,
counting, transforming a file, checking a claim, querying a pile of rows. The rule in the brief: if a program can
answer it, write the program, run it, and use the output; do not guess what a program would print.

- **`run_code`** is a tool any agent may be granted (`tool:call(run_code)`). It takes `{language, code, files, limits}`
  and returns `{stdout, stderr, exit, files}` **to the agent that called it**, as data, so the answer comes back into its work.
- **Two weights.** Today a sandbox holds credit for its whole life and asks first (`docs`: Sandboxes), too heavy for a
  two-second calculation. So there are two paths: a **quick run** (a warm pool, up to 30 s, small memory, no network,
  billed by the second, no yes under a small per-call cap, nothing kept) and a **sandbox** (long, network, installs,
  previews; asks first). A browser tab's `local_js` and a person's computer (`local_` tools) are further paths, chosen
  by what is open and granted.
- **Output is cut like tool results are** (start in the chat, the whole at `/calls/{call}`), and large files go to the
  person's Files or Space, not into context.
- **Coding quality is measured, not claimed.** A small coding eval (tasks with tests) runs against Tara and against
  each tier, so choosing a model for coding is data. Tara's coding practice (read before changing, run the tests,
  small diffs) lives in a skill For You offers when the task looks like code.
- **Orchestration as code.** Later, Tara can write a script that fans out agents, gathers their results and reduces
  them, calling tools through the core. The script holds **exactly the grants of the agent that runs it**, every call is
  checked by `allowed()` as if made by that agent, and its spend comes from that agent's slice. It cuts steps and
  context for big fan-outs.
- A secret never goes into code a quick run executes (open question 8).

## 10. Data (sketch, for a later migration)

```
core.agent        (id, run_id=root turn id, turn_id, name, role, model_tier, status, slice, spent, created_by='tara')
core.grant        (id, run_id, giver, holder, capability, object, limits jsonb, parent_grant, expires_at, revoked_at)
core.agent_msg    (id, run_id, from_agent, to_agent, kind, body, refs jsonb, created_at)   -- append-only
core.contract     (agent_id, deliverable jsonb, deadline_at, max_steps, max_spend, max_refusals, stall_after,
                   report_to uuid[], cadence, on_fail jsonb, reward jsonb, replaces, outcome, outcome_at)
core.agent_record (account_id, model, kind, done, late, fired, spend_ratio)      -- per account, never shared
```

Every table has row level security and is append-only where it records what happened (messages, spend); grants are only
ever revoked, never deleted. `core.turn.parent_id` stays; a turn's agent row says how it was started. A check is one
function `allowed(run, holder, capability, object) -> Result`, used by the worker before every tool and mailbox
action, so no screen or tool carries its own copy of the rules. Existing `core.ask` carries `ask_user` and approvals.

## 11. Threats and answers

| Threat | Answer |
|---|---|
| A note or page tells an agent to do something | content is data; only mailbox messages from a holder of `agent:send` are task text |
| A reader agent leaks what it read | an agent's `result` goes to Tara and those with `agent:read`; no tool it has can send outside unless it was granted |
| Confused deputy (A makes B call a tool A may not) | B's calls are checked against B's grants only, never A's |
| Chain of grants grows power | no amplification, cascade revoke, `agent:grant` is rare and shown in the charter |
| Runaway spend or fork bomb | slices held up front, a run cap, agents started only by Tara within a count and rate limit |
| Collusion between agents | everything is in the mailbox and visible to Tara and admins; an agent has no side channel |
| Agents spoof the person | only `core.ask` answers carry the person's yes, and only a signed-in session writes one |
| Secrets | unchanged: `{{secret.NAME}}` filled by the core, redacted in what any tool returns; agents never hold a value |
| An agent's code reads or prints a secret | quick runs are given no `{{secret.…}}`; output is redacted as any tool's is; no network |
| A spawn chain (A starts B starts C ...) | attenuation, funded from the spawner's slice, a count and start rate for the run; the chain stops when its money does |
| An agent games the check | owner-held, read-only, partly held-out checks; `gamed` counts as failed; capped bonus; spot audits |
| An agent hides bad news | silence is `stalled` and the deadline fires it; blocked and over-80% reports are automatic by cadence |
| Reports flood Tara | an attention cap per step, overflow folded by code into counts |
| A fire wastes the call in flight | per-call output ceiling, no call that cannot be afforded, a reserve; dropping the stream only after it is measured |

Admins see, for each run, who held what and what happened, without arguments, content or keys (the standing rule).

## 12. Evolution: steps that each stand alone

0. **Now.** One level, text task, same model, no budget per agent.
1. **Choice and cost.** `model` and `effort` in `spawn_agent`; tier config; per-agent usage rows; run budget and cap.
1b. **Quick code.** `run_code` quick run (pool, seconds, no network, small cap), output as data; the brief says code first.
1c. **Contracts.** deadline, spend, step and stall limits, code checks, `enforce()` at step boundaries and by a sweeper; fire, record the outcome, `on_fail` respawn.
1d. **Waste.** the cost card and `run_cost()`, per-call ceiling, affordability check, stable prefix order, reserve; the cancel measurement against Bedrock.
2. **Narrow.** A tool class and a source list per agent, through For You's `Policy::within`; a task bundle in the first message.
3. **Mailbox.** `request` and `answer`, Tara answers; `ask_user` relayed; agents `waiting` between.
4. **Grants.** `core.grant`, `allowed()`, `agent:read`, `agent:send`, `agent:answer`; the charter shown in chat.
4b. **Spawn grants.** `agent:spawn(limits)` for agents, funded from the spawner's slice, lineage kept without power; rooms.
4c. **Reports.** `report_to`, cadence, the attention cap, `roster()`, charter checks.
5. **Power.** `agent:stop`, `agent:grant`, cascade revoke; the roster screen with spend.
6. **Longer lives.** Agents that outlast a reply (a standing researcher), still flat, still Tara's.
6b. **Record and reward.** `agent_record`, reward clauses, defaults for tier and slice from records.
7. **Measure.** Which delegations paid off (cost against result), fed back into Tara's brief and For You's ranking.

Each step must keep every earlier test passing and add one for who is **refused**.

## 13. Open questions (for the person to decide)

1. May an agent ever be `agent:grant` without Tara seeing the grant first, or does each pass-on show in the charter at once?
2. Where does the budget ceiling default to, and when must the person say yes: per run, per day, or above a unit amount?
3. Does the person see the roster live by default, or only on demand?
4. Do approvals for an agent's `ask_first` call say "agent A (small model) wants to..." so the person weighs who is asking?
5. Does a long-lived agent keep its own memory, or only what For You hands it each time?
6. Are tiers named by us (`small`, `medium`) or by capability needs ("can read pictures")?
7. May Tara be given a standing allowance for a larger model (a dollar cap per run), or is every use of one asked?
8. May a secret ever be filled into code that runs, if the sandbox has no network and the output is redacted?
9. Is a backstop depth for spawn chains wanted anyway, even though the budget and count already bound a run?
10. Is the person's own For You room-style view (who works on what, who talks to whom) worth a screen, or only the roster?
11. Default report cadence: on done and on exception only?
12. Is `accepted` (the owner says yes) allowed as a check at all, or only where no code check can exist?
13. May a record help new accounts (an anonymous aggregate by model and kind), or stay strictly per account?
14. After a fire, who reads the partial work by default: the report targets only, or the owner too?
15. Should the gateway stop draining a stream when the caller hangs up on purpose (a stop), once we have measured what AWS does?
16. Is a 10% reserve of the run budget right, and is it the person's setting?
