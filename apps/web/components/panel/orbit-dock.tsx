"use client";

import { useEffect, useRef, useSyncExternalStore, type KeyboardEvent } from "react";
import { ArrowLeftRight, Ellipsis, House, MessageSquare, MessageSquareOff, MessageSquareText, Orbit, PanelLeftClose, PanelRightClose, Plus, X } from "lucide-react";

import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@tara/ui/ui/dropdown-menu";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { getAppearanceServerSnapshot, getAppearanceSnapshot, subscribeAppearance } from "@/lib/appearance";
import { useOrbitPrefs } from "@/lib/orbit/prefs";
import { stepTo } from "@/lib/roving";
import { ORBIT_APPS, type AppId } from "@/lib/orbit/apps";

type DockProps = {
  /** Whose Orbit this is: the ids of the two panels must differ, as both can be on the page. */
  scope?: string;
  tabs: AppId[];
  active: AppId | null;
  unseen: boolean;
  onLaunch: (app: AppId) => void;
  onHome: () => void;
  onCloseAll: () => void;
};

export type ChatToggle = { hidden: boolean; onToggle: () => void };

function ChatButton({ chat, className, icon }: { chat: ChatToggle; className: string; icon: string }) {
  const label = chat.hidden ? "Show chat" : "Hide chat";
  const Icon = chat.hidden ? MessageSquareOff : MessageSquareText;
  return <button type="button" aria-label={label} title={chat.hidden ? "Show chat" : "Hide chat to focus on this app"} aria-pressed={!chat.hidden} onClick={chat.onToggle} className={`${className} ${chat.hidden ? "text-foreground/75 hover:text-foreground" : "text-foreground"}`}><Icon className={icon} strokeWidth={2} aria-hidden="true" /></button>;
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

/** What is behind the bar shows through a little: the wallpaper, or the look of the whole page. */
const GLASS_BAR = "bg-background/40 backdrop-blur-md";
/** The rail and the tab bar float as a rounded bar only in the Floating layout (Settings, Appearance); in Flat they sit edge to edge. */
function useBarLook(corners: string) {
  const { layout } = useSyncExternalStore(subscribeAppearance, getAppearanceSnapshot, getAppearanceServerSnapshot);
  const radius = { sharp: "0", soft: "0.5rem", round: "1rem", extra: "1.5rem" }[corners] ?? "0.5rem";
  return { floating: layout === "floating", style: { borderRadius: layout === "floating" ? radius : undefined } };
}

/** Wide screens: Orbit's own controls, down its side. All apps, the open apps, then moving and hiding Orbit. */
export function OrbitRail({ tabs, active, unseen, onLaunch, onHome, onCloseAll, side, onClose, onSwap, onHide, chat, expanded = true, onToggle }: RailProps) {
  const toggle = onToggle ?? onHide;
  const prefs = useOrbitPrefs();
  const bar = useBarLook(prefs.corners);
  const size = `${RAIL_BUTTON} size-9`;
  const Hide = side === "right" ? PanelRightClose : PanelLeftClose;
  const quiet = `${size} bg-transparent text-foreground/75 hover:text-foreground`;
  return <nav data-slot="orbit-bar" aria-label="Open apps" style={expanded ? bar.style : undefined} className={`hidden w-12 shrink-0 flex-col items-center gap-1 ${expanded ? GLASS_BAR : "h-full"} py-0 lg:flex ${expanded && bar.floating ? "m-1.5 h-[calc(100%-0.75rem)] w-11 border border-foreground/15" : ""}`}>
    <div className="grid h-12 w-full shrink-0 place-items-center">
      <button type="button" aria-label={expanded ? "Hide apps" : "Show apps"} title={expanded ? "Hide apps" : "Show apps"} aria-expanded={expanded} onClick={toggle} className={`${size} bg-transparent ${expanded ? "text-foreground/75 hover:text-foreground" : "text-foreground"}`}><Orbit className="size-[18px] text-current" strokeWidth={2} aria-hidden="true" /></button>
    </div>
    {chat ? <div className="grid w-full shrink-0 place-items-center"><ChatButton chat={chat} className={`${size} bg-transparent`} icon="size-[18px]" /></div> : null}
    <div className="grid w-full shrink-0 place-items-center">
      <button type="button" aria-label="Apps home" title="Apps home" aria-current={!active ? "page" : undefined} onClick={onHome} className={`${size} bg-transparent ${!active ? "text-foreground" : "text-foreground/75 hover:text-foreground"}`}><House className="size-[18px] text-current" strokeWidth={2} aria-hidden="true" /></button>
    </div>
    <ScrollArea className="w-full flex-1">
      <ul className="flex flex-col items-center gap-1">
        {tabs.map((app) => {
          const { name, icon: Icon } = ORBIT_APPS[app];
          const fresh = app === "artifacts" && unseen;
          const shown = active === app;
          return <li key={app} data-app={app} className="group relative flex w-full justify-center">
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
        <DropdownMenuTrigger render={<button type="button" aria-label="Apps options" title="Apps options" className={quiet} />}>
          <Ellipsis className="size-[18px]" aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent side={side === "right" ? "left" : "right"} align="end">
          <DropdownMenuItem onClick={onSwap}><ArrowLeftRight aria-hidden="true" />{side === "right" ? "Move to the left" : "Move to the right"}</DropdownMenuItem>
          {active ? <DropdownMenuItem onClick={() => onClose(active)}><X aria-hidden="true" />Close {ORBIT_APPS[active].name}</DropdownMenuItem> : null}
          <DropdownMenuItem onClick={toggle}><Hide aria-hidden="true" />{expanded ? "Hide apps" : "Show apps"}</DropdownMenuItem>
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
export function OrbitTabs({ scope = "orbit", tabs, active, unseen, onLaunch, onHome, onClose, onCloseAll, onNewTab, setTopSlot, position, side, onSwap, onHide, chat }: TabsProps) {
  const Hide = side === "right" ? PanelRightClose : PanelLeftClose;
  const prefs = useOrbitPrefs();
  const bar = useBarLook(prefs.corners);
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
  <nav data-slot="orbit-bar" aria-label="Apps" style={bar.style} className={`flex h-10 w-full items-center gap-1 ${GLASS_BAR} px-1.5 ${bar.floating ? "border" : position === "bottom" ? "border-t" : "border-b"} border-foreground/15`}>
    {chat ? <ChatButton chat={chat} className={`${quiet} bg-transparent`} icon="size-4" /> : null}
    <button ref={home} type="button" aria-label="Apps home" title="Apps home" aria-current={!active ? "page" : undefined} onClick={onHome} className={`${quiet} ${!active ? "text-foreground" : ""}`}>
      <House className="size-4" aria-hidden="true" />
    </button>
    <div role={tabs.length ? "tablist" : undefined} aria-label={tabs.length ? "Open apps" : undefined} onKeyDown={onKeys} className="orbit-tabs-list flex min-w-0 flex-1 items-center gap-1 overflow-x-auto overflow-y-hidden">
      {tabs.map((app) => {
        const { name, icon: Icon } = ORBIT_APPS[app];
        const fresh = app === "artifacts" && unseen;
        const shown = active === app;
        return <div key={app} ref={shown ? shownTab : undefined} role="presentation" className={`group flex h-8 [@media(hover:none)]:h-10 max-w-44 shrink-0 items-center gap-1 rounded-lg pr-1 pl-2 text-xs transition-colors ${shown ? "bg-muted text-foreground" : "text-muted-foreground hover:bg-muted/50 hover:text-foreground"}`}>
          <button type="button" data-app={app} role="tab" aria-selected={shown} aria-controls={`${scope}-app-${app}`} aria-keyshortcuts="Delete" tabIndex={shown || (!active && app === tabs[0]) ? 0 : -1} aria-label={fresh ? `${name}, something new` : name} title={name} onClick={() => onLaunch(app)} className="flex h-full min-w-0 items-center gap-1.5 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
            <span className={`orbit-icon orbit-icon-${app} grid size-4 shrink-0 place-items-center transition-opacity ${shown ? "" : "opacity-65 group-hover:opacity-100"}`}><Icon className="size-3.5" strokeWidth={1.75} aria-hidden="true" /></span>
            <span className="orbit-tab-label truncate text-xs">{name}</span>
            {fresh ? <span className="size-2 shrink-0 rounded-full bg-accent" aria-hidden="true" /> : null}
          </button>
          {/* The icon stays 20px; on touch the tab is 40px tall and the hit area is 40px square (the ::before). Never taller than the tab, or the row scrolls up and down.
              For the pointer only, since a tab list may hold nothing but tabs: Delete and the ⋯ menu close a tab too. */}
          <button type="button" aria-hidden="true" tabIndex={-1} title={`Close ${name}`} onClick={() => onClose(app)} className={`relative grid size-5 shrink-0 place-items-center rounded-md text-muted-foreground outline-none before:absolute before:-inset-1.5 before:content-[''] [@media(hover:none)]:before:-inset-2.5 hover:bg-background/70 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring [@media(hover:none)]:visible ${shown ? "visible" : "invisible group-hover:visible group-focus-within:visible"}`}>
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
      <DropdownMenuTrigger render={<button type="button" aria-label="Apps options" title="Apps options" className={quiet} />}>
        <Ellipsis className="size-4" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent side={side === "right" ? "left" : "right"} align="end">
        <DropdownMenuItem onClick={onSwap}><ArrowLeftRight aria-hidden="true" />{side === "right" ? "Move to the left" : "Move to the right"}</DropdownMenuItem>
        {active ? <DropdownMenuItem onClick={() => onClose(active)}><X aria-hidden="true" />Close {ORBIT_APPS[active].name}</DropdownMenuItem> : null}
        <DropdownMenuItem onClick={onHide}><Hide aria-hidden="true" />Hide apps</DropdownMenuItem>
        {tabs.length ? <>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={onCloseAll}><X aria-hidden="true" />Close all apps</DropdownMenuItem>
        </> : null}
      </DropdownMenuContent>
    </DropdownMenu>
  </nav>
  </div>;
}

type PhoneBarProps = Pick<DockProps, "tabs" | "active" | "unseen" | "onLaunch"> & { onHome: () => void; onChat: () => void };

/**
 * Small screens: always at the bottom of the panel, with words. Back to the chat, every app, then the open apps to
 * switch between. It steps aside for the on-screen keyboard.
 */
export function PhoneBar({ tabs, active, unseen, onLaunch, onHome, onChat }: PhoneBarProps) {
  const shownApp = useRef<HTMLButtonElement>(null);
  useEffect(() => { shownApp.current?.scrollIntoView({ block: "nearest", inline: "nearest" }); }, [active, tabs.length]);
  const item = (shown: boolean) => `relative flex h-12 min-w-16 max-w-24 shrink-0 flex-col items-center justify-center gap-0.5 rounded-xl px-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset motion-safe:transition-transform motion-safe:active:scale-95 ${shown ? "bg-muted font-medium text-foreground" : "text-muted-foreground"}`;
  return <nav aria-label="Switch app" className="flex shrink-0 items-center gap-1 border-t border-border bg-background px-2 py-1 lg:hidden [@media(max-height:480px)_and_(max-width:639px)]:hidden">
    <button type="button" onClick={onChat} className={item(false)}><MessageSquare className="size-5" aria-hidden="true" />Chat</button>
    <button type="button" aria-current={active ? undefined : "page"} onClick={onHome} className={item(!active)}><House className="size-5" aria-hidden="true" />Home</button>
    {tabs.length ? <>
      <span aria-hidden="true" className="h-8 w-px shrink-0 bg-border" />
      <ScrollArea orientation="horizontal" className="min-w-0 flex-1">
        <div className="flex gap-1">
          {tabs.map((app) => {
            const { name, icon: Icon } = ORBIT_APPS[app];
            const fresh = app === "artifacts" && unseen;
            return <button key={app} ref={active === app ? shownApp : undefined} type="button" data-app={app} aria-current={active === app ? "page" : undefined} aria-label={fresh ? `${name}, something new` : name} onClick={() => onLaunch(app)} className={item(active === app)}>
              <Icon className="size-5" aria-hidden="true" />
              <span className="max-w-full truncate">{name}</span>
              {fresh ? <span className="absolute top-1 right-3 size-2 rounded-full bg-accent" aria-hidden="true" /> : null}
            </button>;
          })}
        </div>
      </ScrollArea>
    </> : null}
  </nav>;
}
