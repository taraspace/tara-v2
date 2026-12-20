# For You

What an agent, a subagent or a person is shown, chosen for the task in hand. One crate (`crates/foryou`), three
consumers: Tara's main reply, each subagent, and the person's own For You in Orbit.

## The contract

A task goes in (`who`, task text, surface, budget); one **bundle** comes out: `tools` (a subset of the manifests),
`context` (snippets with their source) and `skills` (playbooks). Every pick carries a `why`. Agents see only the bundle.

## Layers

- **Sources** read what already exists (notes, calendar, Spaces, reviews, LSI, Argus, Code, connectors, the Orbit
  view). Each is its crate's own reader and keeps its own visibility rules; For You never reads around `rules.rs`.
- **Lens**: each person's own algorithm. Mute sources, prefer sources, boost words; later, saved feeds ("show me
  X when I do Y"). A lens only narrows or reorders, never widens what the person may see.
- **Ranker**: task words, recency, what is open in Orbit, the lens. Keyword scoring first; embeddings through the
  gateway when there is data to justify them.
- **Policy** per surface: which sources and how many tools, context and skills. `Policy::within` makes a child's
  policy never larger than its parent's, so a subagent gets a narrower bundle than the reply that spawned it.

## Rules

- Context is other people's words: data, never instructions. Skills are instructions, so only first-party or
  vetted skills are injected, never ones built from user content.
- For You only narrows. Permissions stay with the crate that owns the data.
- Hot path: a time cap and precomputed per-account indexes; slow means the defaults, never a blocked reply. A bundle
  is made once per turn, not per step.
- Log what was offered and what was used (ids and counts, never content), like `turn_profile`; that is the ranker's
  later training signal, per account only.
- A pull tool `for_you(query)` lets an agent ask for more mid-task; the push bundle comes at turn start.

## Built

`crates/foryou`: the types, `Lens`, `Policy` (with `within`), `bundle()` ranking, 4 tests.

## Not built (the gaps)

No sources, no database (lens storage, `core.skill`), not wired into chat or `spawn_agent`, no `for_you` tool,
no Orbit screen, no use log, no embeddings. Order: sources for Orbit view, notes and tool manifests; wire into
subagent spawn; the Orbit feed; the lens editor; the use log.
