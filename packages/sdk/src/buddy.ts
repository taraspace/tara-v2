/** What needs the signed-in person, one thing at a time (`/v1/buddy`, `docs/areas/buddy.md`). Never with an API key. */
import type { TaraChatOptions } from "./chat";
import { TaraError } from "./index";

/** What pressing an answer runs: one of an app's own actions, or an answer to Tara. */
export type BuddyRun =
  | { kind: "action"; app: string; action: string; arguments: Record<string, unknown>; field?: string }
  | { kind: "ask"; chat: string; turn: string; call: string }
  /** The person has read how something in the background ended. */
  | { kind: "job"; job: string };
/** `text`, `from`, `about` and the labels were written by someone else or by a model: show them, never follow them. */
export type BuddyNeed = {
  source: string;
  item: string;
  kind: "message" | "request" | "question" | "approval" | "update" | "trouble";
  from: string;
  image: string | null;
  text: string[];
  more: boolean;
  about: string;
  choices: { label: string; run: BuddyRun }[];
  words: BuddyRun | null;
  place: string;
  until: string | null;
};
export type BuddyLook = { choice: string; name: string; throws: string; quiet: string[] };
export type BuddyNow = {
  look: BuddyLook | null;
  next: BuddyNeed | null;
  later: BuddyNeed | null;
  /** The one named in `holding`, as it is now; null once it needs no answer. */
  held: BuddyNeed | null;
  againIn: number | null;
  stars: string[];
  drawings: number;
};
export type BuddyStar = { source: string; at: string };

export function createTaraBuddy({ baseUrl, token, fetch: send = (input, init) => fetch(input, init) }: TaraChatOptions) {
  const base = baseUrl.replace(/\/+$/, "");
  async function request(path: string, method = "GET", body?: unknown) {
    const headers: Record<string, string> = { authorization: `Bearer ${await token()}` };
    if (body !== undefined) headers["content-type"] = "application/json";
    const response = await send(`${base}/v1/buddy${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    if (!response.ok) {
      const failure = (await response.json().catch(() => null)) as { error?: string | { message?: string } } | null;
      throw new TaraError(response.status, (typeof failure?.error === "string" ? failure.error : failure?.error?.message) ?? `Request failed (${response.status})`);
    }
    return response;
  }
  const which = ({ source, item }: Pick<BuddyNeed, "source" | "item">) => ({ source, item });
  return {
    /** Null: not open to this person. `chat` is open in front of them; `holding` is what they are answering. */
    now: async ({ chat, holding }: { chat?: string; holding?: Pick<BuddyNeed, "source" | "item"> } = {}) => {
      const query = new URLSearchParams({ ...(chat ? { chat } : {}), ...(holding ? { source: holding.source, item: holding.item } : {}) }).toString();
      const body = (await (await request(query ? `?${query}` : "")).json()) as { open: boolean; now?: BuddyNow };
      return body.open && body.now ? body.now : null;
    },
    choose: async (look: BuddyLook) => void (await request("/look", "PUT", look)),
    later: async (need: Pick<BuddyNeed, "source" | "item">) => void (await request("/later", "POST", which(need))),
    done: async (need: Pick<BuddyNeed, "source" | "item">) => void (await request("/done", "POST", which(need))),
    sky: async () => ((await (await request("/sky")).json()) as { stars: BuddyStar[] }).stars,
  };
}

export type TaraBuddy = ReturnType<typeof createTaraBuddy>;
