/**
 * A signed-in person's chats on the core. Replies are made on the server: sending only saves the message, and
 * `events` only watches, so closing the app changes nothing. Only `stop` ends a reply.
 */
import type { ActionShow } from "./apps";
import type { TeamRef } from "./teams";
import { TaraError } from "./index";
import { threadStyle, type ThreadStyle } from "./thread-style";

export type TurnStatus = "queued" | "running" | "waiting" | "done" | "failed" | "stopped";
/** `asking`: a reply is waiting for this person. */
export type ChatSummary = {
  id: string; title: string; updated_at: string; working: boolean; asking: boolean;
  pinned?: boolean;
  /** Its newest reply ended in an error. */
  failed?: boolean;
  /** The reply being made, and the tool it runs now. */
  work?: { turn: string; since: string; doing: string | null } | null;
};
/**
 * A page of the list: the unpinned sessions after the cursor, newest first. `next` asks for the page after. The first
 * page's `also` has what must show however old it is: pinned, being worked on, asking, and the open one.
 */
export type ChatPage = { chats: ChatSummary[]; also?: ChatSummary[]; next?: string | null };
export type ChatArtifact = { id: string; title: string; version: number };
/** A picture a reply edited and saved: the file and the Space it is in. */
export type ChatPicture = { id: string; space: string; name: string };
/** Any other file a reply kept in a Space: a PDF, a 3D model, a video, a sound. */
export type ChatFile = ChatPicture;
/** How hard a model is asked to think. Not every model has the control. */
export type ChatEffort = "none" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";
/** One tool call. In a chat, long arguments and results are only their start (`cut`); `call` reads the whole. */
export type ChatToolCall = {
  id: string;
  name: string;
  /** JSON as the model wrote it, so it may not parse. */
  arguments: string;
  /** Absent until the call is over. */
  result?: string;
  /** These three are absent for a call that never ran: a refusal, or a question to the person. */
  ok?: boolean | null;
  started_at?: string;
  finished_at?: string | null;
  cut?: boolean;
};
/** A tool call that goes on in the background. When it ends, Tara reads the result in a reply of its own (`reply`). */
export type ChatJob = {
  id: string;
  chat: string;
  title: string;
  turn: string;
  call: string;
  tool: string;
  /** Only its start when long, so it may not parse. */
  arguments: string;
  status: "running" | "done" | "failed" | "stopped" | "interrupted";
  stopping: boolean;
  /** Tara has not been given the result yet, so a reply is still coming. */
  pending: boolean;
  reply: string | null;
  seen: boolean;
  result: string | null;
  started_at: string;
  ended_at: string | null;
};
export type ChatUsage = {
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
  prompt_tokens_details?: { cached_tokens?: number };
};
/** The small note a finished Fellow task run posts to the Fellow channel. */
export type FellowTaskUpdate = { taskId: string; task: string; run: number; sessionId: string; turnId: string };
export type ChatMessage = {
  id: string;
  turn: string;
  role: "user" | "assistant";
  text: string;
  /** Who wrote it, where several people write: a team's shared Fellow. */
  by?: string;
  /** Sent for the reply that was running then, not to wait for its end. */
  steer?: boolean;
  tools: string[];
  images?: string[];
  artifacts?: ChatArtifact[];
  pictures?: ChatPicture[];
  files?: ChatFile[];
  /** What this reply made or changed in an app, for a screen that did not open it by itself (a phone) to link to. */
  opens?: ActionShow[];
  /** Set on an assistant message the core posted in a Fellow channel after a task run finished. */
  fellowUpdate?: FellowTaskUpdate;
  /** The background jobs whose end this reply is about: nobody wrote the message it answers. */
  after?: Pick<ChatJob, "id" | "tool" | "status">[];
  /** ISO time it was saved. */
  at: string;
  // The rest is on replies only, and absent where the model or an older reply did not give it.
  model?: string;
  reasoning?: string;
  calls?: ChatToolCall[];
  finish_reason?: string | null;
  usage?: ChatUsage | null;
  request_id?: string | null;
  /** The whole model call, and the part of it spent reasoning. */
  ms?: number;
  reasoning_ms?: number | null;
  /** What the provider sent beyond the above (its reply id, timings, metrics), named as it named it. */
  extra?: Record<string, unknown>;
};
export type ChatAgent = {
  id: string;
  /** The tool call that started it. */
  call: string | null;
  status: TurnStatus;
  task: string | null;
  model: string;
  created_at: string;
  finished_at: string | null;
};
/** One subagent opened: its task is the first message, then each step it took. */
export type ChatAgentView = { id: string; chat: string; status: TurnStatus; error: string | null; model: string; created_at: string; finished_at: string | null; messages: ChatMessage[] };
/** Something the reply needs from the person: an answer, or a yes before it does something. */
export type ChatAsk = { call: string; state: "open" | "answered" | "allowed" | "denied" | "missed"; answer?: string } & (
  | { kind: "question"; question: string; options: string[] }
  | { kind: "approval"; tool: string; arguments: unknown }
  /** A call on the person's own device, which the app that sent the message (the CLI, or the web's browser tools) runs and answers. */
  | { kind: "device"; tool: string; arguments: unknown; ok?: boolean; result?: string; cut?: boolean }
);
/** What the app says about the computer it runs `local_` tools on. Only the folder's name, never its path. */
export type ChatComputer = { folder: string; os: "windows" | "macos" | "linux"; shell: "bash" | "zsh" | "sh" | "powershell" | "cmd" };
/** The Tara desktop app: Taralab always, plus local file/shell tools when a project folder is chosen. */
export type ChatDesktop = { kind: "desktop"; folder?: string; os?: ChatComputer["os"]; shell?: ChatComputer["shell"] };
export type ChatDevice = ChatComputer
  /** The browser tab sending the message (the web, when the person lets Tara use it): its `local_gpu`, `local_ai` and `local_js`. */
  | { kind: "browser" }
  | ChatDesktop;
export type ChatReply = { text: string } | { allow: boolean } | { ok: boolean; result: string };
export type ChatTurn = {
  id: string;
  status: TurnStatus;
  error: string | null;
  agents: ChatAgent[];
  asks: ChatAsk[];
  model: string;
  effort: ChatEffort | null;
  /** False on what someone else in the team asked its shared Fellow: they answer its questions. */
  mine?: boolean;
  /** Kept verbatim in the context by the person; auto-summary never folds it away. */
  pinned?: boolean;
  created_at: string;
  finished_at: string | null;
};
/** `team`: the team the session is in; null is a personal one. */
export type ChatView = { id: string; title: string; messages: ChatMessage[]; turns: ChatTurn[]; team?: TeamRef | null; /** What runs in the background, and what ended there within a day. The newest first. */ jobs?: ChatJob[] };
/** A message the Fellow clock sent, not a person. */
export type ScheduledRun = { fellow: string; run: number; task: string };
const SCHEDULED_RUN = /^\[Scheduled run of your fellow "(.*?)", started by the clock, not by a person\. Anything you post is from an AI\. Nobody can answer questions in this run\. Task run number (\d+)\.\]\r?\n\r?\n([\s\S]*)$/;
/** Reads the clock's opening line so a screen can show a task card instead of the raw prompt. */
export function parseScheduledRun(text: string): ScheduledRun | null {
  const match = SCHEDULED_RUN.exec(text);
  if (!match) return null;
  const run = Number(match[2]);
  return Number.isSafeInteger(run) ? { fellow: match[1], run, task: match[3] } : null;
}
export type ChatEvent =
  | { type: "reasoning"; text: string }
  | { type: "text"; text: string }
  /**
   * `arguments` comes when a call starts and `result` when it is over, each only its start when `cut`.
   * `show`: what a screen should open now that the call went well.
   */
  | {
      type: "tool";
      name: string;
      call: string;
      status: "started" | "done" | "failed";
      arguments?: string;
      result?: string;
      cut?: boolean;
      ms?: number;
      /** When it started, in milliseconds since 1970. */
      at?: number;
      show?: ActionShow;
      /** It is not over: it goes on as this background job. */
      job?: string;
    }
  /** Tara is writing this file now: the call itself starts once it is written. */
  | { type: "writing"; name: string; path: string }
  /** Subagents were started. */
  | { type: "agents" }
  /** The person is asked something. */
  | { type: "asks" }
  /** A step starts: drop text that was not saved. */
  | { type: "step" }
  /** What was streamed is now in the chat: read it again. */
  | { type: "saved" }
  | { type: "end"; status: TurnStatus; error: string | null };

export const isOpen = (status: TurnStatus) => status === "queued" || status === "running" || status === "waiting";

/** A file the person uploaded: its storage key, and — for images — a data URI the model reads. */
export type ChatUpload = { key: string; url?: string };
/** How much Tara asks before acting. `standard` asks for destructive or external tools only, `strict` asks for every tool, `yolo` runs approvals through without asking (questions still surface). Saved on the account. */
/** `makers` as `owned_by` in the model list; a hidden maker's new models are hidden too. */
export type HiddenModels = { makers: string[]; models: string[] };

export type ApprovalMode = "standard" | "strict" | "yolo";
export type TaraChatOptions = {
  /** Empty for the website itself. */
  baseUrl: string;
  /** The short-lived token the core accepts. */
  token: () => Promise<string>;
  fetch?: (input: string, init?: RequestInit) => Promise<Response>;
};

export function createTaraChat({ baseUrl, token, fetch: send = (input, init) => fetch(input, init) }: TaraChatOptions) {
  const base = baseUrl.replace(/\/+$/, "");

  async function request(path: string, method = "GET", body?: unknown, signal?: AbortSignal) {
    const headers: Record<string, string> = { authorization: `Bearer ${await token()}` };
    if (body !== undefined) headers["content-type"] = "application/json";
    const response = await send(`${base}${path}`, { method, headers, signal, body: body === undefined ? undefined : JSON.stringify(body) });
    if (!response.ok) {
      const failure = (await response.json().catch(() => null)) as { error?: string | { message?: string } } | null;
      const message = typeof failure?.error === "string" ? failure.error : failure?.error?.message;
      throw new TaraError(response.status, message ?? `Request failed (${response.status})`);
    }
    return response;
  }

  const chat = (id: string) => `/v1/chats/${encodeURIComponent(id)}`;

  return {
    /** The models a message can name, best first. */
    models: async () =>
      ((await (await request("/v1/models")).json()) as { data: { id: string; kind?: string }[] }).data.filter((model) => !model.kind || model.kind === "chat"),
    /** With `team`, the person's own sessions in that team; without it, personal ones only. */
    list: async (search = "", signal?: AbortSignal, team?: string) =>
      ((await (await request(`/v1/chats?q=${encodeURIComponent(search)}${team ? `&team=${encodeURIComponent(team)}` : ""}`, "GET", undefined, signal)).json()) as { chats: ChatSummary[] }).chats,
    /** The same list a page at a time. No `cursor` is the first page; `open` is the session on screen. */
    page: async ({ limit, cursor, open, team }: { limit: number; cursor?: string; open?: string; team?: string }, signal?: AbortSignal) => {
      const query = new URLSearchParams({ limit: String(limit), ...(cursor ? { cursor } : {}), ...(open ? { open } : {}), ...(team ? { team } : {}) });
      return (await (await request(`/v1/chats?${query}`, "GET", undefined, signal)).json()) as ChatPage;
    },
    read: async (id: string, signal?: AbortSignal) => (await (await request(chat(id), "GET", undefined, signal)).json()) as ChatView,
    /**
     * `id` is chosen by the caller: sending the same one again adds nothing. A new `chatId` starts a chat.
     * `team` is used only when the chat is new.
     * Set `ask` only if the app shows questions and approvals; without it Tara is not offered what needs them.
     * `steer`: the reply that is running pauses at a safe point and reads it; without it the message waits for that reply to end.
     * A new message closes anything still waiting to be answered.
     */
    send: async (
      chatId: string,
      message: { id: string; text: string; model: string; effort?: ChatEffort; ask?: boolean; images?: ChatUpload[]; device?: ChatDevice; genius?: boolean; team?: string; steer?: boolean },
    ) =>
      void (await request(`${chat(chatId)}/turns`, "POST", message)),
    /** What the session had open in Orbit, as the app that saved it wrote it; null when nothing was. */
    orbit: async (id: string) => ((await (await request(`${chat(id)}/orbit`)).json()) as { orbit: unknown }).orbit,
    saveOrbit: async (id: string, view: object) => void (await request(`${chat(id)}/orbit`, "PUT", view)),
    rename: async (id: string, title: string) => void (await request(chat(id), "PATCH", { title })),
    /** Keeps it at the top of the list. */
    pin: async (id: string, pinned: boolean) => void (await request(chat(id), "PATCH", { pinned })),
    remove: async (id: string) => void (await request(chat(id), "DELETE")),
    /** Undo for `remove`, within the hour. What it stopped stays stopped. */
    restore: async (id: string) => void (await request(`${chat(id)}/restore`, "POST")),
    /** How the person wants threads shown, on every client. */
    style: async (signal?: AbortSignal) => threadStyle(((await (await request("/v1/chat-style", "GET", undefined, signal)).json()) as { style: unknown }).style),
    /** Fields left out are kept as they were saved. The answer is the whole style. */
    saveStyle: async (changes: Partial<ThreadStyle>) =>
      threadStyle(((await (await request("/v1/chat-style", "PUT", changes)).json()) as { style: unknown }).style),
    /** The makers and models the person does not want in their model picker. */
    hiddenModels: async (signal?: AbortSignal) => (await (await request("/v1/hidden-models", "GET", undefined, signal)).json()) as HiddenModels,
    /** Replaces the whole list. A hidden model still answers when it is named. */
    saveHiddenModels: async (hidden: HiddenModels) => (await (await request("/v1/hidden-models", "PUT", hidden)).json()) as HiddenModels,
    /** How much Tara asks before acting, on this account. */
    approval: async () => ((await (await request("/v1/approvals")).json()) as { mode: ApprovalMode }).mode,
    /** Only a session or a Taraspace key can change it; Gateway keys are refused. */
    saveApproval: async (mode: ApprovalMode) => ((await (await request("/v1/approvals", "PUT", { mode })).json()) as { mode: ApprovalMode }).mode,
    stop: async (turn: string) => void (await request(`/v1/turns/${encodeURIComponent(turn)}/stop`, "POST")),
    /** The first answer counts; sending the same one again changes nothing. */
    answer: async (turn: string, call: string, reply: ChatReply) =>
      void (await request(`/v1/turns/${encodeURIComponent(turn)}/calls/${encodeURIComponent(call)}`, "POST", reply)),
    /** The whole of one tool call, of a reply or of a subagent. */
    call: async (turn: string, call: string) =>
      (await (await request(`/v1/turns/${encodeURIComponent(turn)}/calls/${encodeURIComponent(call)}`)).json()) as ChatToolCall & {
        arguments: string | null;
      },
    /** Lets a running call go on in the background: the reply carries on without it. 409 when it is over or cannot. */
    background: async (turn: string, call: string) =>
      void (await request(`/v1/turns/${encodeURIComponent(turn)}/calls/${encodeURIComponent(call)}/background`, "POST")),
    /** This person's background jobs in every chat. */
    jobs: async (signal?: AbortSignal) => ((await (await request("/v1/background-jobs", "GET", undefined, signal)).json()) as { jobs: ChatJob[] }).jobs,
    stopJob: async (id: string) => void (await request(`/v1/background-jobs/${encodeURIComponent(id)}/stop`, "POST")),
    /** The person has read how it ended, so their buddy does not bring it. */
    seenJob: async (id: string) => void (await request(`/v1/background-jobs/${encodeURIComponent(id)}/seen`, "POST")),
    /** A subagent's saved work. What it is doing now comes from `events` with its id. */
    agent: async (id: string, signal?: AbortSignal) => (await (await request(`/v1/turns/${encodeURIComponent(id)}/agent`, "GET", undefined, signal)).json()) as ChatAgentView,
    /** A reply as it is made, from its start. It can end without an `end` event; read the chat and watch again. */
    async *events(turn: string, signal?: AbortSignal): AsyncGenerator<ChatEvent> {
      const response = await request(`/v1/turns/${encodeURIComponent(turn)}/events`, "GET", undefined, signal);
      if (!response.body) return;
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let pending = "";
      try {
        while (true) {
          const chunk = await reader.read();
          if (chunk.done) return;
          pending += decoder.decode(chunk.value, { stream: true });
          const lines = pending.split("\n");
          pending = lines.pop() ?? "";
          for (const line of lines) {
            const event = line.startsWith("data:") ? parse(line.slice(5).trim()) : null;
            if (event) yield event;
          }
        }
      } finally {
        void reader.cancel().catch(() => {});
      }
    },
  };
}

function parse(data: string): ChatEvent | null {
  try {
    return JSON.parse(data) as ChatEvent;
  } catch {
    return null;
  }
}

export type TaraChat = ReturnType<typeof createTaraChat>;
