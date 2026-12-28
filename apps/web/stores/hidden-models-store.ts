import type { HiddenModels, TaraChat } from "@tara/sdk";
import { create } from "zustand";

import { chatClient } from "@/lib/chat/client";

const CACHE = "tara:v2:hidden-models";
const NONE: HiddenModels = { makers: [], models: [] };
type Storage = Pick<globalThis.Storage, "getItem" | "setItem">;

export type HiddenModelsState = {
  hidden: HiddenModels;
  /** Of the last change made here. */
  status: "idle" | "saving" | "saved" | "failed";
  /** Reads what the account saved, using what this browser last saw until then. */
  load(account: string): Promise<void>;
  change(hidden: HiddenModels): Promise<void>;
};

const names = (value: unknown) => (Array.isArray(value) ? value.filter((name): name is string => typeof name === "string") : []);

export function createHiddenModelsStore({ api, storage }: { api: Pick<TaraChat, "hiddenModels" | "saveHiddenModels">; storage: () => Storage | undefined }) {
  let owner: string | null = null;
  // Saves go one at a time, in the order they were made: each replaces the whole list.
  let queue: Promise<unknown> = Promise.resolve();
  let changed = 0;
  /** What the account is known to have. */
  let kept = NONE;

  const remember = (hidden: HiddenModels) => {
    try { storage()?.setItem(CACHE, JSON.stringify({ owner, hidden })); } catch { /* private mode: nothing is cached */ }
  };
  const remembered = (account: string): HiddenModels => {
    try {
      const cached = JSON.parse(storage()?.getItem(CACHE) ?? "null") as { owner?: string; hidden?: Partial<HiddenModels> } | null;
      return cached?.owner === account ? { makers: names(cached.hidden?.makers), models: names(cached.hidden?.models) } : NONE;
    } catch { return NONE; }
  };

  return create<HiddenModelsState>((set, get) => {
    /** What the account has, unless the person changed something meanwhile. */
    const read = async (account: string) => {
      const before = changed;
      const hidden = await api.hiddenModels();
      if (owner !== account || changed !== before) return;
      kept = hidden;
      set({ hidden });
      remember(hidden);
    };
    return {
      hidden: NONE,
      status: "idle",
      load: async (account) => {
        if (owner !== account) {
          owner = account;
          changed += 1;
          kept = remembered(account);
          set({ hidden: kept, status: "idle" });
        }
        // While a change is on its way, what the server still has is older than the screen.
        if (get().status === "saving") return;
        await read(account).catch(() => { /* The picker still works, as it was last seen. */ });
      },
      change: (hidden) => {
        const account = owner;
        const mine = ++changed;
        set({ hidden, status: "saving" });
        remember(hidden);
        const saved = queue.then(async () => {
          if (owner !== account) return;
          try {
            await api.saveHiddenModels(hidden);
            kept = hidden;
            if (changed === mine) set({ status: "saved" });
          } catch {
            if (changed !== mine) return;
            // What is shown is what the account has.
            set({ hidden: kept, status: "failed" });
            remember(kept);
          }
        });
        queue = saved;
        return saved;
      },
    };
  });
}

export const useHiddenModelsStore = createHiddenModelsStore({
  api: chatClient,
  storage: () => { try { return window.localStorage; } catch { return undefined; } },
});
