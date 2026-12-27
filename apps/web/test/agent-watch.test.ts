import { expect, test } from "bun:test";
import type { ChatAgentView, ChatEvent } from "@tara/sdk";

import { watchAgent, type AgentLive } from "@/lib/chat/agent";
import { createPanelStore } from "@/stores/panel-store";

const view = (status: ChatAgentView["status"], messages = 1) => ({ id: "a", status, messages: Array.from({ length: messages }, () => ({})) }) as unknown as ChatAgentView;

test("a subagent is followed live: thinking, tools with what they gave back, then what was saved", async () => {
  const reads = [view("running"), view("running", 2), view("done", 3)];
  const events: ChatEvent[] = [
    { type: "reasoning", text: "let me " }, { type: "reasoning", text: "look" },
    { type: "saved" },
    { type: "tool", name: "run_command", call: "c", status: "started", arguments: "{\"command\":\"ls\"}" },
    { type: "tool", name: "run_command", call: "c", status: "done", result: "a.txt" },
    { type: "end", status: "done", error: null },
  ];
  const seen: AgentLive[] = [];
  const views: number[] = [];
  await watchAgent({
    agent: async () => reads.shift()!,
    async *events() { yield* events; },
  }, "a", new AbortController().signal, (next) => views.push(next.messages.length), (live) => seen.push(live));
  expect(views).toEqual([1, 2, 3]);
  expect(seen.some((live) => live.reasoning === "let me look")).toBe(true);
  expect(seen.find((live) => live.calls[0])?.calls[0]).toMatchObject({ arguments: "{\"command\":\"ls\"}" });
  expect(seen.find((live) => live.calls[0]?.ok)?.calls[0]).toMatchObject({ arguments: "{\"command\":\"ls\"}", result: "a.txt" });
  expect(seen.at(-1)).toEqual({ reasoning: "", text: "", calls: [] });
});

test("a stream that breaks is taken up again, and a finished subagent is only read", async () => {
  let streams = 0;
  const reads = [view("running"), view("done")];
  await watchAgent({ agent: async () => reads.shift()!, async *events() { streams += 1; throw new Error("gone"); } }, "a", new AbortController().signal, () => {}, () => {}, 1);
  expect(streams).toBe(1);
});

test("subagents show over the open app and leave when another app or chat is opened", () => {
  const store = createPanelStore(() => undefined, () => undefined);
  const watching = { chat: "c", turn: "t", agent: "a" };
  store.getState().launch("notes");
  store.getState().watch(watching);
  expect(store.getState().active).toBe("notes");
  store.getState().launch("calendar");
  expect(store.getState().watching).toBeNull();
  store.getState().watch(watching);
  store.getState().enter("another");
  expect(store.getState().watching).toBeNull();
});
