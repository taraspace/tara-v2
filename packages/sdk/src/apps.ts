/** Orbit's apps and their actions: what Tara does as tools, any signed-in program can do here. */
import type { TaraChatOptions } from "./chat";
import { refusal } from "./index";

/** What a screen opens after an action: an Orbit app and the thing in it. `action` is set when opening or closing is all that was asked. */
export type ActionShow = { app: string; id: string; action?: "open" | "close" };
export type AppAction = {
  name: string;
  description: string;
  /** JSON Schema of the arguments. */
  input_schema: { properties?: Record<string, { type?: string; items?: { type?: string } }>; required?: string[] };
  /** Send `yes` only once the person has agreed. */
  ask_first: boolean;
};
export type AppSummary = { app: string; name: string; description: string; keywords: string[] };
export type TaraApp = AppSummary & { actions: AppAction[] };
export type ActionAnswer = { result: unknown; show?: ActionShow };

/** `token` gives a session token. API keys are refused for now. */
export function createTaraApps({ baseUrl, token, fetch: send = (input, init) => fetch(input, init) }: TaraChatOptions) {
  const base = baseUrl.replace(/\/+$/, "");

  async function request<T>(path: string, init: RequestInit & { headers?: Record<string, string> } = {}) {
    const response = await send(`${base}${path}`, { ...init, headers: { authorization: `Bearer ${await token()}`, ...init.headers } });
    if (!response.ok) throw await refusal(response);
    return (await response.json()) as T;
  }

  return {
    /** Summaries, narrowed to those that hold every word of `search`. */
    list: async (search = "") => (await request<{ apps: AppSummary[] }>(`/v1/apps?q=${encodeURIComponent(search)}`)).apps,
    /** One app and what it can do. */
    describe: (app: string) => request<TaraApp>(`/v1/apps/${encodeURIComponent(app)}`),
    /** `key` makes a second try of the same call make nothing twice. */
    run: (app: string, action: string, args: Record<string, unknown>, options: { yes?: boolean; key?: string } = {}) =>
      request<ActionAnswer>(`/v1/apps/${encodeURIComponent(app)}/${encodeURIComponent(action)}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(options.yes ? { "tara-confirm": "yes" } : {}),
          ...(options.key ? { "idempotency-key": options.key } : {}),
        },
        body: JSON.stringify(args),
      }),
  };
}

export type TaraApps = ReturnType<typeof createTaraApps>;
