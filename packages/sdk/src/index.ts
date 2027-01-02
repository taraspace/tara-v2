/** The client every app (web, CLI, TUI, desktop, mobile) uses: `createTara` talks to the core, `createTaraApi` to the product API. */

import type { TeamNote } from "./teams";

export type Tool = { name: string; app: string; description: string; input_schema: Record<string, unknown> };

export class TaraError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = "TaraError";
  }
}

/** What the core said when it refused, as an error to throw. `what` names the call when it gave no reason. */
export async function refusal(response: Response, what = "Request") {
  const failure = (await response.json().catch(() => null)) as { error?: string | { message?: string } } | null;
  const message = typeof failure?.error === "string" ? failure.error : failure?.error?.message;
  return new TaraError(response.status, message ?? `${what} failed (${response.status})`);
}

/** A team note changed since the edit was started: `note` is what it holds now. Here, as it extends `TaraError`. */
export class TeamNoteChanged extends TaraError {
  constructor(message: string, readonly note: TeamNote) {
    super(409, message);
    this.name = "TeamNoteChanged";
  }
}

export type TaraOptions = {
  baseUrl: string;
  apiKey: string;
  fetch?: (input: string, init?: RequestInit) => Promise<Response>;
};

export function createTara({ baseUrl, apiKey, fetch: send = fetch }: TaraOptions) {
  const base = baseUrl.replace(/\/+$/, "");

  async function request<T>(path: string, init?: RequestInit): Promise<T> {
    const response = await send(`${base}${path}`, { ...init, headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" } });
    const body: unknown = await response.json().catch(() => null);
    if (!response.ok) throw new TaraError(response.status, (body as { error?: string } | null)?.error ?? `Request failed (${response.status})`);
    return body as T;
  }

  return {
    tools: {
      list: async () => (await request<{ tools: Tool[] }>("/v1/tools")).tools,
      call: async (name: string, args: Record<string, unknown>) =>
        (await request<{ result: unknown }>(`/v1/tools/${encodeURIComponent(name)}/call`, { method: "POST", body: JSON.stringify(args) })).result,
    },
  };
}

export * from "./account";
export * from "./api";
export * from "./apps";
export * from "./artifacts";
export * from "./buddy";
export * from "./chat";
export * from "./models";
export * from "./sandboxes";
export * from "./spaces";
export * from "./teams";
export * from "./secrets";
export * from "./thread-style";
