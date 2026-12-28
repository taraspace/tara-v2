import { useEffect } from "react";
import { isOpen, type ChatView } from "@tara/sdk";

import { chatClient } from "@/lib/chat/client";

const told = new Set<string>();

/** Says that the person has read how a background job ended, once its reply is done and this chat is in front of them. */
export function useReadJobs(chat: ChatView | undefined) {
  useEffect(() => {
    const unread = (chat?.jobs ?? []).filter((job) => !job.seen && job.reply && chat?.turns.some((turn) => turn.id === job.reply && !isOpen(turn.status)));
    if (!unread.length) return;
    const tell = () => {
      if (document.visibilityState !== "visible") return;
      for (const { id } of unread) {
        if (told.has(id)) continue;
        told.add(id);
        // Said again the next time the chat is read.
        chatClient.seenJob(id).catch(() => told.delete(id));
      }
    };
    tell();
    document.addEventListener("visibilitychange", tell);
    return () => document.removeEventListener("visibilitychange", tell);
  }, [chat]);
}
