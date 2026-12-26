/** The signed-in person's artifacts on the core: small React apps that they or Tara made. */
import type { TaraChatOptions } from "./chat";
import { TaraError } from "./index";

export type ArtifactSummary = { id: string; title: string; version: number; archived: boolean; updated_at: string };
export type ArtifactVersion = { number: number; note: string | null; by: "user" | "tara"; created_at: string };
/** `shown` is the version `files` came from. */
export type Artifact = ArtifactSummary & { shown: number; files: Record<string, string>; versions: ArtifactVersion[] };

export function createTaraArtifacts({ baseUrl, token, fetch: send = (input, init) => fetch(input, init) }: TaraChatOptions) {
  const base = baseUrl.replace(/\/+$/, "");

  async function request(path: string, method = "GET", body?: unknown) {
    const headers: Record<string, string> = { authorization: `Bearer ${await token()}` };
    if (body !== undefined) headers["content-type"] = "application/json";
    const response = await send(`${base}/v1/artifacts${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    if (!response.ok) {
      const failure = (await response.json().catch(() => null)) as { error?: string | { message?: string } } | null;
      const message = typeof failure?.error === "string" ? failure.error : failure?.error?.message;
      throw new TaraError(response.status, message ?? `Request failed (${response.status})`);
    }
    return response;
  }

  const one = (id: string) => `/${encodeURIComponent(id)}`;

  return {
    list: async (archived = false) =>
      ((await (await request(archived ? "?archived=1" : "")).json()) as { artifacts: ArtifactSummary[] }).artifacts,
    read: async (id: string, version?: number) => (await (await request(version ? `${one(id)}?v=${version}` : one(id))).json()) as Artifact,
    rename: async (id: string, title: string) => void (await request(one(id), "PATCH", { title })),
    /** Hides one from the library and keeps it. */
    archive: async (id: string, archived: boolean) => void (await request(one(id), "PATCH", { archived })),
    /** Deletes one and all its versions for good. Needs the person signed in; an API key is refused. */
    remove: async (id: string) => void (await request(one(id), "DELETE")),
    /** Saves an older version again as the newest. */
    revert: async (id: string, version: number) => (await (await request(one(id), "POST", { revertTo: version })).json()) as ArtifactSummary,
  };
}

export type TaraArtifacts = ReturnType<typeof createTaraArtifacts>;
