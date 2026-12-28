import { describe, expect, test } from "bun:test";
import { asksForMessage, DEFAULT_THREAD_STYLE, THREAD_STYLE_FIELDS, THREAD_STYLE_PRESETS, liveParts, callWords, isMoved, presetOf, replyParts, threadParts, threadStyle, withStep, type ChatView, type ThreadStyle } from "@tara/sdk";

import { createChatStyleStore } from "@/stores/chat-style-store";

const view: Pick<ChatView, "messages" | "turns"> = {
  messages: [
    { id: "1", turn: "t", role: "user", text: "hi", tools: [], at: "2026-01-15T09:30:00Z" },
    {
      id: "2", turn: "t", role: "assistant", text: "", at: "2026-01-15T09:30:01Z", model: "m", ms: 1000, usage: { total_tokens: 600 }, reasoning: "[REDACTED]",
      tools: ["web__search", "spawn_agent", "ask_user", "send"], calls: [{ id: "a", name: "web__search", arguments: "{}" }, { id: "b", name: "send", arguments: "{}" }],
    },
    { id: "3", turn: "t", role: "assistant", text: "done", at: "2026-01-15T09:30:02Z", model: "m", ms: 2000, usage: { total_tokens: 900 }, tools: ["spawn_agent"], reasoning: "think [REDACTED]" },
  ],
  turns: [{ id: "t", status: "done", error: null, agents: [], model: "m", effort: null, created_at: "", finished_at: null, asks: [{ call: "b", state: "allowed", kind: "approval", tool: "send", arguments: {} }] }],
};
const style = (changes: Partial<ThreadStyle>) => ({ ...DEFAULT_THREAD_STYLE, ...changes });

describe("the shared chat style", () => {
  test("every preset is whole, and anything unknown becomes the default", () => {
    for (const preset of THREAD_STYLE_PRESETS) {
      expect(threadStyle(preset.style)).toEqual(preset.style);
      expect(Object.keys(preset.style)).toHaveLength(THREAD_STYLE_FIELDS.length);
      expect(presetOf(preset.style)).toBe(preset.id);
    }
    expect(threadStyle(null)).toEqual(DEFAULT_THREAD_STYLE);
    expect(threadStyle({ tools: "off", textSize: "huge", extra: 1 })).toEqual(style({ tools: "off" }));
    expect(presetOf(style({ time: true }))).toBeNull();
  });

  test("decides what a reply shows", () => {
    const all = style({ tools: "details", model: true, stats: true, reasoning: "open" });
    const first = replyParts(view, 1, all);
    expect(first.reasoning).toBeUndefined();
    // Subagents, questions and approvals have their own places.
    expect(first.tools?.names).toEqual(["web.search"]);
    expect(first.tools?.calls?.map((call) => call.id)).toEqual(["a"]);
    expect([first.agents, first.copy, first.meta]).toEqual([true, false, []]);
    const last = replyParts(view, 2, all);
    expect([last.reasoning?.text, last.reasoning?.open, last.agents, last.copy]).toEqual(["think", true, false, true]);
    expect(last.meta).toEqual(["m", "3.0 s", "1,500 tokens"]);
    expect(last.said).toBe("done");

    const quiet = style({ reasoning: "off", tools: "off", agents: false, copy: false, speak: false });
    for (let at = 0; at < view.messages.length; at += 1) expect(replyParts(view, at, quiet)).toEqual({ agents: false, meta: [], copy: false, speak: false });
    expect(replyParts(view, 0, style({ time: true })).meta).toHaveLength(1);
  });

  test("the work folds into one line, and what matters stays out of it", () => {
    const long = "A real answer. ".repeat(40);
    const messages: ChatView["messages"] = [
      { id: "u", turn: "t", role: "user", text: "find it", tools: [], at: "" },
      { id: "a", turn: "t", role: "assistant", text: "Let me look.", tools: ["list_notes", "search"], at: "", ms: 2000, reasoning: "hm", calls: [
        { id: "1", name: "list_notes", arguments: "{}", started_at: "2026-01-15T09:30:00Z", finished_at: "2026-01-15T09:30:03Z" },
        { id: "2", name: "search", arguments: "{}", started_at: "2026-01-15T09:30:00Z", finished_at: "2026-01-15T09:30:05Z" },
      ] },
      { id: "b", turn: "t", role: "assistant", text: long, tools: ["send"], at: "", ms: 3000, calls: [{ id: "3", name: "send", arguments: "{}", started_at: "2026-01-15T09:30:00Z", finished_at: "2026-01-15T10:30:00Z" }] },
      { id: "c", turn: "t", role: "assistant", text: "Found it.", tools: [], at: "", ms: 1000, reasoning: "good" },
    ];
    const chat = (status: ChatView["turns"][number]["status"]): Pick<ChatView, "messages" | "turns"> => ({ messages, turns: [{
      id: "t", status, error: null, agents: [], model: "m", effort: null, created_at: "", finished_at: null, asks: [{ call: "3", state: "allowed", kind: "approval", tool: "send", arguments: {} }],
    }] });
    const fold = style({ work: "folded" });
    const first = threadParts(chat("done"), 1, fold);
    // 6 s of model, 5 s of tools side by side; the hour spent waiting for a yes is not work.
    expect(first.work?.label).toBe("Worked for 11 s · 2 steps");
    expect(first.work?.steps.map((step) => [step.id, !!step.reasoning, step.text, step.tools?.names])).toEqual([["a", true, "Let me look.", ["list_notes", "search"]], ["c", true, undefined, undefined]]);
    expect([first.textFolded, first.reasoning, first.tools]).toEqual([true, undefined, undefined]);
    const [middle, last] = [threadParts(chat("done"), 2, fold), threadParts(chat("done"), 3, fold)];
    expect([middle.work, middle.textFolded, last.work, last.textFolded, last.reasoning, last.copy]).toEqual([undefined, undefined, undefined, undefined, undefined, true]);
    expect(last.said).toContain("Let me look.");
    for (const open of ["running", "waiting"] as const) expect(threadParts(chat(open), 1, fold).work?.label).toBe("Working · 2 steps");
    // What a style hides stays hidden inside the fold too.
    expect(threadParts(chat("done"), 1, style({ work: "folded", tools: "off", reasoning: "off" })).work).toEqual({ label: "Worked for 11 s", steps: [{ id: "a", text: "Let me look." }] });
    // Step by step, and a plain answer, are as they were.
    for (let at = 0; at < messages.length; at += 1) expect(threadParts(chat("done"), at, DEFAULT_THREAD_STYLE)).toEqual(replyParts(chat("done"), at, DEFAULT_THREAD_STYLE));
    const plain = { messages: [messages[0], messages[3]], turns: chat("done").turns };
    expect(threadParts(plain, 1, fold)).toEqual(replyParts(plain, 1, fold));
  });

  test("questions and approvals stay at the message whose call asked for them", () => {
    const withAsks: Pick<ChatView, "messages" | "turns"> = {
      messages: [
        { id: "u", turn: "t", role: "user", text: "do it", tools: [], at: "" },
        { id: "a", turn: "t", role: "assistant", text: "", tools: ["add_fellow_task"], at: "", calls: [{ id: "c1", name: "add_fellow_task", arguments: "{}" }] },
        { id: "b", turn: "t", role: "assistant", text: "Done", tools: [], at: "", calls: [] },
      ],
      turns: [{
        id: "t", status: "done", error: null, agents: [], model: "m", effort: null, created_at: "", finished_at: null,
        asks: [
          { call: "c1", state: "allowed", kind: "approval", tool: "add_fellow_task", arguments: {} },
          { call: "legacy", state: "answered", kind: "question", question: "Old ask?", options: [] },
        ],
      }],
    };
    expect(asksForMessage(withAsks.messages[0], withAsks.messages, withAsks.turns[0])).toEqual([]);
    expect(asksForMessage(withAsks.messages[1], withAsks.messages, withAsks.turns[0]).map((ask) => ask.call)).toEqual(["c1"]);
    // An ask with no matching call stays on the last assistant message rather than disappearing.
    expect(asksForMessage(withAsks.messages[2], withAsks.messages, withAsks.turns[0]).map((ask) => ask.call)).toEqual(["legacy"]);
  });

  test("a change shows at once, is saved in order, and a slow read does not undo it", async () => {
    const saved: Partial<ThreadStyle>[] = [];
    let answer: (value: ThreadStyle) => void = () => {};
    let failing = false;
    const kept = new Map<string, string>();
    const store = createChatStyleStore({
      api: {
        style: () => new Promise<ThreadStyle>((resolve) => { answer = resolve; }),
        saveStyle: async (changes) => {
          if (failing) throw new Error("offline");
          saved.push(changes);
          return style(changes);
        },
      },
      storage: () => ({ getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => void kept.set(key, value) }),
    });
    const loading = store.getState().load("one");
    const first = store.getState().change({ tools: "off" });
    const second = store.getState().change({ time: true });
    expect(store.getState().style).toEqual(style({ tools: "off", time: true }));
    answer(DEFAULT_THREAD_STYLE);
    await Promise.all([loading, first, second]);
    expect(saved).toEqual([{ tools: "off" }, { time: true }]);
    expect([store.getState().style.tools, store.getState().status]).toEqual(["off", "saved"]);

    failing = true;
    await store.getState().change({ time: false });
    expect(store.getState().status).toBe("failed");
    // Another account never starts from this one's choices.
    void store.getState().load("two");
    expect(store.getState().style).toEqual(DEFAULT_THREAD_STYLE);
  });
});

describe("a reply while it is being made", () => {
  const thinking = { text: "", reasoning: "Let me look [REDACTED]", steps: [] };
  const writing = { text: "Here it is", reasoning: "Let me look", steps: [{ call: "a", name: "web__search", state: "done" as const }, { call: "b", name: "spawn_agent", state: "running" as const }] };

  test("thinking streams open, then folds once words begin unless saved reasoning is open", () => {
    expect(liveParts(thinking, style({ live: "thinking" }))).toEqual({ reasoning: { text: "Let me look", open: true }, steps: [], status: undefined });
    expect(liveParts(writing, style({ live: "thinking" })).reasoning).toEqual({ text: "Let me look", open: false });
    expect(liveParts(writing, style({ live: "thinking", reasoning: "open" })).reasoning?.open).toBe(true);
  });

  test("each level shows only what it promises, and the working line is never lost", () => {
    expect(liveParts(thinking, style({ live: "folded" }))).toEqual({ reasoning: { text: "Let me look", open: false }, steps: [], status: "Thinking…" });
    expect(liveParts(thinking, style({ live: "words" }))).toEqual({ steps: [], status: "Thinking…" });
    expect(liveParts(writing, style({ live: "words" }))).toEqual({ text: "Here it is", steps: [{ call: "a", label: "web.search", state: "done" }], status: undefined });
    expect(liveParts(writing, style({ live: "done" }))).toEqual({ steps: [], status: "Writing…" });
    expect(liveParts({ text: "", reasoning: "", steps: [] }, style({ live: "done" })).status).toBe("Tuning in…");
  });

  test("a tool at work names itself; tools off hides the list, not the status", () => {
    const using = { text: "", reasoning: "", steps: [{ call: "a", name: "web__search", state: "running" as const }] };
    expect(liveParts(using, style({ live: "words", tools: "off" }))).toEqual({ steps: [], status: "Using web.search…" });
    expect(liveParts(using, style({ live: "done" })).status).toBe("Using web.search…");
  });

  test("a call says what it does, not only the name of the tool", () => {
    const colab = JSON.stringify({ connector: "colab", tool: "create_runtime", arguments: { spec: { accelerator: "T4" } } });
    expect(callWords("connector_act", colab)).toEqual({ label: "Google Colab · create runtime" });
    expect(callWords("connector_act", JSON.stringify({ connector: "colab", tool: "execute_code", arguments: { sessionId: "s-1", code: "print(1)\nprint(2)" } }))).toEqual({ label: "Google Colab · execute code", detail: "print(1) print(2)" });
    expect(callWords("run_command", JSON.stringify({ sandboxId: "abc", command: "bun  test" }))).toEqual({ label: "run_command", detail: "bun test" });
    expect(callWords("connector_read", JSON.stringify({ connector: "google-contacts", tool: "search_contacts", arguments: { query: "Anna" } }))).toEqual({ label: "Google Contacts · search contacts", detail: "Anna" });
    // Cut in the middle, empty, or not there at all.
    expect(callWords("connector_act", colab.slice(0, 60)).label).toBe("Google Colab · create runtime");
    expect([callWords("list_notes", "{}"), callWords("list_notes"), callWords("web__search", "")]).toEqual([{ label: "list_notes" }, { label: "list_notes" }, { label: "web.search" }]);
  });

  test("a step keeps what it was given when it ends, and says when it went to the background", () => {
    const begun = withStep([], { type: "tool", name: "run_command", call: "a", status: "started", arguments: '{"command":"ls"}', at: 5 });
    expect(begun).toEqual([{ call: "a", name: "run_command", state: "running", arguments: '{"command":"ls"}', since: 5 }]);
    expect(withStep(begun, { type: "tool", name: "run_command", call: "a", status: "done", job: "j" })).toEqual([{ ...begun[0], state: "done", moved: true }]);
    expect([isMoved('{"background":true,"job":"j","note":"…"}'), isMoved('{"exitCode":0}'), isMoved(undefined)]).toEqual([true, false, false]);
  });
});
