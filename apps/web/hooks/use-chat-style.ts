"use client";

import { useEffect } from "react";

import { isRecent, markRead } from "@/lib/recent";
import { useChatStyleStore } from "@/stores/chat-style-store";
import { useWorkspaceStore } from "@/stores/workspace-store";

/** The signed-in person's thread style, read again when a screen that uses it opens, at most once a minute. Guests see the default. */
export function useChatStyle() {
  const account = useWorkspaceStore((state) => (state.viewer.status === "user" ? state.viewer.user.id : null));
  const load = useChatStyleStore((state) => state.load);
  useEffect(() => {
    const key = `chat-style:${account}`;
    if (!account || isRecent(key)) return;
    markRead(key);
    void load(account);
  }, [account, load]);
  return useChatStyleStore((state) => state.style);
}
