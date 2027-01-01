"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Check, Square, X } from "lucide-react";

import { chatLinkClick } from "@/lib/chat/go";
import { clock, type Work } from "@/lib/workspace/session-groups";

/** The dots a chat shows while Tara thinks. Still ones say the same without drawing the eye. */
export function WorkingDots({ moving }: { moving: boolean }) {
  return <span aria-hidden="true" className="flex shrink-0 items-center gap-[3px]">
    {[0, 150, 300].map((delay) => <span key={delay} className={`size-1 rounded-full bg-foreground ${moving ? "tara-ai-dot" : ""}`} style={moving ? { animationDelay: `${delay}ms` } : undefined} />)}
  </span>;
}

function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  // Not read out every second.
  return <span aria-hidden="true" className="shrink-0 font-mono text-xs tabular-nums text-muted-foreground">{clock(now - since)}</span>;
}

export type Ended = { work: Work; end: "done" | "failed" };

/** What Tara is doing in any session, and a way to stop it from here. It tells; the buddy is what calls the person. */
export function WorkingNow({ works, ended, activeId, stopping = {}, stopFailed = {}, onNavigate, onStop }: { works: Work[]; ended: Ended[]; activeId?: string; /** By chat: the replies asked to stop, and where asking failed. */ stopping?: Record<string, string[] | undefined>; stopFailed?: Record<string, boolean | undefined>; onNavigate: () => void; onStop: (work: Work) => void }) {
  const router = useRouter();
  // Drawn in one order, so a row that ends stays where it is.
  const rows = [...works.map((work) => ({ work, end: null })), ...ended].sort((a, b) => b.work.since - a.work.since || a.work.key.localeCompare(b.work.key));
  if (!rows.length) return null;
  const lively = works[0]?.key;
  return <section aria-label="Working now">
    <h2 className="flex h-8 items-center px-2 text-xs font-medium text-muted-foreground">Working now</h2>
    <ul>{rows.map(({ work, end }) => {
      // A background job is stopped on its own, not with its chat's reply.
      const halting = !work.job && Boolean(stopping[work.chat]);
      const step = halting ? "Stopping…" : !work.job && stopFailed[work.chat] ? "Could not stop. Try again" : work.step;
      return <li key={work.key} data-active={activeId === work.chat} className="group/work flex items-center rounded-lg hover:bg-sidebar-accent/60 data-[active=true]:bg-sidebar-accent">
      <Link href={`/chat/${work.chat}`} prefetch={false} onClick={(event) => { onNavigate(); chatLinkClick(event, router); }} aria-current={activeId === work.chat ? "page" : undefined} className="min-w-0 flex-1 rounded-lg py-1.5 pl-2 outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <span className="block truncate text-sm sm:text-[13px]" title={work.title}>{work.title}</span>
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
          {end === "done" ? <Check className="size-3.5 shrink-0 animate-in text-foreground duration-200 fade-in zoom-in-50" aria-hidden="true" /> : end ? <X className="size-3.5 shrink-0 text-destructive" aria-hidden="true" /> : <WorkingDots moving={work.key === lively} />}
          <span className="truncate">{end === "done" ? "Done" : end ? "Did not finish" : step}</span>
        </span>
      </Link>
      {end ? null : <>
        <span className="pl-1.5"><Elapsed since={work.since} /></span>
        <button type="button" aria-label={halting ? `Stopping ${work.title}` : `Stop ${work.title}`} title={halting ? "Stopping…" : "Stop"} aria-disabled={halting} onClick={() => { if (!halting) onStop(work); }} className="aria-disabled:opacity-50 mx-0.5 grid size-10 shrink-0 place-items-center rounded-md text-muted-foreground outline-none hover:bg-sidebar-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring sm:size-7">
          <Square className="size-3" aria-hidden="true" />
        </button>
      </>}
    </li>;
    })}</ul>
  </section>;
}
