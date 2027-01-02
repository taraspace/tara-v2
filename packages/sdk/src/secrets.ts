/** The vault: a member's API keys, passwords, tokens and SSH keys. Values go in and come out only here, on the
 * member's own screen with their signed-in session; Tara uses them by name (`{{secret.NAME}}`) and never sees them. */
import type { TaraChatOptions } from "./chat";
import { refusal } from "./index";

export type SecretKind = "api_key" | "password" | "token" | "ssh_key" | "other";
export type Secret = {
  id: string;
  name: string;
  kind: SecretKind;
  note: string;
  /** The public half of an SSH key. */
  publicKey: string | null;
  taraMayUse: boolean;
  version: number;
  updatedAt: string;
  usedAt: string | null;
  archived: boolean;
};
export type SecretEvent = { action: "set" | "generate" | "reveal" | "use" | "change" | "archive" | "restore"; by: "person" | "tara"; tool: string | null; at: string };

export function createTaraSecrets({ baseUrl, token, fetch: send = (input, init) => fetch(input, init) }: TaraChatOptions) {
  const base = baseUrl.replace(/\/+$/, "");
  async function json<T>(path: string, method = "GET", body?: unknown): Promise<T> {
    const headers: Record<string, string> = {};
    const bearer = await token();
    if (bearer) headers.authorization = `Bearer ${bearer}`;
    if (body !== undefined) headers["content-type"] = "application/json";
    const response = await send(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    if (!response.ok) throw await refusal(response);
    return (await response.json()) as T;
  }
  const one = (id: string) => `/v1/secrets/${encodeURIComponent(id)}`;
  return {
    list: (archived = false) => json<{ available: boolean; secrets: Secret[] }>(`/v1/secrets${archived ? "?archived=true" : ""}`),
    /** A new secret, or a new version of the one with this name. */
    set: (input: { name: string; kind: SecretKind; value: string; note?: string; taraMayUse?: boolean }) => json<{ id: string }>("/v1/secrets", "POST", input),
    /** A new Ed25519 key; only its public half comes back. */
    makeSshKey: (name: string, note = "") => json<{ id: string; publicKey: string }>("/v1/secrets/ssh", "POST", { name, note }),
    change: (id: string, input: { note?: string; taraMayUse?: boolean; archived?: boolean }) => json<{ id: string }>(one(id), "PATCH", input),
    /** Recorded in the secret's history. */
    reveal: async (id: string) => (await json<{ value: string }>(`${one(id)}/reveal`, "POST")).value,
    history: async (id: string) => (await json<{ events: SecretEvent[] }>(`${one(id)}/history`)).events,
  };
}

export type TaraSecrets = ReturnType<typeof createTaraSecrets>;
