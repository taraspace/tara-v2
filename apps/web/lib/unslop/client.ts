import { createTaraApps, TaraError } from "@tara/sdk";

import { authorization } from "@/lib/core";

/** Unslop is a core app (`crates/unslop`): the screen runs its actions and sends video to its own route. */
const apps = createTaraApps({
  baseUrl: "",
  token: () => authorization().then(({ authorization }) => authorization.slice("Bearer ".length)),
});

export type Status = "pending" | "live" | "rejected" | "hidden";
export type Verdict = { quality: number; hook: number; originality: number; slop: number; safe: boolean; reason: string; tags: string[] };
export type Clip = {
  id: string; title: string; caption: string; origin: "upload" | "tara"; status: Status; seconds: number;
  score: number | null; views: number; likes: number; liked: boolean; mine: boolean; createdAt: string;
  videoUrl: string; posterUrl: string; verdict?: Verdict | null; rateError?: string;
};

/** A source video larger than this is refused by the core. */
export const MAX_VIDEO = 20 * 1024 * 1024;

const run = async <T,>(action: string, args: Record<string, unknown>, options: { yes?: boolean; key?: string } = {}) =>
  (await apps.run("unslop", action, args, options)).result as T;

export const unslopClient = {
  feed: async () => (await run<{ videos: Clip[] }>("feed", {})).videos,
  mine: async () => (await run<{ videos: Clip[] }>("mine", {})).videos,
  like: (videoId: string, liked: boolean) => run("like", { videoId, liked }),
  watched: (videoId: string) => run("watched", { videoId }),
  rate: (videoId: string) => run<Clip>("rate", { videoId }),
  /** Pressing the button is the person's yes. */
  hide: (videoId: string, hidden: boolean) => run("hide", { videoId, hidden }, { yes: true }),
  /** `key` makes a second try keep one video. */
  upload: async (file: Blob, title: string, caption: string, key: string) => {
    const { authorization: header } = await authorization();
    const query = new URLSearchParams({ once: key, title, caption });
    const response = await fetch(`/v1/unslop/videos?${query}`, { method: "POST", headers: { authorization: header, "content-type": file.type || "video/mp4" }, body: file });
    const body = (await response.json().catch(() => null)) as (Clip & { error?: string | { message?: string } }) | null;
    if (!response.ok) {
      const message = typeof body?.error === "string" ? body.error : body?.error?.message;
      throw new TaraError(response.status, message ?? `Upload failed (${response.status})`);
    }
    return body as Clip;
  },
};
