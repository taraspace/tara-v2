import { ChatFrame } from "@/components/chat/chat-frame";

/** Stays mounted while moving between sessions, so Orbit and its apps do too. */
export default function Layout({ children }: { children: React.ReactNode }) {
  return <ChatFrame>{children}</ChatFrame>;
}
