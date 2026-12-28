"use client";

import { useEffect } from "react";

import { useHiddenModelsStore } from "@/stores/hidden-models-store";
import { useWorkspaceStore } from "@/stores/workspace-store";

/** The signed-in person's hidden models, read again each time a screen that uses them opens. */
export function useHiddenModels() {
  const account = useWorkspaceStore((state) => (state.viewer.status === "user" ? state.viewer.user.id : null));
  const load = useHiddenModelsStore((state) => state.load);
  useEffect(() => { if (account) void load(account); }, [account, load]);
  return useHiddenModelsStore();
}
