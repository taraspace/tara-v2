"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";

import { ChatConversation, ConversationSkeleton } from "@/components/chat/chat-conversation";
import { Button } from "@tara/ui/ui/button";
import { fellowsClient } from "@/lib/fellows/client";
import { isRecent, markRead } from "@/lib/recent";
import { useWorkspaceStore } from "@/stores/workspace-store";

/** Every fellow's channel in a place, from the last time it was asked. */
const channels = new Map<string, string[]>();
async function channelsOf(team: string | undefined) {
  const place = team ?? "personal", key = `channels:${place}`;
  const known = channels.get(place);
  if (known && isRecent(key)) return known;
  const { fellows, shared } = await fellowsClient(team).list();
  const ids = [...(shared ? [shared.id] : []), ...fellows.map((fellow) => fellow.id)];
  channels.set(place, ids);
  markRead(key);
  return ids;
}

export function ChatSession({ id }: { id: string }) {
  const router = useRouter();
  const status = useWorkspaceStore((state) => state.viewer.status);
  const missing = useWorkspaceStore((state) => state.missing[id]);

  // Where the chat belongs, once it is read; a team's fellows are in that team's list.
  const team = useWorkspaceStore((state) => state.chats[id]?.team?.id);

  // A fellow's chat is its own channel, not a normal session. Old links move to the channel workspace.
  useEffect(() => {
    if (status !== "user" || missing) return;
    let stale = false;
    channelsOf(team).then(
      (ids) => { if (!stale && ids.includes(id)) router.replace(`/fellows/${id}`); },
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
