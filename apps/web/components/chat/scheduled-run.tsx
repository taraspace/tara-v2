"use client";

import { CalendarClock } from "lucide-react";
import type { ScheduledRun } from "@tara/sdk";

/** A Fellow's scheduled run: show the task and run number instead of the clock's raw prompt. */
export function ScheduledRunCard({ run, at, showTime = false }: { run: ScheduledRun; at: string; showTime?: boolean }) {
  const time = showTime && at ? new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";
  return <section aria-label={`Scheduled task: ${run.task}`} className="flex w-full flex-col gap-2 rounded-xl border border-border bg-card px-4 py-3 text-sm">
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
      <span className="inline-flex items-center gap-1.5 font-medium text-foreground"><CalendarClock className="size-3.5" aria-hidden="true" />Scheduled task</span>
      <span aria-hidden="true">·</span>
      <span>{run.fellow}</span>
      <span aria-hidden="true">·</span>
      <span>Run {run.run}</span>
      <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide">AI</span>
      {time ? <span className="ml-auto tabular-nums">{time}</span> : null}
    </div>
    <p className="whitespace-pre-wrap break-words text-sm text-foreground">{run.task}</p>
    <p className="text-xs text-muted-foreground">Started by the clock. Nobody can answer questions in this run.</p>
  </section>;
}
