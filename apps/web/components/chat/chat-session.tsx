"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect } from "react";

import { ChatConversation, ConversationSkeleton } from "@/components/chat/chat-conversation";
import { Button } from "@tara/ui/ui/button";
import { fellowsClient } from "@/lib/fellows/client";
import { useWorkspaceStore } from "@/stores/workspace-store";

export function ChatSession() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const status = useWorkspaceStore((state) => state.viewer.status);
  const missing = useWorkspaceStore((state) => state.missing[id]);

  // Where the chat belongs, once it is read; a team's fellows are in that team's list.
  const team = useWorkspaceStore((state) => state.chats[id]?.team?.id);

  // A fellow's chat is its own channel, not a normal session. Old links move to the channel workspace.
  useEffect(() => {
    if (status !== "user" || missing) return;
    let stale = false;
    fellowsClient(team).list().then(
      ({ fellows, shared }) => { if (!stale && (shared?.id === id || fellows.some((fellow) => fellow.id === id))) router.replace(`/fellows/${id}`); },
      () => undefined,
    );
    return () => { stale = true; };
  }, [id, status, missing, team, router]);

  if (status === "loading") return <ConversationSkeleton />;
  if (status === "user" && !missing) return <ChatConversation key={id} sessionId={id} />;
  const signedIn = status === "user";
  return <div className="flex h-full flex-col items-center justify-center gap-3 px-4 text-center">
    <p className="text-sm text-muted-foreground">{signedIn ? "This session is not in your account." : "Sign in to open your sessions."}</p>
    <Button nativeButton={false} render={<Link href={signedIn ? "/chat" : `/login?next=${encodeURIComponent(`/chat/${id}`)}`} />} variant="outline" size="sm">{signedIn ? "Start a new session" : "Sign in"}</Button>
  </div>;
}
