import { describe, expect, test } from "bun:test";
import { liveParts, replyParts, type ChatView, type ThreadStyle } from "@tara/sdk";

// A thread must never blank the screen on odd shapes: missing fields render as empty, never throw.
const at = "2026-01-15T09:30:00Z";
const style = (changes: Partial<ThreadStyle>): ThreadStyle => ({
  userStyle: "pill",
  textSize: "m",
  spacing: "normal",
  width: "normal",
  live: "thinking",
  work: "steps",
  reasoning: "collapsed",
  tools: "names",
  agents: false,
  model: false,
  time: false,
  stats: false,
  copy: false,
  speak: false,
  ...changes,
});

const view = (messages: ChatView["messages"]): Pick<ChatView, "messages" | "turns"> => ({
  messages,
  turns: [{ id: "t", status: "done", error: null, agents: [], asks: [], model: "m", effort: null, created_at: at, finished_at: at }],
});

const assistant = (extra: Record<string, unknown> = {}) => ({
  id: "2",
  turn: "t",
  role: "assistant",
  text: "hi",
  tools: ["web_search"],
  at,
  reasoning: "Let me look",
  ...extra,
});

describe("thread rendering never throws on odd shapes", () => {
  for (const reasoning of ["open", "collapsed", "off"] as const) {
    test(`reasoning=${reasoning} tolerates missing fields`, () => {
      const look = style({ reasoning, tools: "details" });
      const shapes: Array<[string, Record<string, unknown>]> = [
        ["full", {}],
        ["no-tools", { tools: undefined }],
        ["no-reasoning", { reasoning: undefined }],
        ["empty-reasoning", { reasoning: "" }],
        ["redacted", { reasoning: "[REDACTED]" }],
        ["null-numbers", { ms: null, reasoning_ms: null }],
        ["no-calls", { calls: undefined }],
      ];
      for (const [name, extra] of shapes) {
        const message = assistant(extra) as unknown as ChatView["messages"][number];
        const parts = replyParts(view([message]), 0, look);
        expect(parts, name).toBeDefined();
        if (name === "redacted") expect(parts.reasoning).toBeUndefined();
        if (name === "full") {
          if (reasoning === "off") expect(parts.reasoning).toBeUndefined();
          else expect(parts.reasoning?.text).toBe("Let me look");
        }
      }
    });
  }

  test("live replies tolerate missing steps and names", () => {
    const look = style({});
    expect(() =>
      liveParts({ text: "", reasoning: "x", steps: undefined as never }, look),
    ).not.toThrow();
    expect(() =>
      liveParts(
        { text: "", reasoning: "", steps: [{ call: "a", name: undefined as never, state: "running" }] },
        look,
      ),
    ).not.toThrow();
  });
});
