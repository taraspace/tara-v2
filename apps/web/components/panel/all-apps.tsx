"use client";

import { useRef, useState, type ReactNode } from "react";
import { ChevronLeft, Lock, Pin, Search } from "lucide-react";

import { Button } from "@tara/ui/ui/button";
import { Input } from "@tara/ui/ui/input";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { SisterLetter } from "@/components/panel/sister-letter";
import { useSearchKey } from "@/components/panel/use-search-key";
import { APP_GROUPS, APP_IDS, DOCK_MAX, ORBIT_APPS, searchApps, type AppGroup, type AppId } from "@/lib/orbit/apps";
import { opensLetter } from "@/lib/orbit/sister-letter";

type Kind = "all" | "pinned" | AppGroup;
const inGroup = (group: AppGroup) => APP_IDS.filter((app) => ORBIT_APPS[app].group === group);
const KINDS: readonly (readonly [Kind, string])[] = [["all", "All"], ["pinned", "Pinned"], ...APP_GROUPS.filter(([group]) => inGroup(group).length).map(([group, label]) => [group, group === "tara" ? "Tara" : label] as const)];

/** Every app with a few words on what it does, by group. Typing looks in all of them; the pin keeps one on Home. */
export function AllApps({ guest, unseen, pinned, onPin, onLaunch, onBack, footer }: { guest: boolean; unseen: boolean; pinned: readonly AppId[]; onPin: (app: AppId) => void; onLaunch: (app: AppId) => void; onBack: () => void; footer: ReactNode }) {
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<Kind>("all");
  const input = useRef<HTMLInputElement>(null);
  useSearchKey(input);

  const text = query.trim(), letter = opensLetter(text);
  const full = pinned.length >= DOCK_MAX;
  const shelves: { label: string; apps: readonly AppId[] }[] = (text
    ? [{ label: "Found", apps: searchApps(text) }]
    : kind === "pinned" ? [{ label: "Pinned to Home", apps: pinned }]
    : APP_GROUPS.filter(([group]) => kind === "all" || group === kind).map(([group, label]) => ({ label, apps: inGroup(group) }))).filter(({ apps }) => apps.length);
  const count = shelves.reduce((sum, { apps }) => sum + apps.length, 0);

  const row = (app: AppId) => {
    const { name, note, short, icon: Icon, needsAccount } = ORBIT_APPS[app];
    const kept = pinned.includes(app), locked = guest && needsAccount, fresh = app === "artifacts" && unseen;
    return <li key={app} className="flex min-w-0 items-center rounded-xl hover:bg-muted/60">
      <button type="button" data-app={app} title={note} onClick={() => onLaunch(app)} className="flex min-h-14 min-w-0 flex-1 touch-manipulation items-center gap-3 rounded-xl py-2 pl-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <span className={`orbit-icon orbit-icon-${app} relative grid size-10 shrink-0 place-items-center ${locked ? "opacity-50" : ""}`}>
          <Icon className="size-5" strokeWidth={1.75} aria-hidden="true" />
          {fresh ? <span className="absolute -top-0.5 -right-0.5 size-2.5 rounded-full border-2 border-background bg-accent" /> : null}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-foreground">{name}{fresh ? <span className="sr-only">, something new</span> : null}</span>
          <span className="block truncate text-xs text-muted-foreground">{short ?? note}</span>
        </span>
        {locked ? <Lock className="size-3.5 shrink-0 text-muted-foreground" aria-label="Needs an account" /> : null}
      </button>
      <Button type="button" variant="ghost" size="icon" disabled={full && !kept} aria-pressed={kept} aria-label={`Keep ${name} on Home`} title={kept ? "Remove from Home" : full ? `Home holds ${DOCK_MAX} apps` : "Keep on Home"} onClick={() => onPin(app)} className={`size-11 shrink-0 ${kept ? "text-foreground" : "text-muted-foreground"}`}>
        <Pin className={kept ? "fill-current" : ""} aria-hidden="true" />
      </Button>
    </li>;
  };

  return <div className="@container flex min-h-0 flex-1 flex-col">
    <div className="mx-auto w-full max-w-4xl shrink-0 space-y-3 px-4 pt-1 pb-3 lg:pt-4">
      <div className="-ml-2 flex items-center gap-1">
        <Button type="button" variant="ghost" size="icon" className="size-10" aria-label="Back to Home" onClick={onBack}><ChevronLeft aria-hidden="true" /></Button>
        <h3 className="min-w-0 flex-1 truncate text-base font-semibold">All apps</h3>
        <span role="status" className="text-xs text-muted-foreground">{count === 1 ? "1 app" : `${count} apps`}</span>
      </div>
      <form role="search" className="relative" onSubmit={(event) => { event.preventDefault(); const first = text && !letter ? shelves[0]?.apps[0] : undefined; if (first) onLaunch(first); }}>
        <Search className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Input ref={input} type="search" aria-label="Search apps" placeholder="Search by name or what it does" autoComplete="off" value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === "Escape") setQuery(""); }} className="h-12 rounded-pill border-border/70 bg-card pr-4 pl-11 text-sm shadow-sm" />
      </form>
      {text ? null : <ScrollArea orientation="horizontal" className="-mx-4">
        <div role="group" aria-label="Kind of app" className="flex w-max gap-1.5 px-4 py-0.5">
          {KINDS.map(([id, label]) => <button key={id} type="button" aria-pressed={kind === id} onClick={() => setKind(id)} className={`h-9 shrink-0 rounded-pill border px-3.5 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-11 ${kind === id ? "border-accent bg-accent text-accent-foreground" : "border-border text-foreground hover:bg-muted"}`}>{label}</button>)}
        </div>
      </ScrollArea>}
    </div>
    {/* Keyed so that each kind opens at its top. */}
    <ScrollArea key={text ? "found" : kind} className="flex-1">
      <div className="mx-auto w-full max-w-4xl space-y-5 px-2 pb-6 @lg:px-4">
        {letter ? <SisterLetter /> : shelves.map(({ label, apps }) => <section key={label} aria-label={label} className="space-y-1">
          <h4 className="px-2 text-sm font-semibold text-muted-foreground">{label}</h4>
          <ul className="grid grid-cols-1 gap-x-3 gap-y-0.5 @lg:grid-cols-2 @3xl:grid-cols-3">{apps.map(row)}</ul>
        </section>)}
        {count || letter ? null : <p className="px-2 py-4 text-sm text-muted-foreground">{text ? `No app matches “${text}”. Try another word.` : "Nothing is pinned yet. Press the pin beside an app to keep it on Home."}</p>}
        {footer}
      </div>
    </ScrollArea>
  </div>;
}
