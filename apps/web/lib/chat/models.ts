import type { ChatEffort } from "@tara/sdk";

import { authorization, browserFetch, failure, type Fetch } from "@/lib/core";

/** `efforts`: the thinking levels the core takes for this model; none means it has no switch. */
export type Model = { id: string; owned_by: string; kind?: string; efforts?: ChatEffort[] };

const MODELS_KEY = "tara:v2:models";
type Storage = Pick<globalThis.Storage, "getItem" | "setItem">;
const browserStorage = (): Storage | undefined => { try { return window.localStorage; } catch { return undefined; } };

/** The last model list this browser loaded, so the picker paints at once on reload while a fresh list loads behind it. */
export function cachedModels(storage: Storage | undefined = browserStorage()): Model[] {
  try {
    const saved = JSON.parse(storage?.getItem(MODELS_KEY) ?? "[]") as Model[];
    return Array.isArray(saved) ? saved.filter((model) => typeof model?.id === "string" && typeof model?.owned_by === "string" && (model.efforts === undefined || Array.isArray(model.efforts))) : [];
  } catch { return []; }
}

export function cacheModels(models: readonly Model[], storage: Storage | undefined = browserStorage()): void {
  try { storage?.setItem(MODELS_KEY, JSON.stringify(models)); } catch { /* private mode: no cache */ }
}

/** Models an Orbit app calls for itself (the Interpreter hears and translates with this one); they are not for talking to Tara, so the picker leaves them out. */
const APP_ONLY = new Set(["gemini-2.5-flash", "gemini-4-hydrogen"]);

/** The models a chat can name right now. */
export async function listModels(fetcher: Fetch = browserFetch, signal?: AbortSignal): Promise<Model[]> {
  const response = await fetcher("/v1/models", { headers: await authorization(fetcher, signal), signal });
  if (!response.ok) throw await failure(response);
  return ((await response.json()) as { data: Model[] }).data.filter((model) => (!model.kind || model.kind === "chat") && !APP_ONLY.has(model.id));
}

/** Models grouped by maker for the picker, makers and models in alphabetical order. Models with no maker go under "Other". */
export function groupByMaker(models: readonly Model[]): { maker: string; models: Model[] }[] {
  const groups = new Map<string, Model[]>();
  for (const model of models) groups.set(model.owned_by || "Other", [...(groups.get(model.owned_by || "Other") ?? []), model]);
  return [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([maker, list]) => ({ maker, models: [...list].sort((a, b) => a.id.localeCompare(b.id)) }));
}
