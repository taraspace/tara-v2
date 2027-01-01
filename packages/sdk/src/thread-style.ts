/**
 * How a person wants their chat thread to look, the same on every client. `thread-style.json` is the spec (fields,
 * allowed values, presets): the core checks saves against it, and screens build their editor from it. What a reply
 * shows is decided here too (`replyParts`), so web, CLI and mobile cannot drift apart. See docs/chat-style.md.
 *
 * Never hidden by any style: the words, pictures, artifacts, questions and approvals, and errors.
 */
import type { ChatAsk, ChatEvent, ChatMessage, ChatToolCall, ChatTurn, ChatView } from "./chat";
import spec from "./thread-style.json";

export type ThreadStyle = {
  userStyle: "pill" | "plain" | "wash" | "rail" | "bar";
  textSize: "s" | "m" | "l";
  spacing: "compact" | "normal" | "roomy";
  width: "normal" | "wide";
  live: "thinking" | "words" | "folded" | "done";
  /** `folded`: thinking, tools and short notes on the way sit under one "Worked for 12 s" line. */
  work: "steps" | "folded";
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

const words = (name: string) => name.replace(/[_-]+/g, " ").trim();
const oneLine = (text: string, most = 160) => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > most ? `${flat.slice(0, most - 1)}…` : flat;
};
/** Names of services as they write them, where a capital letter for each word is not enough. */
const SERVICES: Record<string, string> = { colab: "Google Colab", github: "GitHub" };
const serviceName = (id: string) => SERVICES[id] ?? id.split("-").map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(" ");

/**
 * What a call is doing, for a person: `connector_act` says nothing, "Google Colab · create runtime" does. `detail` is the
 * most telling thing it was given (the command, the search). The arguments may be missing or cut off.
 */
export function callWords(name: string, given?: string): { label: string; detail?: string } {
  let value: unknown;
  try { value = given ? JSON.parse(given) : undefined; } catch { /* only its start, or not JSON */ }
  const fields = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
  if (!fields) {
    // A long call is cut in the middle: the service and tool are at its start.
    const at = (key: string) => given?.match(new RegExp(`"${key}"\\s*:\\s*"([^"\\\\]{1,80})"`))?.[1];
    const [service, tool] = [at("connector") ?? at("server"), at("tool")];
    if (service && tool) return { label: `${serviceName(service)} · ${words(tool)}` };
    const start = given && given !== "{}" ? oneLine(given) : "";
    return { label: toolLabel(name), ...(start ? { detail: start } : {}) };
  }
  const service = fields.connector ?? fields.server;
  const inside = fields.arguments && typeof fields.arguments === "object" ? fields.arguments as Record<string, unknown> : undefined;
  const telling = (from: Record<string, unknown>) => {
    // The command or the code before an id or a folder.
    const first = ["command", "code", "query", "q", "search", "prompt", "title", "name", "path", "url"].map((key) => from[key]).find((item) => typeof item === "string" && item.trim())
      ?? Object.entries(from).find(([key, item]) => typeof item === "string" && item.trim() && !/id$/i.test(key))?.[1];
    return typeof first === "string" ? { detail: oneLine(first) } : {};
  };
  if (typeof service === "string" && service && typeof fields.tool === "string") {
    return { label: `${serviceName(service)} · ${words(fields.tool)}`, ...telling(inside ?? {}) };
  }
  return { label: toolLabel(name), ...telling(fields) };
}

/** A call's saved answer when it went on in the background instead of ending. */
export const isMoved = (result: string | undefined) => !!result && /^\{"background":true,"job":/.test(result);

/** What one message of a reply did, inside the fold. */
export type WorkStep = Pick<ReplyParts, "reasoning" | "tools"> & { id: string; text?: string };

export type ReplyParts = {
  /** Everything the reply did, under one line. On the reply's first message only (`threadParts`). */
  work?: { label: string; steps: WorkStep[] };
  /** This message's words are inside the fold. */
  textFolded?: boolean;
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

/** Words on the way up to this long are a note ("Let me look around"). Longer ones are an answer and stay in sight. */
const NOTE = 300;

const lasted = (ms: number) => {
  const whole = Math.max(1, Math.round(ms / 1000));
  return whole < 60 ? `${whole} s` : `${Math.floor(whole / 60)} min${whole % 60 ? ` ${whole % 60} s` : ""}`;
};

/** Time spent on a reply: its model calls, and the tools between them (which run side by side). Waiting for the person is not work. */
function worked(replies: ChatMessage[], turn: ChatTurn | undefined) {
  const asked = new Set((turn?.asks ?? []).map((ask) => ask.call));
  return replies.reduce((sum, { ms, calls }) => {
    const ran = (calls ?? []).filter((call) => !asked.has(call.id) && call.started_at && call.finished_at);
    const tools = ran.length ? Math.max(...ran.map((call) => Date.parse(call.finished_at!))) - Math.min(...ran.map((call) => Date.parse(call.started_at!))) : 0;
    return sum + (ms ?? 0) + (Number.isFinite(tools) ? Math.max(0, tools) : 0);
  }, 0);
}

/**
 * `replyParts` for a screen that can fold: under `work: "folded"` a reply's thinking, tools and short notes move into one
 * line on its first message. The last words, long words, questions, artifacts and subagents never fold. A terminal cannot
 * unfold, so the CLI draws `replyParts`.
 */
export function threadParts(view: Pick<ChatView, "messages" | "turns">, at: number, style: ThreadStyle): ReplyParts {
  const parts = replyParts(view, at, style);
  const message = view.messages[at];
  if (style.work !== "folded" || message.role !== "assistant" || message.fellowUpdate) return parts;
  const replies = view.messages.filter((other) => other.turn === message.turn && other.role === "assistant" && !other.fellowUpdate);
  // A plain answer has nothing to fold but its own thinking, which has a fold already.
  if (!replies.some((other) => other.tools?.length)) return parts;
  const lastWords = replies.filter((other) => other.text.trim()).at(-1);
  const isNote = (other: ChatMessage) => other !== lastWords && !!other.text.trim() && other.text.length <= NOTE;

  const { reasoning: _reasoning, tools: _tools, ...rest } = parts;
  const shown: ReplyParts = isNote(message) ? { ...rest, textFolded: true } : rest;
  if (replies[0] !== message) return shown;

  const steps = replies.map((other): WorkStep => {
    const { reasoning, tools } = other === message ? parts : replyParts(view, view.messages.indexOf(other), style);
    return { id: other.id, ...(reasoning ? { reasoning } : {}), ...(isNote(other) ? { text: other.text } : {}), ...(tools ? { tools } : {}) };
  }).filter((step) => step.reasoning || step.text || step.tools);
  if (!steps.length) return shown;
  const turn = view.turns.find((other) => other.id === message.turn);
  const ms = worked(replies, turn);
  const used = steps.reduce((sum, step) => sum + (step.tools?.names.length ?? 0), 0);
  const label = turn && ["queued", "running", "waiting"].includes(turn.status) ? "Working" : ms ? `Worked for ${lasted(ms)}` : "Worked";
  return { ...shown, work: { label: used ? `${label} · ${used} ${used === 1 ? "step" : "steps"}` : label, steps } };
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
export type LiveReply = { text: string; reasoning: string; steps: LiveStep[]; /** The reply these belong to. */ turn?: string; /** The file being written now. */ writing?: string };

export type LiveStep = {
  call: string;
  name: string;
  state: "running" | "done" | "failed";
  /** What it was given; only the start when long. */
  arguments?: string;
  /** When it started, in milliseconds since 1970. */
  since?: number;
  /** It goes on in the background. */
  moved?: boolean;
};

/** The steps after one more word about a call. */
export function withStep(steps: LiveStep[], event: Extract<ChatEvent, { type: "tool" }>): LiveStep[] {
  const before = steps.find((step) => step.call === event.call);
  const step: LiveStep = {
    ...before, call: event.call, name: event.name, state: event.status === "started" ? "running" : event.status,
    ...(event.arguments === undefined ? {} : { arguments: event.arguments }), ...(event.at === undefined ? {} : { since: event.at }), ...(event.job ? { moved: true } : {}),
  };
  return before ? steps.map((other) => (other === before ? step : other)) : [...steps, step];
}

export type LiveParts = {
  reasoning?: { text: string; open: boolean };
  /** The words so far. Absent under `done`: they show once the reply is saved. */
  text?: string;
  /** Tools used so far, in order. */
  steps: (Pick<LiveStep, "call" | "state" | "since" | "moved" | "arguments"> & ReturnType<typeof callWords>)[];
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
    parts.steps = steps.filter((step) => step.name !== "spawn_agent" && step.name !== "ask_user").map(({ call, name, state, since, moved, arguments: given }) => ({ ...callWords(name ?? "tool", given), call, state, since, moved, arguments: given }));
  }
  // The newest thing she does, so it is said even under words already shown.
  if (live.writing) parts.status = `Writing ${live.writing}…`;
  else if (running) parts.status = `Using ${callWords(running.name ?? "tool", running.arguments).label}…`;
  else if (writing || parts.reasoning?.open) parts.status = undefined;
  else if (style.live === "done" && live.text) parts.status = "Writing…";
  else if (reasoning) parts.status = "Thinking…";
  else parts.status = "Tuning in…";
  return parts;
}
