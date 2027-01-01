"use client";

/** Small pieces the Servers screens share. */
import { useState, type ReactNode } from "react";
import { Check, Copy } from "lucide-react";
import { Button } from "@tara/ui/ui/button";

import { stateOf, type Server } from "@/lib/servers/client";
import { cn } from "@/lib/utils";

export const card = "rounded-xl border border-border bg-card";
export const quiet = "text-xs text-muted-foreground";

const TONES = { good: "bg-emerald-500", wait: "bg-amber-500", off: "bg-muted-foreground/50", bad: "bg-destructive" };
export type Tone = keyof typeof TONES;

export function Dot({ tone }: { tone: Tone }) {
  return <span aria-hidden="true" className={cn("size-2 shrink-0 rounded-full", TONES[tone])} />;
}

export function State({ server }: { server: Server }) {
  const { label, tone } = stateOf(server);
  return <span className="inline-flex shrink-0 items-center gap-1.5 text-xs"><Dot tone={tone} />{label}</span>;
}

/** How full something is, as a line: past 90% it turns to the warning colour. */
export function Bar({ label, percent }: { label: string; percent?: number }) {
  const high = percent !== undefined && percent >= 90;
  return <div role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent === undefined ? undefined : Math.round(Math.min(100, percent))} className="h-1.5 overflow-hidden rounded-sm bg-muted">
    <div className={cn("h-full transition-[width] duration-500", high ? "bg-destructive" : "bg-accent")} style={{ width: `${percent === undefined ? 0 : Math.max(1, Math.min(100, percent))}%` }} />
  </div>;
}

export function CopyText({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  return <Button type="button" size="icon-xs" variant="ghost" aria-label={done ? "Copied" : label} title={label}
    onClick={() => void navigator.clipboard?.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); }, () => {})}>
    {done ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
  </Button>;
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return <section aria-label={title} className={cn(card, "space-y-3 p-4")}><h3 className="text-sm font-medium">{title}</h3>{children}</section>;
}
