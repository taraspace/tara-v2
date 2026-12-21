/**
 * How a person wants their chat thread to look, the same on every client. `thread-style.json` is the spec (fields,
 * allowed values, presets): the core checks saves against it, and screens build their editor from it. What a reply
 * shows is decided here too (`replyParts`), so web, CLI and mobile cannot drift apart. See docs/chat-style.md.
 *
 * Never hidden by any style: the words, pictures, artifacts, questions and approvals, and errors.
 */
import type { ChatAsk, ChatMessage, ChatToolCall, ChatTurn, ChatView } from "./chat";
import spec from "./thread-style.json";

export type ThreadStyle = {
  userStyle: "pill" | "plain" | "wash" | "rail" | "bar";
  textSize: "s" | "m" | "l";
  spacing: "compact" | "normal" | "roomy";
  width: "normal" | "wide";
  live: "thinking" | "words" | "folded" | "done";
  reasoning: "open" | "collapsed" | "off";
  tools: "details" | "names" | "off";
  agents: boolean;
  model: boolean;
  time: boolean;
  stats: boolean;
  copy: boolean;
  speak: boolean;
};
export type ThreadStyleKey = keyof ThreadStyle;
export type ThreadStyleField = {
  key: ThreadStyleKey;
  group: string;
  label: string;
  values: { value: string | boolean; label: string }[];
  /** A terminal ignores it. */
  screensOnly?: boolean;
};
export type ThreadStylePreset = { id: string; label: string; note: string; style: ThreadStyle };

export const THREAD_STYLE_FIELDS = spec.fields as ThreadStyleField[];
export const THREAD_STYLE_PRESETS = spec.presets as ThreadStylePreset[];
export const DEFAULT_THREAD_STYLE: ThreadStyle = THREAD_STYLE_PRESETS.find((preset) => preset.id === spec.defaultPreset)!.style;

/** Whatever was stored or sent, as a whole style: unknown fields are dropped, missing and unknown values are the default. */
export function threadStyle(raw: unknown): ThreadStyle {
  const given = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return Object.fromEntries(
    THREAD_STYLE_FIELDS.map(({ key, values }) => [key, values.some(({ value }) => value === given[key]) ? given[key] : DEFAULT_THREAD_STYLE[key]]),
  ) as ThreadStyle;
}

/** The preset a style is exactly, or null for the person's own mix. */
export const presetOf = (style: ThreadStyle) => THREAD_STYLE_PRESETS.find((preset) => THREAD_STYLE_FIELDS.every(({ key }) => preset.style[key] === style[key]))?.id ?? null;

/** Reasoning as it may be shown: some providers send only a marker that it was withheld. */
export const shownReasoning = (text: string | undefined) => text?.replaceAll("[REDACTED]", "").trim() || undefined;

export const toolLabel = (name: string) => name.replace("__", ".");

export type ReplyParts = {
  reasoning?: { text: string; open: boolean; ms?: number };
  /** `calls` only when the style asks for details; older replies have names only. */
  tools?: { names: string[]; calls?: ChatToolCall[] };
  /** The turn's subagents are listed here. */
  agents: boolean;
  /** Short facts for one line, in order. */
  meta: string[];
  copy: boolean;
  speak: boolean;
  /** What copy and read aloud take: everything the reply said. */
  said?: string;
};

const clock = (at: string) => new Date(at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
export const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

/** What one message of a chat shows beside its words, under this style. */
export function replyParts(view: Pick<ChatView, "messages" | "turns">, at: number, style: ThreadStyle): ReplyParts {
  const message: ChatMessage = view.messages[at];
  const parts: ReplyParts = { agents: false, meta: [], copy: false, speak: false };
  const time = style.time && message.at ? [clock(message.at)] : [];
  if (message.role === "user") return { ...parts, meta: time };

  const turn = view.turns.find((other) => other.id === message.turn);
  const replies = view.messages.filter((other) => other.turn === message.turn && other.role === "assistant");

  const reasoning = style.reasoning === "off" ? undefined : shownReasoning(message.reasoning);
  if (reasoning) parts.reasoning = { text: reasoning, open: style.reasoning === "open", ms: message.reasoning_ms ?? undefined };

  // Subagents, questions and approvals have their own places. Anything missing is treated as empty, never thrown over.
  const asked = (name: string) => name === "spawn_agent" || name === "ask_user" || (turn?.asks ?? []).some((ask) => ask.kind === "approval" && ask.tool === name);
  const tools = message.tools ?? [];
  const names = tools.filter((name) => !asked(name));
  if (style.tools !== "off" && names.length) {
    const calls = style.tools === "details" ? message.calls?.filter((call) => !asked(call.name)) : undefined;
    parts.tools = { names: names.map(toolLabel), ...(calls?.length ? { calls } : {}) };
  }

  // Once, where the reply first asked for them.
  parts.agents = style.agents && tools.includes("spawn_agent") && replies.find((other) => (other.tools ?? []).includes("spawn_agent")) === message;

  // Actions and facts go once, under the reply's last message, for every model call it took.
  // Not while the reply is still going or waiting for an answer: more of it is coming below, and the totals would change.
  if (replies.at(-1) === message && !(turn && ["queued", "running", "waiting"].includes(turn.status))) {
    const said = replies.map((other) => other.text.trim()).filter(Boolean).join("\n\n");
    if (said && (style.copy || style.speak)) Object.assign(parts, { said, copy: style.copy, speak: style.speak });
    if (style.model && message.model) parts.meta.push(message.model);
    parts.meta.push(...time);
    if (style.stats) {
      const ms = replies.reduce((sum, other) => sum + (other.ms ?? 0), 0);
      const tokens = replies.reduce((sum, other) => sum + (other.usage?.total_tokens ?? 0), 0);
      if (ms) parts.meta.push(seconds(ms));
      if (tokens) parts.meta.push(`${tokens.toLocaleString("en-US")} tokens`);
    }
  }
  return parts;
}

/**
 * The questions, approvals and device calls that belong to one assistant message. They stay at the step whose tool
 * call asked for them, instead of being pulled to the last message of the turn as later thinking steps arrive.
 * An ask with no matching call (an older reply) still falls back to the turn's last assistant message so it is never lost.
 */
export function asksForMessage(message: ChatMessage, messages: ChatMessage[], turn: ChatTurn | undefined): ChatAsk[] {
  if (!turn || message.role !== "assistant") return [];
  const replies = messages.filter((other) => other.turn === message.turn && other.role === "assistant");
  const own = new Set((message.calls ?? []).map((call) => call.id));
  const placed = new Set(replies.flatMap((other) => (other.calls ?? []).map((call) => call.id)));
  const last = replies.at(-1) === message;
  return (turn.asks ?? []).filter((ask) => own.has(ask.call) || (last && !placed.has(ask.call)));
}

/** A reply while it is being made, as the stream has delivered it so far. */
export type LiveReply = { text: string; reasoning: string; steps: { call: string; name: string; state: "running" | "done" | "failed" }[] };

export type LiveParts = {
  reasoning?: { text: string; open: boolean };
  /** The words so far. Absent under `done`: they show once the reply is saved. */
  text?: string;
  /** Tools used so far, in order. */
  steps: { label: string; state: LiveReply["steps"][number]["state"] }[];
  /** The line that says Tara is working, when nothing else shows it. */
  status?: string;
};

/**
 * What a reply shows while it is being made. `live` decides, not `reasoning`, which is for saved replies:
 * `thinking` streams the reasoning open and folds it once words begin (unless `reasoning` is `open`),
 * `words` shows steps and words, `folded` keeps the reasoning in a closed fold, `done` shows only that Tara is working.
 * The sign that Tara is working is never hidden; `tools: "off"` hides the list of steps, not the status line.
 */
export function liveParts(live: LiveReply, style: ThreadStyle): LiveParts {
  const parts: LiveParts = { steps: [] };
  const steps = live.steps ?? [];
  const running = [...steps].reverse().find((step) => step.state === "running" && step.name !== "spawn_agent" && step.name !== "ask_user");
  const reasoning = shownReasoning(live.reasoning);
  const writing = style.live !== "done" && !!live.text;
  if (reasoning && (style.live === "thinking" || style.live === "folded")) {
    parts.reasoning = { text: reasoning, open: style.live === "thinking" && (!live.text || style.reasoning === "open") };
  }
  if (writing) parts.text = live.text;
  if (style.live !== "done" && style.tools !== "off") {
    parts.steps = steps.filter((step) => step.name !== "spawn_agent" && step.name !== "ask_user").map((step) => ({ label: toolLabel(step.name ?? "tool"), state: step.state }));
  }
  if (running) parts.status = `Using ${toolLabel(running.name ?? "tool")}…`;
  else if (writing || parts.reasoning?.open) parts.status = undefined;
  else if (style.live === "done" && live.text) parts.status = "Writing…";
  else if (reasoning) parts.status = "Thinking…";
  else parts.status = "Tuning in…";
  return parts;
}
