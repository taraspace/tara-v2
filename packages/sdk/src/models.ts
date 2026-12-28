/** Every kind of model the core serves, and one call for each kind that is not a chat. Billed from the account's credit. */
import type { ChatEffort, TaraChatOptions } from "./chat";
import { TaraError } from "./index";

export type ModelKind = "chat" | "embedding" | "rerank" | "image" | "speech" | "transcribe" | "translate" | "document" | "segment" | "search";
/** Dollars, as text: per million `unit`, or per one `unit`. */
export type ModelPricing =
  | { per: "million"; unit: string; input_usd: string; output_usd: string }
  | { per: "request"; unit: string; usd: string };
/** `efforts` (chat models): the `reasoning_effort` levels the model is known to honour. Empty: it has no thinking switch. `trains`: its maker trains on what it is sent. */
export type ModelCard = { id: string; owned_by: string; kind: ModelKind; pricing: ModelPricing; voices?: string[]; efforts?: ChatEffort[]; trains?: boolean };
export type SearchAnswer = {
  results: { title: string | null; url: string | null; content: string | null }[];
  /** Wallet units: 1000 = $1. */
  billed: { requests: number; millicredits: number };
};

/** `token` gives a session token or an API key. */
export function createTaraModels({ baseUrl, token, fetch: send = (input, init) => fetch(input, init) }: TaraChatOptions) {
  const base = baseUrl.replace(/\/+$/, "");

  async function request(path: string, body?: unknown) {
    const headers: Record<string, string> = { authorization: `Bearer ${await token()}` };
    if (body !== undefined) headers["content-type"] = "application/json";
    const response = await send(`${base}/v1/${path}`, { method: body === undefined ? "GET" : "POST", headers, body: body === undefined ? undefined : JSON.stringify(body) });
    if (!response.ok) {
      const failure = (await response.json().catch(() => null)) as { error?: string | { message?: string } } | null;
      const message = typeof failure?.error === "string" ? failure.error : failure?.error?.message;
      throw new TaraError(response.status, message ?? `Request failed (${response.status})`);
    }
    return response;
  }
  const json = async <T>(path: string, body?: unknown) => (await (await request(path, body)).json()) as T;

  return {
    /** Everything that can be used right now. */
    list: async () => (await json<{ data: ModelCard[] }>("models")).data,
    embed: async (model: string, input: string[], dimensions?: number) =>
      (await json<{ data: { embedding: number[] }[] }>("embeddings", { model, input, dimensions })).data.map((item) => item.embedding),
    rerank: async (model: string, query: string, documents: string[]) =>
      (await json<{ results: { index: number; relevance_score: number }[] }>("rerank", { model, query, documents })).results,
    /** `fields` are the model's own, such as `prompt`. */
    image: async (model: string, fields: Record<string, string | number | boolean>) =>
      json<{ output_format: string; data: { b64_json: string }[] }>("images", { ...fields, model }),
    speech: async (model: string, input: string, voice?: string) => (await request("audio/speech", { model, input, voice })).blob(),
    search: async (query: string, options: { provider?: "tara" | "exa"; limit?: number } = {}) => {
      const params = new URLSearchParams({ q: query });
      if (options.provider) params.set("provider", options.provider);
      if (options.limit) params.set("limit", String(options.limit));
      return json<SearchAnswer>(`search?${params}`);
    },
  };
}
