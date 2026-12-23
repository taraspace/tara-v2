"use client";

import { ChatHostProvider } from "@tara/ui/chat/host";
import type { ReactNode } from "react";

import { chatClient } from "@/lib/chat/client";
import { pictureSrc } from "@/lib/pictures";

const host = { pictureSrc, fullCall: (turn: string, call: string) => chatClient.call(turn, call) };

/** Tells the shared chat components how this website reaches a stored picture. */
export function WebChatHost({ children }: { children: ReactNode }) {
  return <ChatHostProvider value={host}>{children}</ChatHostProvider>;
}
