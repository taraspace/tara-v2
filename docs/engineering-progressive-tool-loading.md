# We stopped sending 42,000 tokens of tools on every step

### How Tara moved from a flat 292-tool prompt to progressive, search-and-load tool discovery

Tara is a multi-app assistant: Notes, Calendar, Spaces, Code, Reviews, Markets, Email, Servers, Secrets, MCP, and dozens of other apps all expose tools to the same chat model. That was convenient to build and increasingly expensive to run.

Before this change, every model call carried the whole flat catalog. The model did not choose which tools to see; it saw everything, every step. In a local run with `nexus-auto`, the context snapshot recorded:

```text
tools:       256   (the provider cap had already truncated the catalog)
tool tokens: 42,084  (Tara's byte-based estimate)
```

The catalog was actually around **292 tools** with every optional feature and device tool enabled. The chat worker silently truncated anything past **256**. Which tools disappeared depended on the environment: sandboxes, Lightsail servers, MCP, connectors, web search, image/video tools, and device tools all change the list. The model could lose tools without anyone noticing.

This is the story of replacing that flat list with **progressive tool loading**: a small pinned core, a searchable server-side catalog, and meta-tools `search_tools`, `load_tools` and `unload_tools` (loaded tools stay for the chat session until unloaded).

---

## What the research and industry practice say

The idea is not novel. It is a convergence point across agent research and production APIs:

| Pattern | Source | Takeaway |
|---|---|---|
| **Search-and-load meta-tools** | Dynamic ReAct, MCP-Zero | Let the model search a tool catalog and load only the definitions it needs. |
| **Progressive tool discovery** | MCP client best practices | Start with a few tools; expose a lightweight search tool; load full definitions on demand. |
| **Tool RAG / retrieval** | RAG-MCP, ToolScope | Retrieve relevant tools before the model call; merging overlapping tools improves selection accuracy. |
| **Plan-aware retrieval** | Dynamic Tool Dependency Retrieval (DTDR) | Retrieve from both the initial query and the evolving plan, not just the first message. |
| **Adaptive shortlist size** | *How Many Tools Should an LLM Agent See?* | A fixed top-k is not always right; some tasks need more candidates, many need very few. |
| **Provider-native deferred tools** | Anthropic Tool Search, OpenAI Tool Search | Mark tools `defer_loading` and let the provider expand them. Useful where supported, but provider-specific. |

Two practical observations shaped the design:

1. **Provider-native tool search is helpful but not sufficient for Tara.** Tara reaches models through its own gateway and supports many providers. The harness should work the same way regardless of provider.
2. **Search alone is not enough.** Loading fewer tools only helps if the loaded set is safe, deterministic across crashes, and compatible with prompt caching. That is mostly a systems problem, not a retrieval problem.

---

## Design constraints

Tara's chat worker already had properties we did not want to break:

- A turn can be **picked up by another core copy** after a crash.
- Tool definitions are sent on **every model step**, including every subagent step.
- Tools carry an `ask_first` approval boundary that must never depend on retrieval.
- Conditional tools depend on the account and environment (E2B, Lightsail, storage, MCP, search provider, device).
- The model provider accepts at most **256** function definitions per request.
- Prompt caching works best when the stable prefix does not change.

So the design had to answer four questions:

1. Which tools are always sent?
2. How does the model find and load the rest?
3. Where does the loaded state live so a crash or retry does not lose it?
4. How do we prevent loading from becoming a permission grant?

---

## What we built

### 1. A small pinned core

`ChatTools::pinned()` now returns the small set sent on every step:

- Orbit screen control: `open_app`, `close_app`
- Notes: `list_notes`, `read_note`, `write_note`, `update_note`
- Spaces: `list_spaces`, `read_space`, `write_space_page`
- Artifacts: `list_artifacts`, `read_artifact`, `create_artifact`, `edit_artifact`
- Skills: `skills_installed`, `skills_read`
- Attachments: `list_attachments` when storage is configured
- Vault: `list_secrets`, `ask_for_secret`
- Search: `web_search` when a provider is configured

Conditional tools are filtered exactly as before. The pinned list is stable and small.

### 2. Catalog metadata

`ToolSpec` gained an `area` field. Every tool now declares the app or area it belongs to (`calendar`, `notes`, `platform`, `sandbox`, `code`, `mcp`, and so on). Search ranks by:

- exact or prefix name match
- area match
- token overlap in the name and description
- phrase match in the description

The result is a compact card, never a full JSON schema:

```json
{
  "name": "email_send",
  "area": "platform.email",
  "description": "Send an email from the person's address.",
  "askFirst": true,
  "loaded": false
}
```

### 3. Three meta-tools

When progressive loading is enabled, the worker adds:

- **`search_tools(query, limit?)`** — searches only the tools available to this account and chat. It hides `ask_first` tools when the person cannot be asked. It returns up to 10 compact cards, default 6, marking tools already loaded in the session.
- **`load_tools(names[])`** — validates exact names against the catalog, applies the session's load limit, and reports what was loaded, what was already available, and what was skipped and why.
- **`unload_tools(names[])`** — removes tools loaded earlier in the session, freeing room for others; pinned tools cannot be unloaded. A tool can be loaded again later with `load_tools`.

Loaded tools are appended to the **next** step and stay available for the rest of the chat session until unloaded.

### 4. Loaded state lives in saved messages, not process memory

The worker does not keep a per-user or per-session tool set in RAM. `load_tools` and `unload_tools` calls are already part of the assistant messages saved in `core.message`. On every step, the worker replays those saved calls from the chat's main turns deterministically:

```text
saved assistant messages (main turns of this chat)
  -> find load_tools / unload_tools calls in order
  -> validate names against catalog + approval policy
  -> apply max-load limit and removals
  -> build the loaded set for this step
```

That gives us:

- **Crash recovery for free.** A new worker taking over a turn sees the same calls and offers the same tools.
- **No new table or migration.**
- **Session isolation.** Loaded tools stay for the whole chat session until unloaded; a new chat starts with only the pinned core again. Subagents replay only their own turn. Earlier replies' meta-tool calls and answers are hidden from the history the model reads (`store::forget_tool_loading`).
- **A hard cap.** At most **32** tools can be loaded in a chat session, at most **8** names per call; `unload_tools` frees a slot. The pinned core plus loaded tools stays far below 256.

### 5. Loading is not permission

Progressive loading changes what is **sent**, not what is **allowed**:

- `search_tools` only searches tools available to this account, environment, and reply.
- `load_tools` refuses unknown names, unavailable tools, `ask_first` tools when the person cannot be asked, and anything over the cap.
- Execution is gated too. If the model invents a call to a catalog tool it has not loaded, the worker refuses it before any approval question is asked:

  > That tool is not loaded for this chat. Use search_tools to find it, then load_tools, and call it on the next step. If it was unloaded, load it again the same way.

- Once a tool is loaded, its normal `ask_first` / approval policy still applies.

### 6. Cache-friendly ordering

The tool order is:

```text
pinned tools  ->  search_tools/load_tools  ->  worker tools  ->  loaded tools
```

The pinned prefix and worker tools stay stable. Newly loaded tools are appended at the end, so loading a tool does not reshuffle the earlier definitions.

### 7. The UI now tells the truth

`context_status`, the Context panel report, and `core.context_step` now count what is actually offered: pinned tools plus tools loaded for the current reply. The tool brief explains the discovery flow and tells the model not to call tools that are not loaded.

---

## Results

Measured on the local stack with the same model (`nexus-auto`) and the same tool catalog:

| Metric | Before | After | Change |
|---|---:|---:|---:|
| Tools sent per step | **256** (truncated from ~292) | **24** | **-90.6%** |
| Tool-definition tokens per step | **42,084** | **5,542** | **-86.8%** |
| Tool tokens saved per step | — | **36,542** | — |
| Tools after loading one tool | — | **25 / 5,686 tokens** | +144 tokens for `get_usage` |

Token counts are Tara's byte-based estimate (`context::tokens`, about 3 bytes per token), recorded in `core.context_step`. They are not provider-reported token counts.

We also ran a real model turn that needed an unpinned tool. The model called:

```text
search_tools  ->  load_tools  ->  get_usage
```

All three succeeded. The turn took four steps, and the tool count moved from 24 to 25 only after `get_usage` was loaded. The user got their paid credit answer without the model ever receiving the other ~268 tool definitions.

---

## Tests

The change is covered at three levels:

- **Unit tests** in `crates/chat/src/tool_catalog.rs`:
  - search ranks by name, area, and description
  - `ask_first` tools are hidden when asking is impossible
  - loading is deterministic from saved messages
  - loading is capped at 32 tools per chat session, and unloading frees a slot
  - skipped names report why
- **Integration test** in `crates/chat/tests/chat.rs` with a fake model and real Postgres/Redis:
  - an unloaded tool cannot run
  - `search_tools` finds a tool and `load_tools` adds it to the next step
  - loaded tools stay for later replies in the same chat and reset in a new chat
  - `unload_tools` removes one, pinned tools cannot be unloaded, and it can be loaded again
- **Existing approval tests** still pass unchanged: loading does not bypass `ask_first`.

---

## What this does not solve yet

Progressive loading removes the flat-list tax, but it is a foundation, not the end state:

- **Search is lexical today.** It uses name, area, and description tokens. A hybrid BM25 + embedding retriever should improve recall for vague requests like "help me follow up with a customer".
- **No automatic pre-router yet.** Obvious requests ("check my calendar") could preload a namespace without a search round trip.
- **Tool merging is still open.** Some apps have large CRUD surfaces (Platform 50, Code 17, Reviews 16, Gather 13, Markets 13, ERP 12). Search makes them cheaper to keep, but merging overlapping operations would still improve selection.
- **Missing apps are still missing from chat.** Brain, Audit, Deployments, Live, Distributor, and Tarafold have crate-level tool specs that are not wired into `ChatTools::list()`. They should be added deliberately or kept out of the catalog, not left in a half-advertised state.
- **No evaluation set yet.** We need a Tara-specific set of real requests with expected required tools, measured in shadow mode before and after rollout: recall@k, task success, wrong-tool calls, tokens per turn, latency, and cache hit rate.
- **MCP and third-party tool schemas need stronger provenance.** Built-in tools come from our crates and are trusted. Third-party MCP tools should be treated as untrusted input: schema hashes, allowlists, and user review when a tool definition changes.
- **Provider-native deferred loading** could be added later as an optimization for providers that support it, while keeping the harness-side catalog as the cross-provider source of truth.

---

## Files changed

| File | Change |
|---|---|
| `crates/chat/src/tool_catalog.rs` | Search, load simulation, meta-tool schemas, caps, tests |
| `crates/chat/src/lib.rs` | `ToolSpec.area`, `Tools::pinned()`, module wiring |
| `crates/chat/src/worker.rs` | Progressive tool surface, meta-tool execution, execution gate, cache-friendly order |
| `crates/chat/src/report.rs` | Context report uses the actual offered tool surface |
| `crates/chat/src/selfview.rs` | `context_status` counts actual offered tools and explains loading |
| `services/core/src/chat_tools.rs` | Pinned list, `area` on every tool, updated tool brief |
| `crates/chat/tests/chat.rs` | End-to-end progressive loading test |
| `crates/chat/tests/load.rs` | `ToolSpec` test fixture update |

---

## References

- Dynamic Tool Dependency Retrieval (DTDR) — ACL Findings 2026: <https://aclanthology.org/2026.findings-acl.1680>
- Dynamic ReAct: Scalable Tool Selection for Large-Scale MCP Environments: <https://arxiv.org/html/2509.20386>
- MCP-Zero: Active Tool Discovery for Autonomous LLM Agents: <https://arxiv.org/html/2506.01056>
- ToolScope: Enhancing LLM Agent Tool Use through Tool Merging and Context-Aware Filtering — ACL 2026: <https://aclanthology.org/2026.acl-long.1573>
- RAG-MCP: Mitigating Prompt Bloat in LLM Tool Selection: <https://arxiv.org/abs/2505.03275>
- ToolRet: A Comprehensive Benchmark for Evaluating Tool Retrieval: <https://arxiv.org/abs/2503.01763>
- Model Context Protocol — Client Best Practices, Progressive Tool Discovery: <https://modelcontextprotocol.io/docs/develop/clients/client-best-practices>
- OpenAI API — Tool search: <https://developers.openai.com/api/docs/guides/tools-tool-search>
- Anthropic — Tool search tool: <https://platform.claude.com/docs/en/agents-and-tools/tool-use/tool-search-tool>
- OWASP MCP Security Cheat Sheet: <https://cheatsheetseries.owasp.org/cheatsheets/MCP_Security_Cheat_Sheet.html>
