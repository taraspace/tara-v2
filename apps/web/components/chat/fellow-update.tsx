"use client";

import { ArrowUpRight, CalendarClock } from "lucide-react";
import type { FellowTaskUpdate } from "@tara/sdk";
import { MessageResponse } from "@tara/ui/chat/message";

/** A small update posted to the Fellow channel when one task run finishes. */
export function FellowUpdateCard({ update, at, text, showTime = false, onOpen }: {
  update: FellowTaskUpdate;
  at: string;
  text: string;
  showTime?: boolean;
  onOpen?: (sessionId: string, title: string) => void;
}) {
  const time = showTime && at ? new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";
  return <section aria-label={`Task update: ${update.task}`} className="flex w-full flex-col gap-2 rounded-xl border border-border bg-card px-4 py-3 text-sm">
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
      <span className="inline-flex items-center gap-1.5 font-medium text-foreground"><CalendarClock className="size-3.5" aria-hidden="true" />Task update</span>
      <span aria-hidden="true">·</span>
      <span className="min-w-0 max-w-full truncate" title={update.task}>{update.task}</span>
      <span aria-hidden="true">·</span>
      <span>Run {update.run}</span>
      <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide">AI</span>
      {time ? <span className="ml-auto tabular-nums">{time}</span> : null}
    </div>
    <MessageResponse className="text-sm">{text}</MessageResponse>
    {onOpen ? <button
      type="button"
      onClick={() => onOpen(update.sessionId, update.task)}
      className="inline-flex w-fit items-center gap-1 rounded-full border border-border px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:border-accent/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      Open task session <ArrowUpRight className="size-3.5" aria-hidden="true" />
    </button> : null}
  </section>;
}
