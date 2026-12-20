import type { Metadata } from "next";
import { Suspense } from "react";

import { ChatSession } from "@/components/chat/chat-session";

export const metadata: Metadata = { title: "Chat", robots: { index: false } };

export default function Page() {
  return (
    <Suspense>
      <ChatSession />
    </Suspense>
  );
}
