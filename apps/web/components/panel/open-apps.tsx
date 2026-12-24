"use client";

import { useRef, useState, type PointerEvent } from "react";
import { X } from "lucide-react";

import { Button } from "@tara/ui/ui/button";
import { ORBIT_APPS, type AppId } from "@/lib/orbit/apps";

type OpenAppsProps = { tabs: AppId[]; onLaunch: (app: AppId) => void; onClose: (app: AppId) => void; onCloseAll: () => void; className?: string };

/** The open apps as cards, like a phone's app switcher: tap to go back to one, × or a sideways swipe to close it. */
export function OpenApps({ tabs, onLaunch, onClose, onCloseAll, className = "" }: OpenAppsProps) {
  if (!tabs.length) return null;
  return <section aria-label="Open now" className={`space-y-3 ${className}`}>
    <div className="flex min-h-8 items-center justify-between gap-3">
      <h3 className="text-base font-semibold text-foreground">Open now</h3>
      {tabs.length > 1 ? <Button type="button" variant="ghost" size="sm" className="-mr-2 text-muted-foreground" onClick={onCloseAll}>Close all</Button> : null}
    </div>
    <ul className="grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-2.5">
      {tabs.map((app) => <Card key={app} app={app} onLaunch={onLaunch} onClose={onClose} />)}
    </ul>
  </section>;
}

/** How far a card is pulled before letting go closes it. */
const AWAY = 72;

function Card({ app, onLaunch, onClose }: { app: AppId } & Pick<OpenAppsProps, "onLaunch" | "onClose">) {
  const { name, icon: Icon } = ORBIT_APPS[app];
  const [pulled, setPulled] = useState(0);
  const from = useRef<number | null>(null);
  const swiped = useRef(false);
  const start = (event: PointerEvent) => {
    swiped.current = false;
    if (event.pointerType !== "mouse") from.current = event.clientX;
  };
  const move = (event: PointerEvent) => {
    if (from.current === null) return;
    const by = event.clientX - from.current;
    if (Math.abs(by) > 8) swiped.current = true;
    if (swiped.current) setPulled(by);
  };
  const end = (event: PointerEvent) => {
    if (from.current === null) return;
    const by = event.clientX - from.current;
    from.current = null;
    // Back in place either way: if the person keeps their unsaved work, the card is still here.
    setPulled(0);
    if (event.type === "pointerup" && Math.abs(by) >= AWAY) onClose(app);
  };
  // Up and down still scrolls the page (pan-y); only a sideways pull is ours.
  return <li onPointerDown={start} onPointerMove={move} onPointerUp={end} onPointerCancel={end}
    style={pulled ? { transform: `translateX(${pulled}px)`, opacity: Math.max(0.3, 1 - Math.abs(pulled) / 200) } : undefined}
    className={`flex min-w-0 touch-pan-y items-center rounded-xl border border-border bg-card/80 select-none hover:border-accent/50 hover:bg-card ${pulled ? "" : "motion-safe:transition-[transform,opacity]"}`}>
    <button type="button" data-app={app} onClick={() => { if (!swiped.current) onLaunch(app); }} className="flex min-w-0 flex-1 items-center gap-2 rounded-xl py-3 pl-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <span className={`orbit-icon orbit-icon-${app} grid size-9 shrink-0 place-items-center`}><Icon className="size-4.5" strokeWidth={1.75} aria-hidden="true" /></span>
      <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">{name}</span>
    </button>
    <Button type="button" variant="ghost" size="icon" className="size-10 shrink-0 text-muted-foreground" aria-label={`Close ${name}`} title={`Close ${name}`} onClick={() => { if (!swiped.current) onClose(app); }}><X aria-hidden="true" /></Button>
  </li>;
}
