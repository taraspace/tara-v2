"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { CalendarDays, MessageSquareText, NotebookPen } from "lucide-react";

import { calendarClient } from "@/lib/calendar/client";
import { chatClient } from "@/lib/chat/client";
import { goToChat } from "@/lib/chat/go";
import { notesClient } from "@/lib/notes/client";
import { goingOn, type Going } from "@/lib/orbit/continue";
import { hasUnsaved } from "@/lib/use-unsaved-warning";
import { usePanelStore } from "@/stores/panel-store";

const ICONS = { job: MessageSquareText, event: CalendarDays, note: NotebookPen };
/** Coming back to Home within this asks the core nothing. */
const KEPT = 30_000;
/** While Tara works on something, so a card does not say so after she is done. */
const EVERY = 20_000;
const DAY = 86_400_000;

/** What was found last, for the person it belongs to, so Home is drawn whole when they come back to it. */
let last: { owner: string; at: number; found: Going[] } | null = null;

async function look(owner: string) {
  const now = Date.now();
  // One that cannot be reached leaves the others.
  const [jobs, events, notes] = await Promise.all([
    chatClient.jobs().catch(() => []),
    calendarClient.feed(new Date(now), new Date(now + DAY)).then((feed) => feed.items, () => []),
    notesClient.list("", false).catch(() => []),
  ]);
  return (last = { owner, at: now, found: goingOn({ jobs, events, notes }, now) });
}

/** Where the person left off. Nothing is drawn when there is nothing to go back to. */
export function ContinueCards({ owner }: { owner: string }) {
  const router = useRouter();
  const [found, setFound] = useState<Going[] | null>(() => (last?.owner === owner ? last.found : null));
  const working = !!found?.some((one) => one.kind === "job");

  useEffect(() => {
    let gone = false;
    const refresh = (kept: number) => {
      if (document.hidden || (last?.owner === owner && Date.now() - last.at < kept)) return;
      void look(owner).then((fresh) => { if (!gone) setFound(fresh.found); });
    };
    const back = () => refresh(KEPT);
    back();
    document.addEventListener("visibilitychange", back);
    const timer = working ? window.setInterval(() => refresh(0), EVERY) : 0;
    return () => {
      gone = true;
      document.removeEventListener("visibilitychange", back);
      window.clearInterval(timer);
    };
  }, [owner, working]);

  const open = (one: Going) => {
    const panel = usePanelStore.getState();
    if (one.kind === "job") {
      // On a phone the apps cover the chat.
      if (!window.matchMedia("(min-width: 1024px)").matches) panel.setOpen(false, false);
      goToChat(`/chat/${encodeURIComponent(one.chat)}`, router);
    } else if (one.kind === "event") panel.launch("calendar");
    else {
      panel.launch("notes");
      // Words not saved yet in another note are kept: Notes opens where it was.
      if (!hasUnsaved("notes")) panel.setNote(one.note);
    }
  };

  if (found && !found.length) return null;
  return <section aria-label="Continue" aria-busy={!found} className="space-y-3">
    <h3 className="text-base font-semibold text-foreground">Continue</h3>
    <ul className="grid gap-2 @xl:grid-cols-3 @xl:gap-3">
      {found ? found.map((one) => {
        const Icon = ICONS[one.kind];
        return <li key={one.key} className="min-w-0">
          <button type="button" onClick={() => open(one)} className="flex h-full w-full min-w-0 items-center gap-3 rounded-2xl border border-border bg-card/75 px-4 py-3 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring @xl:min-h-32 @xl:flex-col @xl:items-stretch @xl:gap-1 @xl:py-4">
            <span className="flex items-center justify-between gap-2 @xl:mb-auto">
              <Icon className="size-5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
              <span className="hidden truncate text-xs text-muted-foreground @xl:block">{one.when}</span>
            </span>
            <span className="min-w-0 flex-1 @xl:flex-none">
              <span className="block truncate text-sm font-medium text-foreground">{one.title}</span>
              <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                {one.kind === "job" ? <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-accent motion-safe:animate-pulse" /> : null}
                <span className="truncate">{one.about}</span>
              </span>
            </span>
            <span className="shrink-0 text-xs text-muted-foreground @xl:hidden">{one.when}</span>
          </button>
        </li>;
      }) : [0, 1, 2].map((one) => <li key={one} aria-hidden="true" className={`h-15 rounded-2xl bg-muted/50 motion-safe:animate-pulse @xl:h-32 ${one ? "hidden @xl:block" : ""}`} />)}
    </ul>
  </section>;
}
