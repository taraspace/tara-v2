/** A signed-in person's own credit and use, on the core. Amounts are whole units: 1,000 is $1. */
import { TaraError } from "./index";
import type { ModelKind } from "./models";

export type Balance = { paid: number; free: number; free_limit: number; free_resets_in: number | null };
export type Usage = {
  days: number;
  ai: { requests: number; failed: number; input_tokens: number; output_tokens: number; reasoning_tokens: number; cost: number };
  daily: { day: string; requests: number; cost: number }[];
  /** The costliest 50. `kind` is what the model does (chat, image, speech…), null if its route is gone. */
  models: { model: string; kind?: ModelKind | null; requests: number; input_tokens: number; output_tokens: number; cost: number }[];
  /** Credit that came in and went out over the same days. */
  credit: { added: number; spent: number };
};

/** One model call: what it took and cost, never what was asked. `source` is how it came in; `cost` is null when it was not charged. */
export type UsageRequest = {
  id: string;
  at: string;
  model: string;
  kind: ModelKind | null;
  source: string;
  status: number;
  ok: boolean;
  latency_ms: number;
  input_tokens: number | null;
  output_tokens: number | null;
  cost: number | null;
};

/** Credit every member may claim once. `credit_ends_at` is when what is left of it is taken back; null keeps it. */
export type Promotion = {
  id: string;
  name: string;
  message: string;
  amount: number;
  ends_at: string;
  credit_ends_at: string | null;
  claimed_at: string | null;
  open: boolean;
};

/** Buying credit with Polar. `units` are dollars; 1 unit adds 1,000 Tara credit units. */
export type PolarConfig = { enabled: boolean; min_units: number; max_units: number; tara_units_per_unit: number };
export type PolarCheckout = { id: string; url: string };

export type TaraAccountOptions = {
  baseUrl: string;
  token: () => Promise<string>;
  fetch?: (input: string, init?: RequestInit) => Promise<Response>;
};

export function createTaraAccount({ baseUrl, token, fetch: send = (input, init) => fetch(input, init) }: TaraAccountOptions) {
  const base = baseUrl.replace(/\/+$/, "");
  async function get<T>(path: string, method = "GET", body?: unknown): Promise<T> {
    const headers: Record<string, string> = { authorization: `Bearer ${await token()}` };
    if (body !== undefined) headers["content-type"] = "application/json";
    const response = await send(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    if (!response.ok) {
      const failure = (await response.json().catch(() => null)) as { error?: string | { message?: string } } | null;
      const message = typeof failure?.error === "string" ? failure.error : failure?.error?.message;
      throw new TaraError(response.status, message ?? `Request failed (${response.status})`);
    }
    return (await response.json()) as T;
  }
  return {
    wallet: () => get<Balance>("/v1/wallet"),
    /** `days` is 1 to 90; the server keeps it in range. */
    usage: (days = 7) => get<Usage>(`/v1/usage?days=${encodeURIComponent(String(days))}`),
    /** Newest first, 50 at a time; `before` is the last id already shown. */
    requests: (before?: string) => get<{ requests: UsageRequest[]; more: boolean }>(`/v1/usage/requests${before ? `?before=${encodeURIComponent(before)}` : ""}`),
    /** Open promotions, and claimed ones whose credit has not ended. Signed-in session only. */
    promotions: async () => (await get<{ promotions: Promotion[] }>("/v1/promotions")).promotions,
    /** Claims once; a second claim adds nothing (`claimed: false`). */
    claim: (id: string) => get<{ claimed: boolean; amount: number }>(`/v1/promotions/${encodeURIComponent(id)}/claim`, "POST"),
    /** Whether buying credit with Polar is on, and its unit range. Signed-in session only. */
    polar: () => get<PolarConfig>("/v1/payments/polar"),
    /** Starts a Polar checkout for `units` dollars of credit and returns the address to open. */
    buyCredit: (units: number) => get<PolarCheckout>("/v1/payments/polar/checkout", "POST", { units }),
  };
}

export type TaraAccount = ReturnType<typeof createTaraAccount>;
