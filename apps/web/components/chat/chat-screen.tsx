"use client";

import { usePathname } from "next/navigation";

import { ChatSession } from "@/components/chat/chat-session";
import { NewChat } from "@/components/chat/new-chat";
import { chatInPath } from "@/lib/chat/go";

/** Both `/chat` and `/chat/{id}`. Which one is read from the address, so going from one to another needs no new page. */
export function ChatScreen() {
  const id = chatInPath(usePathname());
  return id ? <ChatSession id={id} /> : <NewChat />;
}
