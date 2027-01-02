/** The signed-in person's calls to the core, on the website's own address. */
import type { PolarConfig, PolarCheckout, Promotion } from "@tara/sdk";

export type { PolarCheckout, PolarConfig, Promotion };
export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export type Balance = { paid: number; free: number; free_limit: number; free_resets_in: number | null };
/** `locked` is the internal service key Taraspace's own chat uses: shown, never revoked. */
export type ApiKey = { id: string; name: string; prefix: string; created_at: string; kind?: string; scopes?: string[]; locked?: boolean };

export const browserFetch: Fetch = (url, init) => fetch(url, init);

/** Asks for a token. Never through the browser's cache: it makes requests for one address wait for each other. */
async function askToken(fetcher: Fetch) {
  const response = await fetcher("/api/auth/token", { cache: "no-store" });
  const token = response.ok ? ((await response.json()) as { token?: string }).token : undefined;
  if (!token) throw new Error("Your sign-in has ended. Sign in again.");
  return token;
}

/** How long a token lasts from when it was made, in ms; 0 when it does not say. Read from the token, not from this
 * computer's clock, which may be wrong. */
function lifetime(token: string) {
  try {
    const { iat, exp } = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))) as { iat?: number; exp?: number };
    return iat && exp ? (exp - iat) * 1000 : 0;
  } catch {
    return 0;
  }
}

/** Renewed this long before it ends, so a request under way is not refused. */
const EARLY_MS = 60_000;

/** One token shared by every call until shortly before it ends, and one request for it at a time. */
export function tokenKeeper(ask: () => Promise<string>, now: () => number = Date.now) {
  let kept: { token: string; until: number } | null = null;
  let asking: Promise<string> | null = null;
  return {
    get(): Promise<string> {
      if (kept && now() < kept.until) return Promise.resolve(kept.token);
      if (asking) return asking;
      const from = now();
      const mine: Promise<string> = ask().then(
        (token) => {
          // Forgotten meanwhile: whoever asked gets it, nobody after them does.
          if (asking === mine) {
            asking = null;
            kept = { token, until: from + lifetime(token) - EARLY_MS };
          }
          return token;
        },
        (problem: unknown) => {
          if (asking === mine) asking = null;
          throw problem;
        },
      );
      asking = mine;
      return mine;
    },
    forget() {
      kept = null;
      asking = null;
    },
  };
}

const keeper = tokenKeeper(() => askToken(browserFetch));

/** Drops the kept token, on sign-out. */
export const forgetToken = keeper.forget;

// Another tab may have signed out or changed the account while this one was away.
if (typeof document !== "undefined") document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") forgetToken(); });

/** The same token without its `Bearer`, for the `@tara/sdk` clients. */
export const token = keeper.get;

/** The ten-minute token the core accepts, bought with the sign-in cookie. Stopping one caller does not stop the others. */
export async function authorization(fetcher: Fetch = browserFetch, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const token = await (fetcher === browserFetch ? keeper.get() : askToken(fetcher));
  signal?.throwIfAborted();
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
