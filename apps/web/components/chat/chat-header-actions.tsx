"use client";

import Link from "next/link";
import { Check, Copy, Download, SquarePen } from "lucide-react";
import { memo, useState } from "react";

import { Button } from "@tara/ui/ui/button";
import { downloadText, exportFilename, toMarkdown, type ExportMessage } from "@/lib/chat/conversation-io";
import { useWorkspaceStore } from "@/stores/workspace-store";

type Props = { title: string; messages: readonly ExportMessage[] };

/** Takes the whole conversation along as Markdown, copied or as a file. Shown inside Context. */
export function ExportConversation({ title, messages }: Props) {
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

  return <div className="mt-4 grid grid-cols-2 gap-2">
    <Button type="button" variant="outline" size="sm" title="Copy conversation" onClick={copyAll}>
      {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}{copied ? "Copied" : "Copy chat"}
    </Button>
    <Button type="button" variant="outline" size="sm" title="Save the conversation as a Markdown file" onClick={() => downloadText(exportFilename(title), markdown())}>
      <Download aria-hidden="true" />Save as file
    </Button>
  </div>;
}

/** Per-chat tools: start over. Copying and saving the conversation is inside Context. */
export const ChatHeaderActions = memo(function ChatHeaderActions({ messages }: Pick<Props, "messages">) {
  const startNewChat = useWorkspaceStore((state) => state.startNewChat);
  if (!messages.length) return null;
  return <Button type="button" variant="ghost" size="icon-sm" className="h-8 min-w-8 rounded-lg text-muted-foreground hover:text-foreground [&_svg]:size-3.5" aria-label="New session" title="New session (Ctrl/Cmd+Shift+O)" nativeButton={false} render={<Link href="/chat" onClick={() => startNewChat()} />}>
    <SquarePen aria-hidden="true" />
  </Button>;
});
