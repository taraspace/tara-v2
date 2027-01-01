"use client";

import { useEffect } from "react";

import { isRecent, markRead } from "@/lib/recent";
import { useHiddenModelsStore } from "@/stores/hidden-models-store";
import { useWorkspaceStore } from "@/stores/workspace-store";

/** The signed-in person's hidden models, read again when a screen that uses them opens, at most once a minute. */
export function useHiddenModels() {
  const account = useWorkspaceStore((state) => (state.viewer.status === "user" ? state.viewer.user.id : null));
  const load = useHiddenModelsStore((state) => state.load);
  useEffect(() => {
    const key = `hidden-models:${account}`;
    if (!account || isRecent(key)) return;
    markRead(key);
    void load(account);
  }, [account, load]);
  return useHiddenModelsStore();
}
