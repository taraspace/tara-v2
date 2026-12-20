import { authorization, failure } from "@/lib/core";

export type ContextPart = { name: string; tokens: number };
export type ContextTool = { name: string; tokens: number };
export type ContextReport = {
  model: string;
  window: number;
  budget: number;
  ceiling: number;
  /** True when Tara's 400K ceiling (not 75% of the window) is what limits the budget. */
  capped: boolean;
  output_reserve: number;
  headroom: number;
  used: number;
  free: number;
  percent: number;
  instructions: { tokens: number; parts: ContextPart[] };
  tools: { count: number; tokens: number; items: ContextTool[] };
  earlier: { tokens: number; turns: number; messages: number };
  current: { tokens: number; messages: number; steps: number; tool_results: number; cut: number };
  chat_summary: { tokens: number; turns: number; text: string | null; stale: boolean; pending: boolean; left_out_turns?: number };
  turn_summary: { tokens: number; steps: number; text: string | null };
  last_usage: { prompt_tokens: number; completion_tokens: number | null; total_tokens: number | null; model: string; at: string } | null;
  active: boolean;
  active_status: "queued" | "running" | "waiting" | null;
  working: boolean;
};

export type ContextTokens = {
  instructions?: number;
  tools?: number;
  chat_summary?: number;
  earlier?: number;
  current?: number;
  turn_summary?: number;
  used?: number;
};

export type ContextPoint = {
  id: number | null;
  turn: string;
  seq: number;
  model: string;
  effort: string | null;
  at: string;
  window: number | null;
  budget: number | null;
  tokens: ContextTokens | null;
  tools: number | null;
  digests: number | null;
  prompt_tokens: number | null;
  completion_tokens: number | null;
};

export type ContextEvent = {
  id: number | null;
  turn: string | null;
  seq: number | null;
  step_id: number | null;
  kind: "chat_digest" | "turn_digest" | string;
  detail: { upto?: number; turns?: number; from?: number; steps?: number; chars?: number; manual?: boolean; seed?: boolean };
  at: string;
};

export type ContextHistory = {
  points: ContextPoint[];
  events: ContextEvent[];
  has_snapshots: boolean;
};

async function send(path: string, method: string, body?: unknown, signal?: AbortSignal): Promise<Response> {
  const auth = await authorization(undefined, signal);
  const response = await fetch(path, {
    method,
    headers: { ...auth, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
  });
  if (!response.ok) throw await failure(response);
  return response;
}

/** What the next model call of a chat will carry (`GET /v1/chats/{id}/context`). */
export async function fetchChatContext(chatId: string, model?: string, signal?: AbortSignal): Promise<ContextReport> {
  const auth = await authorization(undefined, signal);
  const query = model ? `?model=${encodeURIComponent(model)}` : "";
  const response = await fetch(`/v1/chats/${encodeURIComponent(chatId)}/context${query}`, { headers: auth, signal });
  if (!response.ok) throw await failure(response);
  return (await response.json()) as ContextReport;
}

/** The context over time for a chat: one point per model step, plus compaction events. */
export async function fetchChatContextHistory(chatId: string, limit = 200, signal?: AbortSignal): Promise<ContextHistory> {
  const response = await send(`/v1/chats/${encodeURIComponent(chatId)}/context/history?limit=${limit}`, "GET", undefined, signal);
  return (await response.json()) as ContextHistory;
}

/** Compact now: summarise older turns into the chat digest immediately (uses one model call on the person's credit). */
export async function compactChat(chatId: string): Promise<{ compacted: boolean; turns: number; upto: number }> {
  const response = await send(`/v1/chats/${encodeURIComponent(chatId)}/compact`, "POST", {});
  return (await response.json()) as { compacted: boolean; turns: number; upto: number };
}

/** Start a fresh chat carrying the current chat summary as its opening note. */
export async function continueChat(chatId: string): Promise<{ id: string; title: string }> {
  const response = await send(`/v1/chats/${encodeURIComponent(chatId)}/continue`, "POST", {});
  return (await response.json()) as { id: string; title: string };
}

/** Keep a turn verbatim in the context, or release it back to auto-summary. */
export async function pinTurn(turnId: string, pinned: boolean): Promise<void> {
  await send(`/v1/turns/${encodeURIComponent(turnId)}/pin`, "POST", { pinned });
}
