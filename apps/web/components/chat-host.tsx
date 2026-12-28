"use client";

import { ChatHostProvider } from "@tara/ui/chat/host";
import type { SentFile } from "@tara/ui/chat/thread-message";
import type { ReactNode } from "react";

import { chatClient } from "@/lib/chat/client";
import { pictureSrc } from "@/lib/pictures";
import { reader, readThen, stopReading, unreadable } from "@/lib/voice/speak";
import { isWide, usePanelStore } from "@/stores/panel-store";
import { useTeamStore } from "@/stores/team-store";

const host = {
  pictureSrc,
  openPicture: (value: string) => {
    // The Images app is the person's own, and is put away while they are in a team.
    if (useTeamStore.getState().place) return;
    const { showPicture, setOpen } = usePanelStore.getState();
    showPicture({ url: pictureSrc(value) });
    setOpen(true, isWide());
  },
  openFile: (file: SentFile) => {
    const { showFile, setOpen } = usePanelStore.getState();
    showFile(file);
    setOpen(true, isWide());
  },
  fullCall: (turn: string, call: string) => chatClient.call(turn, call),
  toBackground: (turn: string, call: string) => chatClient.background(turn, call),
  // The speaker button under a reply uses the reader and voice chosen in Settings → Read aloud.
  readAloud: { read: (markdown: string, onDone: () => void) => unreadable(markdown) || readThen(markdown, onDone), stop: stopReading, about: reader },
};

/** Tells the shared chat components how this website reaches a stored picture. */
export function WebChatHost({ children }: { children: ReactNode }) {
  return <ChatHostProvider value={host}>{children}</ChatHostProvider>;
}
