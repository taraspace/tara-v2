"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { ArrowLeftRight, ChevronDown, Ellipsis, House, MessageSquare, Orbit, PanelLeftClose, PanelRightClose, Plus, X } from "lucide-react";

import { Button } from "@tara/ui/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@tara/ui/ui/dropdown-menu";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { useOrbitPrefs } from "@/lib/orbit/prefs";
import { stepTo } from "@/lib/roving";
import { ORBIT_APPS, type AppId } from "@/lib/orbit/apps";

type DockProps = {
  tabs: AppId[];
  active: AppId | null;
  unseen: boolean;
  onLaunch: (app: AppId) => void;
  onHome: () => void;
  onCloseAll: () => void;
};

/** More than this many open apps gets a close-all button. */
const MANY = 5;

const ITEM = "group relative flex w-16 shrink-0 lg:w-12 flex-col items-center gap-0.5 py-1 rounded-lg text-[length:var(--orbit-label)] leading-tight outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset";

/** Home and the open apps, as named icons. The one being shown is filled in. */
function DockItems({ tabs, active, unseen, onLaunch, onHome, onCloseAll }: DockProps) {
  const tone = (shown: boolean) => shown ? "bg-muted font-medium text-foreground" : "bg-transparent text-muted-foreground hover:bg-muted/60 hover:text-foreground";
  return <>
    <button type="button" aria-current={active ? undefined : "page"} onClick={onHome} className={`${ITEM} ${tone(!active)}`}>
      <span className="grid size-8 place-items-center text-foreground motion-safe:transition-transform motion-safe:group-active:scale-90"><Orbit className="size-4" aria-hidden="true" /></span>
      All apps
    </button>
    {tabs.map((app) => {
      const { name, icon: Icon } = ORBIT_APPS[app];
      const fresh = app === "artifacts" && unseen;
      return <button key={app} type="button" aria-label={fresh ? `${name}, something new` : name} aria-current={active === app ? "page" : undefined} onClick={() => onLaunch(app)} className={`${ITEM} ${tone(active === app)}`}>
        <span className={`orbit-icon orbit-icon-${app} grid size-8 place-items-center motion-safe:transition-transform motion-safe:group-active:scale-95`}><Icon className="size-4" strokeWidth={1.75} aria-hidden="true" /></span>
        <span className="max-w-full truncate max-lg:text-xs max-lg:font-medium">{name}</span>
        {fresh ? <span className="absolute top-0 right-1 size-2.5 rounded-full border-2 border-card bg-accent" /> : null}
      </button>;
    })}
    {tabs.length > MANY ? <button type="button" aria-label="Close all open apps" title="Close all" onClick={onCloseAll} className={`${ITEM} text-muted-foreground hover:bg-muted/60 hover:text-foreground`}>
      <span className="grid size-8 place-items-center rounded-[27%] border border-border bg-background"><X className="size-4" aria-hidden="true" /></span>
      Close all
    </button> : null}
  </>;
}

export type ChatToggle = { hidden: boolean; onToggle: () => void };

function ChatButton({ chat, className, icon }: { chat: ChatToggle; className: string; icon: string }) {
  const label = chat.hidden ? "Show chat" : "Hide chat";
  return <button type="button" aria-label={label} title={chat.hidden ? "Show chat" : "Hide chat to focus on this app"} aria-pressed={!chat.hidden} onClick={chat.onToggle} className={`${className} ${chat.hidden ? "text-foreground/75 hover:text-foreground" : "text-foreground"}`}><MessageSquare className={icon} strokeWidth={2} aria-hidden="true" /></button>;
}

type RailProps = DockProps & {
  side: "left" | "right";
  onClose: (app: AppId) => void;
  onSwap: () => void;
  onHide: () => void;
  /** Hides or shows the chat beside Orbit (wide screens, only while Orbit is open). */
  chat?: ChatToggle;
  /** False while Orbit is closed: the rail stays, and its planet reopens Orbit. */
  expanded?: boolean;
  onToggle?: () => void;
};

const RAIL_BUTTON = "grid place-items-center rounded-lg outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset";

/** Wide screens: Orbit's own controls, down its side. All apps, the open apps, then moving and hiding Orbit. */
/** The rail and the tab bar follow the corner setting: with any rounding they float as a rounded bar. */
function barLook(corners: string, glass: boolean) {
  const radius = { sharp: "0", soft: "0.5rem", round: "1rem", extra: "1.5rem" }[corners] ?? "0.5rem";
  return { floating: corners !== "sharp", glass, style: { borderRadius: radius } };
}

export function OrbitRail({ tabs, active, unseen, onLaunch, onHome, onCloseAll, side, onClose, onSwap, onHide, chat, expanded = true, onToggle }: RailProps) {
  const toggle = onToggle ?? onHide;
  const prefs = useOrbitPrefs();
  const bar = barLook(prefs.corners, !active && prefs.wallpaper !== "none");
  const size = `${RAIL_BUTTON} size-9`;
  const Hide = side === "right" ? PanelRightClose : PanelLeftClose;
  const quiet = `${size} bg-transparent text-foreground/75 hover:text-foreground`;
  return <nav data-slot="orbit-bar" aria-label="Open apps" style={bar.style} className={`hidden w-12 shrink-0 flex-col items-center gap-1 ${bar.glass ? "bg-background/40 backdrop-blur-md" : "bg-background"} py-0 lg:flex ${bar.floating ? "m-1.5 h-[calc(100%-0.75rem)] w-11 border border-foreground/15" : ""}`}>
    <div className="grid h-12 w-full shrink-0 place-items-center">
      <button type="button" aria-label={expanded ? "Hide Orbit" : "Open Orbit"} title={expanded ? "Hide Orbit" : "Open Orbit"} aria-expanded={expanded} onClick={toggle} className={`${size} bg-transparent ${expanded ? "text-foreground/75 hover:text-foreground" : "text-foreground"}`}><Orbit className="size-[18px] text-current" strokeWidth={2} aria-hidden="true" /></button>
    </div>
    {chat ? <div className="grid w-full shrink-0 place-items-center"><ChatButton chat={chat} className={`${size} bg-transparent`} icon="size-[18px]" /></div> : null}
    <div className="grid w-full shrink-0 place-items-center">
      <button type="button" aria-label="Orbit home" title="Orbit home" aria-current={!active ? "page" : undefined} onClick={onHome} className={`${size} bg-transparent ${!active ? "text-foreground" : "text-foreground/75 hover:text-foreground"}`}><House className="size-[18px] text-current" strokeWidth={2} aria-hidden="true" /></button>
    </div>
    <ScrollArea className="w-full flex-1">
      <ul className="flex flex-col items-center gap-1">
        {tabs.map((app) => {
          const { name, icon: Icon } = ORBIT_APPS[app];
          const fresh = app === "artifacts" && unseen;
          const shown = active === app;
          return <li key={app} className="group relative flex w-full justify-center">
            <button type="button" aria-label={fresh ? `${name}, something new` : name} title={name} aria-current={shown ? "page" : undefined} onClick={() => onLaunch(app)} className={`${size} bg-transparent ${shown ? "text-foreground" : "text-foreground/75 hover:text-foreground"}`}>
              <span className="grid size-9 place-items-center text-current"><Icon className="size-[18px]" strokeWidth={2} aria-hidden="true" /></span>
            </button>
            {fresh ? <span className="pointer-events-none absolute bottom-0 right-2 size-2.5 rounded-full border-2 border-background bg-accent" /> : null}
            {/* On touch there is no hover, and a 16px target is too small to hit beside an app's icon: closing moves to the ⋯ menu (Close, for the app shown). */}
            <button type="button" aria-label={`Close ${name}`} title={`Close ${name}`} onClick={() => onClose(app)} className="invisible absolute top-0 right-0.5 grid size-4 place-items-center rounded-full border border-border bg-background text-foreground outline-none group-focus-within:visible group-hover:visible focus-visible:ring-2 focus-visible:ring-ring [@media(hover:none)]:hidden"><X className="size-2.5" aria-hidden="true" /></button>
          </li>;
        })}
      </ul>
    </ScrollArea>
    {/* Moving, hiding and closing are used rarely, so they wait behind one quiet button. */}
    <div className="flex shrink-0 flex-col items-center">
      <DropdownMenu>
        <DropdownMenuTrigger render={<button type="button" aria-label="Orbit options" title="Orbit options" className={quiet} />}>
          <Ellipsis className="size-[18px]" aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent side={side === "right" ? "left" : "right"} align="end">
          <DropdownMenuItem onClick={onSwap}><ArrowLeftRight aria-hidden="true" />{side === "right" ? "Move to the left" : "Move to the right"}</DropdownMenuItem>
          {active ? <DropdownMenuItem onClick={() => onClose(active)}><X aria-hidden="true" />Close {ORBIT_APPS[active].name}</DropdownMenuItem> : null}
          <DropdownMenuItem onClick={toggle}><Hide aria-hidden="true" />{expanded ? "Hide Orbit" : "Open Orbit"}</DropdownMenuItem>
          {tabs.length ? <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={onCloseAll}><X aria-hidden="true" />Close all apps</DropdownMenuItem>
          </> : null}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  </nav>;
}

type TabsProps = DockProps & {
  side: "left" | "right";
  onClose: (app: AppId) => void;
  onSwap: () => void;
  onHide: () => void;
  chat?: ChatToggle;
  /** A new tab: the home screen (search first when that layout is chosen). */
  onNewTab: () => void;
  /** Where an app at its root puts its own menu when its header row is hidden in tabs layout. */
  setTopSlot: (slot: HTMLDivElement | null) => void;
  /** Across the top or along the bottom of Orbit. */
  position: "top" | "bottom";
};

/** Wide screens, tabs layout: Orbit home, the open apps as horizontal tabs, adding another, and the options. */
export function OrbitTabs({ tabs, active, unseen, onLaunch, onHome, onClose, onCloseAll, onNewTab, setTopSlot, position, side, onSwap, onHide, chat }: TabsProps) {
  const Hide = side === "right" ? PanelRightClose : PanelLeftClose;
  const prefs = useOrbitPrefs();
  const bar = barLook(prefs.corners, !active && prefs.wallpaper !== "none");
  const quiet = "grid size-8 shrink-0 place-items-center rounded-lg bg-transparent text-foreground/75 outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset";
  const shownTab = useRef<HTMLDivElement>(null);
  useEffect(() => { shownTab.current?.scrollIntoView({ block: "nearest", inline: "nearest" }); }, [active, tabs.length]);
  const home = useRef<HTMLButtonElement>(null);
  // Tab stops at one tab; the arrows show the next one, and Delete closes the one the keyboard is on.
  const onKeys = (event: KeyboardEvent<HTMLElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const all = [...event.currentTarget.querySelectorAll<HTMLElement>("[role=tab]")];
    const at = all.indexOf(event.target as HTMLElement);
    if (at < 0) return;
    if (event.key === "Delete") {
      event.preventDefault();
      // The panel shows the last tab when the shown one closes, so the keyboard goes there too.
      const left = tabs.filter((app) => app !== tabs[at]);
      const next = active === tabs[at] ? left.at(-1) : left[Math.min(at, left.length - 1)];
      (next ? all[tabs.indexOf(next)] : home.current)?.focus();
      onClose(tabs[at]);
      return;
    }
    const next = stepTo(event.key, at, all.length, "horizontal");
    if (next === null) return;
    event.preventDefault();
    all[next].focus();
    onLaunch(tabs[next]);
  };
  return <div className={`@container hidden shrink-0 lg:block ${bar.floating ? "m-1.5" : ""}`}>
  <nav data-slot="orbit-bar" aria-label="Orbit tabs" style={bar.style} className={`flex h-10 w-full items-center gap-1 ${bar.glass ? "bg-background/40 backdrop-blur-md" : "bg-background"} px-1.5 ${bar.floating ? "border" : position === "bottom" ? "border-t" : "border-b"} border-foreground/15`}>
    {chat ? <ChatButton chat={chat} className={`${quiet} bg-transparent`} icon="size-4" /> : null}
    <button ref={home} type="button" aria-label="Orbit home" title="Orbit home" aria-current={!active ? "page" : undefined} onClick={onHome} className={`${quiet} ${!active ? "text-foreground" : ""}`}>
      <House className="size-4" aria-hidden="true" />
    </button>
    <div role={tabs.length ? "tablist" : undefined} aria-label={tabs.length ? "Open apps" : undefined} onKeyDown={onKeys} className="orbit-tabs-list flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
      {tabs.map((app) => {
        const { name, icon: Icon } = ORBIT_APPS[app];
        const fresh = app === "artifacts" && unseen;
        const shown = active === app;
        return <div key={app} ref={shown ? shownTab : undefined} role="presentation" className={`group flex h-8 [@media(hover:none)]:h-10 max-w-44 shrink-0 items-center gap-1 rounded-lg pr-1 pl-2 text-xs transition-colors ${shown ? "bg-muted text-foreground" : "text-muted-foreground hover:bg-muted/50 hover:text-foreground"}`}>
          <button type="button" role="tab" aria-selected={shown} aria-controls={`orbit-app-${app}`} aria-keyshortcuts="Delete" tabIndex={shown || (!active && app === tabs[0]) ? 0 : -1} aria-label={fresh ? `${name}, something new` : name} title={name} onClick={() => onLaunch(app)} className="flex h-full min-w-0 items-center gap-1.5 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
            <span className={`orbit-icon orbit-icon-${app} grid size-4 shrink-0 place-items-center transition-opacity ${shown ? "" : "opacity-65 group-hover:opacity-100"}`}><Icon className="size-3.5" strokeWidth={1.75} aria-hidden="true" /></span>
            <span className="orbit-tab-label truncate text-xs">{name}</span>
            {fresh ? <span className="size-2 shrink-0 rounded-full bg-accent" aria-hidden="true" /> : null}
          </button>
          {/* The icon stays 20px; on touch the tab is 40px tall and the hit area is 40px square (the ::before).
              For the pointer only, since a tab list may hold nothing but tabs: Delete and the ⋯ menu close a tab too. */}
          <button type="button" aria-hidden="true" tabIndex={-1} title={`Close ${name}`} onClick={() => onClose(app)} className={`relative grid size-5 shrink-0 place-items-center rounded-md text-muted-foreground outline-none before:absolute before:-inset-2.5 before:content-[''] hover:bg-background/70 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring [@media(hover:none)]:visible ${shown ? "visible" : "invisible group-hover:visible group-focus-within:visible"}`}>
            <X className="size-3" aria-hidden="true" />
          </button>
        </div>;
      })}
    </div>
    <button type="button" aria-label="New tab" title="New tab" onClick={onNewTab} className={quiet}>
      <Plus className="size-4" aria-hidden="true" />
    </button>
    <div ref={setTopSlot} className="flex shrink-0 items-center gap-1" />
    <DropdownMenu>
      <DropdownMenuTrigger render={<button type="button" aria-label="Orbit options" title="Orbit options" className={quiet} />}>
        <Ellipsis className="size-4" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent side={side === "right" ? "left" : "right"} align="end">
        <DropdownMenuItem onClick={onSwap}><ArrowLeftRight aria-hidden="true" />{side === "right" ? "Move to the left" : "Move to the right"}</DropdownMenuItem>
        {active ? <DropdownMenuItem onClick={() => onClose(active)}><X aria-hidden="true" />Close {ORBIT_APPS[active].name}</DropdownMenuItem> : null}
        <DropdownMenuItem onClick={onHide}><Hide aria-hidden="true" />Hide Orbit</DropdownMenuItem>
        {tabs.length ? <>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={onCloseAll}><X aria-hidden="true" />Close all apps</DropdownMenuItem>
        </> : null}
      </DropdownMenuContent>
    </DropdownMenu>
  </nav>
  </div>;
}

/** Small screens: the top bar shows the app's icon and name, and tapping it opens the switcher. */
export function OrbitSwitcher({ onLaunch, onHome, ...props }: DockProps) {
  const [open, setOpen] = useState(false);
  const app = props.active ? ORBIT_APPS[props.active] : null;

  return <div className="flex min-w-0 lg:hidden" onKeyDown={(event) => { if (event.key === "Escape") setOpen(false); }}>
    <Button type="button" variant="ghost" size="sm" className="relative h-8 w-6 min-w-0 px-0 motion-safe:transition-transform motion-safe:active:scale-95" aria-expanded={open} aria-label={`Switch app, now ${app?.name ?? "Orbit"}${props.unseen ? ", something new" : ""}`} title="Switch app" onClick={() => setOpen(!open)}>
      <ChevronDown className={`block size-3.5 shrink-0 motion-safe:transition-transform ${open ? "rotate-180" : ""}`} aria-hidden="true" />
      {props.unseen ? <span className="absolute top-0 right-0 size-2 rounded-full border-2 border-background bg-accent" /> : null}
    </Button>
    {open ? <>
      <div className="fixed inset-0 z-20" aria-hidden="true" onClick={() => setOpen(false)} />
      <nav aria-label="Open apps" className="absolute inset-x-0 top-full z-30 flex flex-wrap items-start gap-2 border-b border-border bg-card p-3 shadow-lg">
        <DockItems {...props} onLaunch={(next) => { setOpen(false); onLaunch(next); }} onHome={() => { setOpen(false); onHome(); }} />
      </nav>
    </> : null}
  </div>;
}
