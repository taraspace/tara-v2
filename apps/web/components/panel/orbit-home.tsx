"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type MouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ChevronLeft, Orbit, Lock, Pin, PinOff, Search, Sparkles } from "lucide-react";

import { Button } from "@tara/ui/ui/button";
import { Input } from "@tara/ui/ui/input";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { OpenApps } from "@/components/panel/open-apps";
import { APP_GROUPS, APP_IDS, DOCK_MAX, ORBIT_APPS, searchApps, type AppId } from "@/lib/orbit/apps";
import { setOrbitPrefs, useOrbitPrefs } from "@/lib/orbit/prefs";
import { usePanelStore } from "@/stores/panel-store";

const GRIDS = {
  tight: "grid-cols-[repeat(auto-fill,minmax(4.5rem,1fr))] gap-x-1 gap-y-2",
  normal: "grid-cols-[repeat(auto-fill,minmax(5rem,1fr))] gap-x-2 gap-y-5",
  roomy: "grid-cols-[repeat(auto-fill,minmax(6.5rem,1fr))] gap-x-4 gap-y-8",
} as const;

/** Typing this anywhere but a text box opens search. ⌘K is the workspace's own search. */
const SEARCH_KEY = "/";

const typingSomewhere = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));

type HomeProps = { guest: boolean; unseen: boolean; tabs: AppId[]; onLaunch: (app: AppId) => void; onText: (text: string) => void; onClose: (app: AppId) => void; onCloseAll: () => void; bar: HTMLElement | null; /** A team's name and its apps: only those are offered, and there is no Dock to keep. */ team?: string; apps?: readonly AppId[] };

/** Starter prompts a person can tap to try Tara: they land in the message box. */
const TRY_PROMPTS = [
  "What can you do?",
  "Summarize my notes from this week",
  "What's on my calendar today?",
  "Make me a drawing of a sunset",
] as const;

/**
 * For you: where the person left off, then a few prompts to try.
 * Open apps come first (tapping returns to them); the prompts put words in the message box.
 */
function ForYou({ unseen, tabs, onLaunch, onText }: { guest: boolean; unseen: boolean; tabs: AppId[]; onLaunch: (app: AppId) => void; onText: (text: string) => void }) {
  const pickUp = tabs.slice(0, 3);
  return <section aria-label="For you" className="space-y-2">
    <div className="flex items-baseline justify-between gap-3"><h3 className="text-base font-semibold text-foreground">For you</h3><span className="text-xs text-muted-foreground">Quick starts</span></div>
    <div className="flex flex-wrap gap-1.5">
      {unseen ? <button type="button" onClick={() => onLaunch("artifacts")} className="rounded-full border border-accent/50 bg-accent/10 px-3 py-1.5 text-xs font-medium text-foreground outline-none hover:bg-accent/20 focus-visible:ring-2 focus-visible:ring-ring">See what Tara made for you</button> : null}
      {pickUp.map((app) => <button key={app} type="button" onClick={() => onLaunch(app)} className="rounded-full border border-border bg-card px-3 py-1.5 text-xs text-foreground outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring">Continue in {ORBIT_APPS[app].name}</button>)}
    </div>
    <div className="flex flex-wrap gap-1.5">
      {TRY_PROMPTS.map((prompt) => <button key={prompt} type="button" onClick={() => onText(prompt)} className="rounded-full border border-dashed border-border px-3 py-1.5 text-xs text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">“{prompt}”</button>)}
    </div>
  </section>;
}

/**
 * Search first: a search bar at the top, then the apps that are open and a short list of suggestions.
 * Typing filters every app; Enter opens the first match, or asks Tara when nothing matches.
 */
function SearchHome({ guest, unseen, tabs, onLaunch, onText, onClose, onCloseAll, onShowAll, team, apps = APP_IDS }: Omit<HomeProps, "bar"> & { onShowAll?: () => void }) {
  const prefs = useOrbitPrefs();
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const pinned = team ? apps : prefs.dock;
  const locked = (app: AppId) => guest && ORBIT_APPS[app].needsAccount;
  const text = query.trim();
  const found = text ? searchApps(text, apps).slice(0, 12) : [];
  const chosen = Math.min(picked, Math.max(0, found.length - 1));

  useEffect(() => {
    const focus = (event: KeyboardEvent) => {
      if (event.key !== SEARCH_KEY || event.metaKey || event.ctrlKey || event.altKey || typingSomewhere(event.target)) return;
      // Out of sight: the other place's Orbit (Personal or the team) is the one shown.
      if (!input.current?.offsetParent) return;
      event.preventDefault();
      input.current.focus();
    };
    window.addEventListener("keydown", focus);
    return () => window.removeEventListener("keydown", focus);
  }, []);

  const ask = () => {
    if (!text) return;
    onText(text);
    setQuery("");
    setPicked(0);
  };
  const open = (app: AppId) => {
    setQuery("");
    setPicked(0);
    onLaunch(app);
  };

  const openApps = tabs.length ? tabs : pinned.slice(0, 4);
  const suggested = [...pinned, ...apps].filter((app, index, list) => list.indexOf(app) === index && !openApps.includes(app)).slice(0, 6);

  return <div className="space-y-6">
    {unseen ? <button type="button" onClick={() => onLaunch("artifacts")} className="rounded-full border border-accent/50 bg-accent/10 px-3 py-1.5 text-xs font-medium text-foreground outline-none hover:bg-accent/20 focus-visible:ring-2 focus-visible:ring-ring">See what Tara made for you</button> : null}
    <form role="search" className="relative" onSubmit={(event) => { event.preventDefault(); if (found[chosen]) open(found[chosen]); else ask(); }}>
      <Search className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
      <Input
        ref={input}
        type="search"
        aria-label="Search apps or ask Tara"
        placeholder="Search apps, or ask Tara…"
        autoComplete="off"
        value={query}
        onChange={(event) => { setQuery(event.target.value); setPicked(0); }}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") { event.preventDefault(); setPicked(Math.min(chosen + 1, Math.max(0, found.length - 1))); }
          else if (event.key === "ArrowUp") { event.preventDefault(); setPicked(Math.max(chosen - 1, 0)); }
          else if (event.key === "Escape") { setQuery(""); setPicked(0); }
        }}
        className="h-12 rounded-full border-border/70 bg-card pr-4 pl-11 text-sm shadow-sm"
      />
    </form>

    {text ? <>
      {found.length ? <ul role="listbox" aria-label="Apps" className="space-y-0.5">
        {found.map((app, index) => {
          const { name, note, icon: Icon } = ORBIT_APPS[app];
          return <li key={app} role="option" aria-selected={index === chosen}>
            <button type="button" onMouseEnter={() => setPicked(index)} onClick={() => open(app)} className={`flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring ${index === chosen ? "bg-muted" : "hover:bg-muted/60"}`}>
              <span className={`orbit-icon orbit-icon-${app} grid size-8 shrink-0 place-items-center`}><Icon className="size-4" strokeWidth={1.75} aria-hidden="true" /></span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm text-foreground">{name}</span>
                <span className="block truncate text-xs text-muted-foreground">{note}</span>
              </span>
              {locked(app) ? <Lock className="size-3.5 shrink-0 text-muted-foreground" aria-label="Needs an account" /> : null}
            </button>
          </li>;
        })}
      </ul> : <p role="status" className="text-sm text-muted-foreground">No app matches “{text}”.</p>}
      <button type="button" onClick={ask} className="flex w-full items-center gap-3 rounded-xl border border-dashed border-border px-3 py-2.5 text-left outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring">
        <span className="grid size-8 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground"><Sparkles className="size-4" aria-hidden="true" /></span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm text-foreground">Ask Tara: “{text}”</span>
          <span className="block text-xs text-muted-foreground">Puts it in the message box</span>
        </span>
      </button>
    </> : <>
      {tabs.length ? <OpenApps tabs={tabs} onLaunch={onLaunch} onClose={onClose} onCloseAll={onCloseAll} /> : <section aria-label="Your apps" className="space-y-3">
        <div className="flex items-baseline justify-between gap-3"><h3 className="text-base font-semibold text-foreground">Your apps</h3><span className="text-xs text-muted-foreground">Tap to open</span></div>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-2.5">
          {openApps.map((app) => {
            const { name, icon: Icon } = ORBIT_APPS[app];
            return <button key={app} type="button" onClick={() => onLaunch(app)} className="group flex min-w-0 items-center gap-2.5 rounded-xl border border-border bg-card/80 p-3 text-left outline-none transition-colors hover:border-accent/50 hover:bg-card focus-visible:ring-2 focus-visible:ring-ring">
              <span className={`orbit-icon orbit-icon-${app} grid size-11 shrink-0 place-items-center`}><Icon className="size-5" strokeWidth={1.75} aria-hidden="true" /></span>
              <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">{name}</span>
              {locked(app) ? <Lock className="size-3 shrink-0 text-muted-foreground" aria-label="Needs an account" /> : null}
            </button>;
          })}
        </div>
      </section>}

      {suggested.length ? <section aria-label={team ? "More" : "Suggested"} className="space-y-2">
        <div className="flex items-baseline justify-between gap-3"><h3 className="text-base font-semibold text-foreground">{team ? `More in ${team}` : "Suggested"}</h3>{team ? null : <span className="text-xs text-muted-foreground">Apps to try</span>}</div>
        <ul className="space-y-0.5">
          {suggested.map((app) => {
            const { name, note, icon: Icon } = ORBIT_APPS[app];
            return <li key={app}>
              <button type="button" data-app={app} onClick={() => onLaunch(app)} className="flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring">
                <span className="grid size-9 shrink-0 place-items-center rounded-full border border-border bg-card text-muted-foreground"><Icon className="size-4" strokeWidth={1.75} aria-hidden="true" /></span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm text-foreground">{name}</span>
                  <span className="block truncate text-xs text-muted-foreground">{note}</span>
                </span>
                {locked(app) ? <Lock className="size-3.5 shrink-0 text-muted-foreground" aria-label="Needs an account" /> : null}
              </button>
            </li>;
          })}
        </ul>
      </section> : null}
      {team ? <p className="text-center text-xs leading-5 text-muted-foreground">Everyone in {team} shares these. Your own apps are in Personal.</p> : null}

      {onShowAll ? <div className="flex justify-center">
        <Button type="button" variant="ghost" size="sm" onClick={onShowAll} className="gap-1.5 text-muted-foreground"><Orbit className="size-4" aria-hidden="true" />All apps</Button>
      </div> : null}
    </>}
  </div>;
}

/**
 * Orbit's start screen, like a Mac: a Dock of the apps the person keeps, every other app one tile away in All apps,
 * grouped, and search on one key. Nothing is folded away and nothing is a wall of icons.
 */
export function OrbitHome({ guest, unseen, tabs, onLaunch, onText, onClose, onCloseAll, bar, team, apps }: HomeProps) {
  // Opened from the phone's Apps button: start on All apps, and only this once.
  const [view, setView] = useState<"dock" | "all">(() => (!team && usePanelStore.getState().startAll ? "all" : "dock"));
  useEffect(() => { if (!team && usePanelStore.getState().startAll) usePanelStore.setState({ startAll: false }); }, [team]);
  const [editing, setEditing] = useState(false);
  const [searching, setSearching] = useState(false);
  // A long press on a phone starts editing the Dock, as on an iPhone home screen; the tap that ends it opens nothing.
  // A finger that moves is scrolling, not pressing: moving 10px or any scroll lets go of the press.
  const press = useRef<{ timer: number; fired: boolean; x: number; y: number; stop: () => void } | null>(null);
  const endPress = () => {
    const held = press.current;
    if (!held) return;
    window.clearTimeout(held.timer);
    held.stop();
    if (!held.fired) press.current = null;
  };
  const startPress = (event: ReactPointerEvent) => {
    if (event.pointerType === "mouse") return;
    endPress();
    const scrolled = () => endPress();
    document.addEventListener("scroll", scrolled, { capture: true, passive: true });
    const held = { fired: false, timer: 0, x: event.clientX, y: event.clientY, stop: () => document.removeEventListener("scroll", scrolled, { capture: true }) };
    held.timer = window.setTimeout(() => { held.fired = true; held.stop(); setEditing(true); navigator.vibrate?.(10); }, 450);
    press.current = held;
  };
  const movePress = (event: ReactPointerEvent) => {
    const held = press.current;
    if (held && !held.fired && Math.hypot(event.clientX - held.x, event.clientY - held.y) > 10) endPress();
  };
  const pathname = usePathname();
  const prefs = useOrbitPrefs();
  const allTick = usePanelStore((state) => state.allTick);
  const homeTick = usePanelStore((state) => state.homeTick);
  const ticked = useRef(allTick);
  const homed = useRef(homeTick);
  // The Orbit button (and rail home) ask for the All apps grid outright, not the Dock.
  useEffect(() => {
    if (team || ticked.current === allTick) return;
    ticked.current = allTick;
    usePanelStore.setState({ startAll: false });
    setView("all");
  }, [allTick, team]);
  // The rail's Home button always lands on the Dock (For you), even from All apps.
  useEffect(() => {
    if (homed.current === homeTick) return;
    homed.current = homeTick;
    setView("dock");
  }, [homeTick]);
  const root = useRef<HTMLDivElement>(null);
  const named = prefs.names === "shown";
  const pinned = prefs.dock;
  const locked = (app: AppId) => guest && ORBIT_APPS[app].needsAccount;

  const togglePin = (app: AppId) => {
    const next = pinned.includes(app) ? pinned.filter((one) => one !== app) : [...pinned, app].slice(0, DOCK_MAX);
    setOrbitPrefs({ ...prefs, dock: next });
  };

  useEffect(() => {
    const open = (event: KeyboardEvent) => {
      if (event.key !== SEARCH_KEY || event.metaKey || event.ctrlKey || event.altKey || typingSomewhere(event.target)) return;
      // Search-first home has its own field: "/" focuses it there.
      if ((team || prefs.homeLayout === "search") && view === "dock") return;
      if (!root.current?.offsetParent) return;
      event.preventDefault();
      setSearching(true);
    };
    window.addEventListener("keydown", open);
    return () => window.removeEventListener("keydown", open);
  }, [prefs.homeLayout, view, team]);

  const tile = (app: AppId, { pinnable }: { pinnable: boolean }) => {
    const { name, note, icon: Icon } = ORBIT_APPS[app];
    const isLocked = locked(app);
    const fresh = app === "artifacts" && unseen;
    const kept = pinned.includes(app);
    const full = !kept && pinned.length >= DOCK_MAX;
    // A right-click, or a long press on a phone, pins and unpins, as on a Mac.
    const onContextMenu = pinnable ? (event: MouseEvent) => { event.preventDefault(); if (!press.current && !full) togglePin(app); } : undefined;
    return <li key={app} data-app={app} className="group relative flex justify-center">
      <button type="button" title={named ? note : name} onContextMenu={onContextMenu} onPointerDown={startPress} onPointerMove={movePress} onPointerUp={endPress} onPointerLeave={endPress} onPointerCancel={endPress} aria-label={`${name}${isLocked ? ", needs an account" : ""}${fresh ? ", something new" : ""}`} onClick={() => {
        if (press.current?.fired) { press.current = null; return; }
        if (!editing) onLaunch(app);
      }} className={`flex w-20 touch-manipulation flex-col items-center gap-1.5 rounded-xl py-1 outline-none select-none [-webkit-touch-callout:none] focus-visible:ring-2 focus-visible:ring-ring ${editing && pinnable ? "motion-safe:animate-[orbit-wiggle_0.3s_ease-in-out_infinite_alternate]" : ""}`}>
        <span className="relative motion-safe:transition-transform motion-safe:duration-150 motion-safe:group-hover:scale-105 motion-safe:group-active:scale-95">
          <span className={`orbit-icon orbit-icon-${app} grid size-15 place-items-center ${isLocked ? "opacity-50" : ""}`}>
            <Icon className="size-7" strokeWidth={1.75} aria-hidden="true" />
          </span>
          {isLocked ? <span className="absolute -right-1 -bottom-1 grid size-5 place-items-center rounded-full border border-border bg-card text-muted-foreground"><Lock className="size-3" aria-hidden="true" /></span> : null}
          {fresh ? <span className="absolute -top-1 -right-1 size-3 rounded-full border-2 border-background bg-accent" /> : null}
        </span>
        {named ? <span className="max-w-full truncate text-xs text-foreground">{name}</span> : null}
      </button>
      {pinnable ? <button
        type="button"
        disabled={full}
        aria-label={kept ? `Remove ${name} from the Dock` : `Keep ${name} in the Dock`}
        title={full ? `The Dock holds ${DOCK_MAX} apps` : kept ? "Remove from Dock" : "Keep in Dock"}
        onClick={() => togglePin(app)}
        className={`absolute -top-1 right-1 grid size-7 place-items-center sm:size-6 rounded-full border border-border bg-card text-muted-foreground shadow-sm outline-none hover:text-foreground focus-visible:visible focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40 ${editing ? "visible" : "invisible [@media(hover:hover)]:group-hover:visible"}`}
      >
        {kept ? <PinOff className="size-3" aria-hidden="true" /> : <Pin className="size-3" aria-hidden="true" />}
      </button> : null}
    </li>;
  };

  const grid = (apps: AppId[], options: { pinnable: boolean }, extra?: ReactNode) =>
    <ul className={`grid ${GRIDS[prefs.spacing]}`}>{apps.map((app) => tile(app, options))}{extra}</ul>;

  const signIn = APP_IDS.some(locked) ? <p className="text-center text-xs text-muted-foreground">
    <Link href={`/login?next=${encodeURIComponent(pathname)}`} className="inline-block py-2 text-foreground underline underline-offset-2">Sign in</Link> to use the apps with a lock.
  </p> : null;

  // The Dock: what the person keeps, then anything open that is not kept, then the way to every app.
  const dockApps = [...pinned, ...tabs.filter((app) => !pinned.includes(app))];
  const allTile = <li className="flex justify-center">
    <button type="button" onClick={() => setView("all")} className="group flex w-20 flex-col items-center gap-1.5 rounded-xl py-1 outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <span className="grid size-15 place-items-center text-muted-foreground motion-safe:transition-transform motion-safe:duration-150 motion-safe:group-hover:scale-105 group-hover:text-foreground">
        <Orbit className="size-6" strokeWidth={1.75} aria-hidden="true" />
      </span>
      {named ? <span className="max-w-full truncate text-xs text-foreground">All apps</span> : null}
      <span aria-hidden="true" className="size-1" />
    </button>
  </li>;

  const searchFirst = Boolean(team) || prefs.homeLayout === "search";
  const searchButton = bar && (!searchFirst || view === "all") ? createPortal(
    <div className="ml-auto flex items-center">
      <Button type="button" variant="ghost" size="sm" onClick={() => setSearching(true)} aria-label="Search apps" aria-keyshortcuts={SEARCH_KEY} className="gap-2 text-muted-foreground">
        <Search className="size-4" aria-hidden="true" />
        <span className="hidden sm:inline">Search</span>
        <kbd className="hidden rounded border border-border px-1.5 font-mono text-[10px] sm:inline">{SEARCH_KEY}</kbd>
      </Button>
    </div>, bar) : null;

  return <div ref={root} className="relative flex min-h-0 flex-1 flex-col">
    {searchButton}
    <ScrollArea className="flex-1">
      <div className={`mx-auto w-full space-y-6 p-4 pt-6 ${searchFirst && view === "dock" ? "max-w-2xl sm:p-6" : "max-w-md"}`}>
        {/* Wide screens have the open apps, each with its ×, in the tabs or the rail. */}
        {view === "all" || !searchFirst ? <OpenApps tabs={tabs} onLaunch={onLaunch} onClose={onClose} onCloseAll={onCloseAll} className="lg:hidden" /> : null}
        {view === "dock" ? (searchFirst
          ? <SearchHome guest={guest} unseen={unseen} tabs={tabs} onLaunch={onLaunch} onText={onText} onClose={onClose} onCloseAll={onCloseAll} onShowAll={team ? undefined : () => setView("all")} team={team} apps={apps} />
          : <>
          <ForYou guest={guest} unseen={unseen} tabs={tabs} onLaunch={onLaunch} onText={onText} />
          <section aria-label="Dock">
            {grid(dockApps, { pinnable: true }, allTile)}
          </section>
          {editing ? <div className="flex justify-center">
            <Button type="button" variant="secondary" size="sm" onClick={() => setEditing(false)}>Done</Button>
          </div> : <p className="text-center text-xs leading-5 text-muted-foreground">Tara opens apps here when it has something to show you. <span className="[@media(hover:hover)]:hidden">Hold an app to change the Dock.</span></p>}
          {signIn}
        </>) : <>
          <div className="flex items-center gap-2">
            <Button type="button" variant="ghost" size="icon-sm" aria-label="Back to the Dock" onClick={() => { setView("dock"); setEditing(false); }}><ChevronLeft aria-hidden="true" /></Button>
            <h3 className="flex-1 text-sm font-medium">All apps</h3>
            <Button type="button" variant={editing ? "secondary" : "ghost"} size="sm" aria-pressed={editing} onClick={() => setEditing(!editing)}>{editing ? "Done" : "Edit Dock"}</Button>
          </div>
          {APP_GROUPS.map(([group, label]) => {
            const apps = APP_IDS.filter((app) => ORBIT_APPS[app].group === group);
            return apps.length ? <section key={group} aria-label={label} className="space-y-3">
              <h4 className="text-sm font-semibold text-foreground">{label}</h4>
              {grid(apps, { pinnable: true })}
            </section> : null;
          })}
          {signIn}
        </>}
      </div>
    </ScrollArea>
    {searching ? <Spotlight guest={guest} onClose={() => setSearching(false)} onLaunch={(app) => { setSearching(false); onLaunch(app); }} /> : null}
  </div>;
}

/** Search over Orbit, like Spotlight: type, arrow to an app, Enter opens it, Escape goes back. */
function Spotlight({ guest, onClose, onLaunch }: { guest: boolean; onClose: () => void; onLaunch: (app: AppId) => void }) {
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const found = (query.trim() ? searchApps(query) : APP_IDS).slice(0, 8);
  const chosen = Math.min(picked, Math.max(0, found.length - 1));

  useEffect(() => { input.current?.focus(); }, []);

  return <div className="absolute inset-0 z-20 flex justify-center bg-background/70 p-4 pt-10 backdrop-blur-sm" onClick={onClose}>
    <div role="dialog" aria-label="Search apps" className="h-fit w-full max-w-md overflow-hidden rounded-2xl border border-border bg-card shadow-lg" onClick={(event) => event.stopPropagation()} onKeyDown={(event) => {
      if (event.key === "Escape") { event.preventDefault(); onClose(); }
      else if (event.key === "ArrowDown") { event.preventDefault(); setPicked(Math.min(chosen + 1, found.length - 1)); }
      else if (event.key === "ArrowUp") { event.preventDefault(); setPicked(Math.max(chosen - 1, 0)); }
    }}>
      <form role="search" className="relative border-b border-border" onSubmit={(event) => { event.preventDefault(); if (found[chosen]) onLaunch(found[chosen]); }}>
        <Search className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Input ref={input} type="search" aria-label="App name" placeholder="Search apps" autoComplete="off" value={query} onChange={(event) => { setQuery(event.target.value); setPicked(0); }} className="h-12 rounded-none border-0 bg-transparent pl-11 shadow-none focus-visible:ring-0" />
      </form>
      {found.length ? <ul role="listbox" aria-label="Apps" className="max-h-80 overflow-y-auto p-1.5">
        {found.map((app, index) => {
          const { name, note, icon: Icon, needsAccount } = ORBIT_APPS[app];
          return <li key={app} role="option" aria-selected={index === chosen}>
            <button type="button" onMouseEnter={() => setPicked(index)} onClick={() => onLaunch(app)} className={`flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left outline-none ${index === chosen ? "bg-muted" : "bg-transparent"}`}>
              <span className={`orbit-icon orbit-icon-${app} grid size-8 shrink-0 place-items-center`}><Icon className="size-4" strokeWidth={1.75} aria-hidden="true" /></span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm text-foreground">{name}</span>
                <span className="block truncate text-xs text-muted-foreground">{note}</span>
              </span>
              {guest && needsAccount ? <Lock className="size-3.5 shrink-0 text-muted-foreground" aria-label="Needs an account" /> : null}
            </button>
          </li>;
        })}
      </ul> : <p role="status" className="p-6 text-center text-sm text-muted-foreground">No app matches “{query.trim()}”.</p>}
    </div>
  </div>;
}
