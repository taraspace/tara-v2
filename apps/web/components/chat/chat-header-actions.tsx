"use client";

import Link from "next/link";
import { Check, Copy, SquarePen } from "lucide-react";
import { memo, useState } from "react";

import { Button } from "@tara/ui/ui/button";
import { toMarkdown, type ExportMessage } from "@/lib/chat/conversation-io";
import { useWorkspaceStore } from "@/stores/workspace-store";

type Props = { title: string; messages: readonly ExportMessage[] };

/** Copies the whole conversation as Markdown: an icon in the header, a named button (`named`) where there is room. */
export function CopyConversation({ title, messages, named }: Props & { named?: boolean }) {
  const [copied, setCopied] = useState(false);
  if (!messages.length) return null;
  const markdown = () => toMarkdown(title, messages);

  const copyAll = async () => {
    const text = markdown();
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const area = document.createElement("textarea");
      area.value = text;
      document.body.appendChild(area);
      area.select();
      document.execCommand("copy");
      area.remove();
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return <Button type="button" variant={named ? "outline" : "ghost"} size={named ? "sm" : "icon-sm"} className={named ? "mt-4 w-full @md:hidden" : "hidden h-8 min-w-8 rounded-lg text-muted-foreground hover:text-foreground @md:inline-flex [&_svg]:size-3.5"} aria-label={named ? undefined : "Copy conversation"} title="Copy conversation" onClick={copyAll}>
    {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}{named ? (copied ? "Copied" : "Copy conversation") : null}
  </Button>;
}

/** Per-chat tools: copy the conversation (in a narrow header, inside Context instead), or start over. */
export const ChatHeaderActions = memo(function ChatHeaderActions({ title, messages }: Props) {
  const startNewChat = useWorkspaceStore((state) => state.startNewChat);
  if (!messages.length) return null;
  return <>
    <CopyConversation title={title} messages={messages} />
    <Button type="button" variant="ghost" size="icon-sm" className="h-8 min-w-8 rounded-lg text-muted-foreground hover:text-foreground [&_svg]:size-3.5" aria-label="New session" title="New session (Ctrl/Cmd+Shift+O)" nativeButton={false} render={<Link href="/chat" onClick={() => startNewChat()} />}>
      <SquarePen aria-hidden="true" />
    </Button>
  </>;
});
