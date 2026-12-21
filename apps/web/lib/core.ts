/** The signed-in person's calls to the core, on the website's own address. */
import type { PolarConfig, PolarCheckout, Promotion } from "@tara/sdk";

export type { PolarCheckout, PolarConfig, Promotion };
export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export type Balance = { paid: number; free: number; free_limit: number; free_resets_in: number | null };
/** `locked` is the internal service key Taraspace's own chat uses: shown, never revoked. */
export type ApiKey = { id: string; name: string; prefix: string; created_at: string; kind?: string; scopes?: string[]; locked?: boolean };

export const browserFetch: Fetch = (url, init) => fetch(url, init);

/** The ten-minute token the core accepts, bought with the sign-in cookie. */
export async function authorization(fetcher: Fetch = browserFetch, signal?: AbortSignal) {
  const response = await fetcher("/api/auth/token", { signal });
  const token = response.ok ? ((await response.json()) as { token?: string }).token : undefined;
  if (!token) throw new Error("Your sign-in has ended. Sign in again.");
  return { authorization: `Bearer ${token}` };
}

export async function failure(response: Response) {
  const body = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
  return new Error(body?.error?.message ?? "Tara could not do that. Try again.");
}

export function coreApi(fetcher: Fetch = browserFetch) {
  const send = async (path: string, init: RequestInit = {}) => {
    const headers = { ...(await authorization(fetcher, init.signal ?? undefined)), ...(init.body ? { "content-type": "application/json" } : {}) };
    const response = await fetcher(path, { ...init, headers });
    if (!response.ok) throw await failure(response);
    return response;
  };
  return {
    wallet: async () => (await (await send("/v1/wallet")).json()) as Balance,
    promotions: async () => ((await (await send("/v1/promotions")).json()) as { promotions: Promotion[] }).promotions,
    /** Once per member; a second claim adds nothing. */
    claim: async (id: string) => (await (await send(`/v1/promotions/${encodeURIComponent(id)}/claim`, { method: "POST" })).json()) as { claimed: boolean; amount: number },
    polarConfig: async () => (await (await send("/v1/payments/polar")).json()) as PolarConfig,
    /** `units` are dollars of credit; returns the Polar checkout address to open. */
    buyCredit: async (units: number) => (await (await send("/v1/payments/polar/checkout", { method: "POST", body: JSON.stringify({ units }) })).json()) as PolarCheckout,
    keys: async () => ((await (await send("/v1/keys")).json()) as { keys: ApiKey[] }).keys,
    /** The returned `key` is shown once and never again. `kind` is `gateway` or `taraspace`. */
    addKey: async (name: string, kind: "gateway" | "taraspace" = "gateway", scopes: string[] = []) =>
      (await (await send("/v1/keys", { method: "POST", body: JSON.stringify({ name, kind, scopes }) })).json()) as { id: string; name: string; prefix: string; key: string },
    revokeKey: async (id: string) => void (await send(`/v1/keys/${encodeURIComponent(id)}`, { method: "DELETE" })),
  };
}

/** Credit is whole units, 1000 to a dollar. */
export const dollars = (units: number) => `$${(units / 1000).toFixed(units % 10 ? 3 : 2)}`;
