import type { Metadata } from "next";

import { ChatScreen } from "@/components/chat/chat-screen";

export const metadata: Metadata = { title: "Chat", robots: { index: false } };

export default function Page() {
  return <ChatScreen />;
}
