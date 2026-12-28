/** Spaces: places that hold files and pages behind a door their owner sets. */
import type { TaraChatOptions } from "./chat";
import { TaraError } from "./index";

/** Who may enter: the owner only, anyone with the share link, invited emails, or anyone. */
export type SpaceDoor = "private" | "link" | "members" | "public";
export type SpaceSummary = { slug: string; name: string; summary: string; owner: string; door: SpaceDoor; archived: boolean; updated_at: string };
/** A quick-action button. Opening a file is the only kind so far. */
export type SpaceAction = { kind: "file"; label: string; fileId: string };

export type Space = SpaceSummary & {
  welcome: string;
  role: "owner" | "member" | "visitor";
  actions: SpaceAction[];
  /** Set when you may upload: what to tell the uploader before they send anything. */
  upload: { seenBy: "owner" | "everyone"; needsApproval: boolean; maxFileBytes: number } | null;
  /** The owner only. */
  settings?: {
    linkKey: string;
    uploadsFrom: "nobody" | "invited";
    uploadsSeenBy: "owner" | "everyone";
    uploadsApproval: boolean;
    uploadsLimit: number;
    uploadsLimitEach: number;
  };
  storage?: { used: number; free: number; waiting: number };
};

export type SpaceFile = {
  id: string;
  name: string;
  type: string;
  size: number;
  by: string;
  mine: boolean;
  created_at: string;
  /** A path on the core that opens this file for you for ten to twenty minutes, usable as the source of an image, sound or video. With `&small=1` a photo comes as a small preview, for lists. */
  url: string;
  /** The same file straight from storage: pictures, sound and video only, for ten minutes at most. Often missing, and may refuse; then use `url`. */
  direct?: string;
  state?: "waiting" | "shown" | "hidden" | "removed";
  seenBy?: "owner" | "everyone";
  /** The owner only. */
  reports?: number;
};

export type SpaceMember = { id: string; email: string; can_upload: boolean };

export type SpaceChange = Partial<{
  name: string;
  summary: string;
  welcome: string;
  door: SpaceDoor;
  uploadsFrom: "nobody" | "invited";
  uploadsSeenBy: "owner" | "everyone";
  uploadsApproval: boolean;
  uploadsLimit: number;
  uploadsLimitEach: number;
  actions: SpaceAction[];
  /** Ends the old share link. */
  newLink: boolean;
}>;

/** `token` gives a session token, or an empty string to look as nobody. API keys are refused for now. */
export function createTaraSpaces({ baseUrl, token, fetch: send = (input, init) => fetch(input, init) }: TaraChatOptions) {
  const base = baseUrl.replace(/\/+$/, "");

  async function request(path: string, method = "GET", body?: BodyInit, type?: string) {
    const headers: Record<string, string> = {};
    const bearer = await token();
    if (bearer) headers.authorization = `Bearer ${bearer}`;
    if (type) headers["content-type"] = type;
    const response = await send(`${base}${path}`, { method, headers, body });
    if (!response.ok) {
      const failure = (await response.json().catch(() => null)) as { error?: string | { message?: string } } | null;
      const message = typeof failure?.error === "string" ? failure.error : failure?.error?.message;
      throw new TaraError(response.status, message ?? `Request failed (${response.status})`);
    }
    return response;
  }

  const json = async <T>(path: string, method?: string, body?: unknown) =>
    (await (await request(path, method, body === undefined ? undefined : JSON.stringify(body), body === undefined ? undefined : "application/json")).json()) as T;
  const nothing = async (path: string, method: string, body?: unknown) => {
    await request(path, method, body === undefined ? undefined : JSON.stringify(body), body === undefined ? undefined : "application/json");
  };

  const space = (slug: string) => `/v1/spaces/${encodeURIComponent(slug)}`;
  const file = (slug: string, id: string) => `${space(slug)}/files/${encodeURIComponent(id)}`;
  /** `key` is the share link's key. */
  const query = (values: Record<string, string | undefined>) => {
    const set = new URLSearchParams(Object.entries(values).filter((entry): entry is [string, string] => !!entry[1])).toString();
    return set ? `?${set}` : "";
  };

  return {
    mine: (archived = false) => json<{ spaces: SpaceSummary[]; joined: SpaceSummary[]; storing: boolean }>(`/v1/spaces${archived ? "?archived=1" : ""}`),
    explore: async () => (await json<{ spaces: SpaceSummary[] }>("/v1/spaces/explore")).spaces,
    /** Starts private. */
    create: (input: { name: string; slug?: string; summary?: string; welcome?: string }) => json<Space>("/v1/spaces", "POST", input),
    get: (slug: string, key?: string) => json<Space>(`${space(slug)}${query({ key })}`),
    update: (slug: string, change: SpaceChange) => json<Space>(space(slug), "PATCH", change),
    archive: (slug: string) => nothing(space(slug), "DELETE"),
    restore: (slug: string) => nothing(`${space(slug)}/restore`, "POST"),
    members: async (slug: string) => (await json<{ members: SpaceMember[] }>(`${space(slug)}/members`)).members,
    invite: (slug: string, email: string, canUpload = false) => nothing(`${space(slug)}/members`, "POST", { email, canUpload }),
    uninvite: (slug: string, member: string) => nothing(`${space(slug)}/members/${encodeURIComponent(member)}`, "DELETE"),
    /** Newest first, 100 at a time: pass the last id as `before` while `more` is true. */
    files: (slug: string, options: { key?: string; before?: string } = {}) =>
      json<{ files: SpaceFile[]; more: boolean }>(`${space(slug)}/files${query(options)}`),
    upload: async (slug: string, name: string, content: Blob | ArrayBuffer | string, key?: string) =>
      (await (await request(`${space(slug)}/files${query({ name, key })}`, "POST", content, "application/octet-stream")).json()) as SpaceFile,
    read: async (slug: string, id: string, key?: string) => (await request(`${file(slug, id)}${query({ key })}`)).arrayBuffer(),
    /** One file with a fresh `url`, for playing it after the last one ended. */
    about: (slug: string, id: string, key?: string) => json<SpaceFile>(`${file(slug, id)}/about${query({ key })}`),
    /** The owner approves, hides or brings back a file. */
    setState: (slug: string, id: string, state: "shown" | "hidden") => nothing(file(slug, id), "PATCH", { state }),
    /** For good: the owner any file, an uploader their own. */
    remove: (slug: string, id: string) => nothing(file(slug, id), "DELETE"),
    /** The same for up to 100 at once. `failed` are those to try again. */
    removeMany: async (slug: string, ids: string[]) => (await json<{ failed: string[] }>(`${space(slug)}/files/delete`, "POST", { ids })).failed,
    report: (slug: string, id: string, reason: string, key?: string) => nothing(`${file(slug, id)}/report${query({ key })}`, "POST", { reason }),
  };
}

export type TaraSpaces = ReturnType<typeof createTaraSpaces>;
