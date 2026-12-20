import type { Metadata } from "next";

import { NewChat } from "@/components/chat/new-chat";

export const metadata: Metadata = { title: "Chat", robots: { index: false } };

export default function Page() {
  return <NewChat />;
}
