/** Live is a core app (`crates/streams`): the screen runs its actions; passes and replay links are plain routes. */
import { authorization, browserFetch, failure } from "@/lib/core";
import { appsClient as apps } from "@/lib/orbit/apps-client";

export type Visibility = "private" | "members";
export type Status = "created" | "live" | "ending" | "ready" | "failed";
export type Stream = {
  id: string; title: string; visibility: Visibility; status: Status; size_bytes: number; duration_ms: number;
  created: number; by: string; mine: boolean;
};
export type Streams = { mine: Stream[]; live: Stream[]; replays: Stream[] };
/** A key to one room: never keep or show it. */
export type Pass = { url: string; token: string };
export type Replay = { url: string; expires_in: number; title: string; duration_ms: number; size: number };

const run = async <T>(action: string, args: Record<string, unknown>, options: { yes?: boolean; key?: string } = {}) =>
  (await apps.run("live", action, args, options)).result as T;

async function send<T>(path: string, method: "GET" | "POST") {
  const response = await browserFetch(path, { method, headers: await authorization() });
  if (!response.ok) throw await failure(response);
  return (await response.json()) as T;
}

export const liveClient = {
  list: () => run<Streams>("list", {}),
  get: async (id: string) => (await run<{ stream: Stream }>("get", { id })).stream,
  start: (title: string, visibility: Visibility, key: string) => run<{ stream: Stream; path: string }>("start", { title, visibility }, { key }),
  end: async (id: string) => (await run<{ stream: Stream }>("end", { id }, { yes: true })).stream,
  archive: (id: string) => run<unknown>("archive", { id }, { yes: true }),
  publish: (id: string) => send<Pass>(`/v1/live/${encodeURIComponent(id)}/publish`, "POST"),
  watch: (id: string) => send<Pass>(`/v1/live/${encodeURIComponent(id)}/watch`, "POST"),
  replay: (id: string) => send<Replay>(`/v1/live/${encodeURIComponent(id)}/replay`, "GET"),
};

export function minutes(ms: number) {
  const total = Math.round(ms / 1000);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}
export const megabytes = (bytes: number) => `${(bytes / 1_000_000).toFixed(1)} MB`;
