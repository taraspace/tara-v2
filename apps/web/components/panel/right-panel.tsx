"use client";

import { useCallback, useEffect, useMemo, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { ChevronsDown, X, XCircle } from "lucide-react";
import { create } from "zustand";

import { confirmAction } from "@/components/confirm-host";
import { hasUnsaved } from "@/lib/use-unsaved-warning";
import { MoreMenu, OrbitMenu, type AppAction } from "@/components/panel/app-bar";

import { FULL } from "@/components/panel/add-pictures";
import { useEditorStore } from "@/stores/editor-store";
import { OrbitRail, OrbitTabs, PhoneBar } from "@/components/panel/orbit-dock";
import { OrbitAppView, preloadApp, TeamAppView } from "@/components/panel/orbit-app-view";
import { OrbitHome } from "@/components/panel/orbit-home";
import { CreditLine } from "@/components/panel/photo-credit";
import { ORBIT_APPS, TEAM_APPS, type AppId } from "@/lib/orbit/apps";
import { stopLinux } from "@/lib/orbit/linux";
import { swipeDown } from "@/lib/orbit/swipe-down";
import { useOrbitPrefs, VEILS } from "@/lib/orbit/prefs";
import type { Picture } from "@/lib/pictures";
import { isWide, usePanelStore } from "@/stores/panel-store";
import { useTeamStore } from "@/stores/team-store";
import { useWorkspaceStore } from "@/stores/workspace-store";

type Layout = { width: number; side: "left" | "right" };

const LAYOUT_KEY = "tara:v2:panel-layout";
const MIN = 25;
const MAX = 75;
const NORMAL = 38;

/** To a tenth of a percent, about a pixel, so the edge stays under the pointer. */
const clampWidth = (percent: number) => Math.min(MAX, Math.max(MIN, Math.round(percent * 10) / 10));

function savedLayout(): Layout {
  try {
    const saved = JSON.parse(localStorage.getItem(LAYOUT_KEY) ?? "null") as Partial<Layout> | null;
    return { width: clampWidth(saved?.width ?? NORMAL), side: saved?.side === "left" ? "left" : "right" };
  } catch {
    return { width: NORMAL, side: "right" };
  }
}

/** One for Personal's Orbit and a team's, so moving or stretching one does the same to the other. */
const useLayout = create<Layout>(savedLayout);

/**
 * Orbit, the panel beside the chat: apps with a rail, and what they make goes into the message.
 * `team`: Orbit of the team the person is in. The same shell, holding only that team's apps (`TEAM_APPS`).
 */
export function RightPanel({ onText, focus = false, onFocus, team = false }: { team?: boolean; onText: (text: string) => void; focus?: boolean; onFocus?: (focus: boolean) => void }) {
  const ownTabs = usePanelStore((state) => state.tabs);
  const teamTabs = useTeamStore((state) => state.tabs);
  const tabs = team ? teamTabs : ownTabs;
  const teamName = useTeamStore((state) => (team ? state.place?.name : undefined));
  const editing = useEditorStore((state) => (state.active ? state.names[state.active] : undefined));
  // The Editor is called after the project being edited.
  const label = (app: AppId) => (app === "editor" && editing ? editing : ORBIT_APPS[app].name);
  const ownActive = usePanelStore((state) => state.active);
  const teamActive = useTeamStore((state) => state.active);
  const active = team ? teamActive : ownActive;
  const ownLaunch = usePanelStore((state) => state.launch);
  const teamLaunch = useTeamStore((state) => state.launch);
  const launch = team ? teamLaunch : ownLaunch;
  const ownHome = usePanelStore((state) => state.home);
  const teamHome = useTeamStore((state) => state.home);
  const goHome = usePanelStore((state) => state.goHome);
  const toHome = () => {
    if (team) return teamHome();
    ownHome();
    goHome();
  };
  const ownCloseTab = usePanelStore((state) => state.closeTab);
  const teamCloseTab = useTeamStore((state) => state.closeTab);
  const closeTab = team ? teamCloseTab : ownCloseTab;
  const ownCloseAll = usePanelStore((state) => state.closeAll);
  const teamCloseAll = useTeamStore((state) => state.closeAll);
  const closeAll = team ? teamCloseAll : ownCloseAll;
  const setOpen = usePanelStore((state) => state.setOpen);
  const panelOpen = usePanelStore((state) => state.open);
  const unseen = usePanelStore((state) => state.unseen) && !team;
  const guest = useWorkspaceStore((state) => state.viewer.status === "guest");
  const layout = useLayout();
  const setLayoutState = useLayout.setState;
  const prefs = useOrbitPrefs();
  const [dragging, setDragging] = useState(false);
  // Where the shown app draws its main buttons and menu.
  const [bar, setBar] = useState<HTMLDivElement | null>(null);
  /** Closing an app forgets what is in it, so unsaved work is asked about first, however it is closed. */
  const mayClose = async (apps: readonly AppId[]) => {
    // What is being written in a team is kept in its store, open or not.
    if (team) return true;
    const losing = apps.filter(hasUnsaved);
    return !losing.length || confirmAction({
      title: losing.length === 1 ? `Close ${label(losing[0]!)}?` : "Close these apps?",
      description: `What you have not saved in ${losing.map(label).join(" and ")} will be lost.`,
      confirm: "Close",
      destructive: true,
    });
  };
  const close = async (app: AppId) => {
    if (!await mayClose([app])) return;
    if (app === "linux") stopLinux();
    closeTab(app);
  };
  const closeEvery = async () => {
    if (!await mayClose(tabs)) return;
    if (tabs.includes("linux")) stopLinux();
    closeAll();
  };
  // How many AppBars are drawn in the header now: with none, Orbit draws its own ⋯ for its actions.
  const [claims, setClaims] = useState(0);
  // How many of them have something for the wide-screen header (tabs layout hides a root app's empty bar).
  const [desktopClaims, setDesktopClaims] = useState(0);
  // In tabs layout a root app whose header row is hidden puts its own menu here, in the top bar.
  const [topSlot, setTopSlot] = useState<HTMLDivElement | null>(null);
  const claim = useCallback((desktop = true) => {
    setClaims((count) => count + 1);
    if (desktop) setDesktopClaims((count) => count + 1);
    return () => {
      setClaims((count) => count - 1);
      if (desktop) setDesktopClaims((count) => count - 1);
    };
  }, []);
  const items = useMemo<AppAction[]>(() => [
    ...(active ? [{ label: `Close ${ORBIT_APPS[active].name}`, icon: X, onSelect: () => close(active) }] : []),
    ...(tabs.length > 1 || (tabs.length && !active) ? [{ label: "Close all apps", icon: XCircle, onSelect: closeEvery }] : []),
    { label: "Hide apps", icon: ChevronsDown, onSelect: () => setOpen(false, false) },
  // close and closeEvery only read the stores' functions.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [active, tabs, setOpen]);
  const orbitMenu = useMemo(
    () => ({ items, claim, tabs: prefs.railLayout === "tabs", appName: active ? label(active) : null, topSlot }),
    [items, claim, prefs.railLayout, active, topSlot],
  );
  // The apps a person is likely to open are fetched while they look at the list, and any other as the finger goes down.
  const likely = active || team ? "" : [...prefs.dock, ...tabs].join();
  useEffect(() => {
    if (!panelOpen || !likely || (navigator as { connection?: { saveData?: boolean } }).connection?.saveData) return;
    const timer = setTimeout(() => (likely.split(",") as AppId[]).forEach(preloadApp), 400);
    return () => clearTimeout(timer);
  }, [panelOpen, likely]);
  const preloadPressed = (event: ReactPointerEvent) => {
    const app = (event.target as Element).closest<HTMLElement>("[data-app]")?.dataset.app;
    if (app && !team) preloadApp(app as AppId);
  };
  const dock = { scope: team ? "team" : "orbit", tabs, active, unseen, onLaunch: launch, onHome: toHome, onCloseAll: closeEvery };
  const chatToggle = onFocus ? { hidden: focus, onToggle: () => onFocus(!focus) } : undefined;

  const setLayout = (next: Layout) => {
    setLayoutState(next);
    try { localStorage.setItem(LAYOUT_KEY, JSON.stringify(next)); } catch { /* private mode: keep it for this visit */ }
  };

  // Dragging the edge stretches the panel; the width follows the pointer across the whole chat area. Until it is let go
  // only the style changes: drawing the panel and its open apps again at every step made the edge lag behind.
  const startDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    // The chat and Orbit together (the panel's own parent has no box of its own).
    const area = event.currentTarget.closest('[data-slot="chat-frame"]')?.getBoundingClientRect();
    const panel = event.currentTarget.parentElement;
    if (!area || !panel || event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(true);
    const side = layout.side;
    let width = layout.width;
    const move = (e: globalThis.PointerEvent) => {
      const px = side === "right" ? area.right - e.clientX : e.clientX - area.left;
      width = clampWidth((px / area.width) * 100);
      panel.style.setProperty("--panel-w", `${width}%`);
    };
    const end = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      setDragging(false);
      setLayout({ width, side });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  };
  const nudge = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const grow = layout.side === "right" ? "ArrowLeft" : "ArrowRight";
    const shrink = layout.side === "right" ? "ArrowRight" : "ArrowLeft";
    if (event.key !== grow && event.key !== shrink) return;
    event.preventDefault();
    setLayout({ ...layout, width: clampWidth(layout.width + (event.key === grow ? 4 : -4)) });
  };

  /** On a small screen the panel covers the chat, so it steps aside to show what was added. */
  const show = useCallback(() => {
    if (!isWide()) setOpen(false, false);
  }, [setOpen]);
  // Both stay the same function, so an open app is not drawn again each time the panel is (dragging its edge).
  const sayAndShow = useCallback((text: string) => {
    onText(text);
    show();
  }, [onText, show]);
  const add = useCallback((picture: Picture) => {
    const { keep, attach } = usePanelStore.getState();
    keep(picture);
    if (!attach(picture)) return FULL;
    show();
    return null;
  }, [show]);

  /** Small screens: the sheet is pulled down with a finger; tapping its handle shuts it too. */
  const [sheet, setSheet] = useState<HTMLElement | null>(null);
  useEffect(() => (sheet ? swipeDown(sheet, () => setOpen(false, false)) : undefined), [sheet, setOpen]);

  // Closed: only the rail stays, on the side it belongs to. Its planet is the same button that opened Orbit.
  if (!panelOpen) {
    const openPanel = () => setOpen(true, true);
    return <aside aria-label="Orbit rail" data-orbit-icons={prefs.icons} data-orbit-shape={prefs.shape} data-orbit-corners={prefs.corners} data-orbit-glass={prefs.glass} data-orbit-wallpaper={prefs.wallpaper} data-orbit-icon-size={prefs.iconSize} data-orbit-text={prefs.textSize} data-orbit-accent={team ? undefined : prefs.accent} className={`hidden w-12 shrink-0 self-stretch bg-background lg:block ${layout.side === "left" ? "order-first border-r border-foreground/15" : "border-l border-foreground/15"}`}>
      <OrbitRail
        tabs={tabs}
        active={active}
        unseen={unseen}
        onLaunch={(app) => { launch(app); openPanel(); }}
        onHome={() => { toHome(); openPanel(); }}
        onCloseAll={closeEvery}
        side={layout.side}
        onClose={close}
        onSwap={() => setLayout({ ...layout, side: layout.side === "right" ? "left" : "right" })}
        onHide={openPanel}
        expanded={false}
        onToggle={openPanel}
      />
    </aside>;
  }

  return <OrbitMenu.Provider value={orbitMenu}>
  <div className="fixed inset-0 z-40 bg-black/40 lg:hidden" aria-hidden="true" onClick={() => setOpen(false, false)} />
  <aside ref={setSheet} aria-label="Orbit" onPointerDownCapture={preloadPressed} data-orbit-icons={prefs.icons} data-orbit-shape={prefs.shape} data-orbit-corners={prefs.corners} data-orbit-glass={prefs.glass} data-orbit-wallpaper={prefs.wallpaper} data-orbit-icon-size={prefs.iconSize} data-orbit-text={prefs.textSize} data-orbit-accent={team ? undefined : prefs.accent} style={{ "--panel-w": `${layout.width}%` } as CSSProperties} className={`isolate fixed inset-x-0 bottom-0 z-50 flex min-h-0 w-full flex-col overflow-hidden bg-background pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] shadow-lg lg:relative lg:inset-auto lg:z-auto lg:h-auto ${focus ? "lg:w-full lg:flex-1" : "lg:w-[var(--panel-w)] lg:max-w-[calc(100%-22.5rem)] lg:shrink-0"} lg:rounded-none lg:border-t-0 lg:p-0 lg:shadow-none ${active ? "h-dvh pt-[env(safe-area-inset-top)]" : "h-[calc(100dvh-env(safe-area-inset-top)-0.75rem)] rounded-t-3xl border-t border-border"} ${layout.side === "left" ? "lg:order-first lg:border-r lg:border-foreground/15" : "lg:border-l lg:border-foreground/15"}`}>
    <h2 className="sr-only">{active ? label(active) : teamName ?? "Apps"}</h2>
    <button type="button" data-sheet-grip aria-label="Close apps" onClick={() => setOpen(false, false)} className="flex h-5 shrink-0 touch-none items-center justify-center outline-none focus-visible:bg-muted lg:hidden"><span className="h-1 w-10 rounded-full bg-muted-foreground/40" /></button>
    {/* The wallpaper sits behind the whole panel, so the rail and tab bar can be see-through over it. */}
    {active || prefs.wallpaper === "none" ? null : <div className={`pointer-events-none absolute inset-0 -z-10 bg-cover bg-center ${prefs.wallpaper === "photo" ? "" : `orbit-wallpaper-${prefs.wallpaper}`}`} style={prefs.wallpaper === "photo" && prefs.photo ? { backgroundImage: `url("${prefs.photo}")` } : undefined} aria-hidden="true">
      {prefs.wallpaper === "photo" ? <div className={`absolute inset-0 ${VEILS[prefs.dim]}`} /> : null}
    </div>}
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize the apps panel"
      aria-valuemin={MIN}
      aria-valuemax={MAX}
      aria-valuenow={Math.round(layout.width)}
      tabIndex={0}
      title="Drag to resize. Double-click to reset."
      onPointerDown={startDrag}
      onDoubleClick={() => setLayout({ ...layout, width: NORMAL })}
      onKeyDown={nudge}
      className={`group absolute inset-y-0 z-10 hidden w-2 cursor-col-resize touch-none ${focus ? "" : "lg:block"} focus-visible:outline-none ${layout.side === "right" ? "left-0" : "right-0"}`}
    >
      <span className={`absolute inset-y-0 w-0.5 transition-colors group-hover:bg-ring group-focus-visible:bg-ring ${dragging ? "bg-ring" : "bg-transparent"} ${layout.side === "right" ? "left-0" : "right-0"}`} />
    </div>
    {dragging ? <div className="fixed inset-0 z-[60] cursor-col-resize" aria-hidden="true" /> : null}
    {prefs.railLayout === "tabs" && prefs.tabPosition !== "bottom" ? <OrbitTabs {...dock} chat={chatToggle} position="top" side={layout.side} onClose={close} onSwap={() => setLayout({ ...layout, side: layout.side === "right" ? "left" : "right" })} onHide={() => setOpen(false, true)} onNewTab={toHome} setTopSlot={setTopSlot} /> : null}
    <div className="flex min-h-0 flex-1">
      {prefs.railLayout === "rail" ? <OrbitRail {...dock} chat={chatToggle} side={layout.side} onClose={close} onSwap={() => setLayout({ ...layout, side: layout.side === "right" ? "left" : "right" })} onHide={() => setOpen(false, true)} expanded onToggle={() => setOpen(false, true)} /> : null}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {/* The shown app's header: its name, then its main buttons and menu. Orbit's own controls are in the rail, and
            on small screens at the end of the ⋯ menu. One row that wraps: views drop to a full row of their own. */}
        <div data-orbit-header data-sheet-grip className={`@container relative flex min-h-12 shrink-0 flex-wrap items-center gap-1 px-1.5 py-0.5 ${prefs.railLayout === "tabs" && desktopClaims === 0 ? "lg:hidden" : ""}`}>
          {/* Phones: only a title here. Going to the chat, to all apps and between open ones is in the bar at the bottom. */}
          {active ? (claims ? null : <span className="min-w-0 truncate px-2 text-sm font-medium lg:hidden">{label(active)}</span>) : <span className="flex h-10 items-center px-2 text-sm font-medium lg:hidden">{teamName ?? "Apps"}</span>}
          {active && prefs.railLayout !== "tabs" ? <span className="orbit-current hidden h-5 min-w-0 items-center leading-none lg:flex" aria-current="page">
            <span className="flex h-5 items-center truncate text-sm leading-5 font-medium text-muted-foreground">{label(active)}</span>
          </span> : null}
          {/* contents: what an app puts here flows in the header's own row, so its views can take the full width. */}
          <div ref={setBar} className="orbit-header-slot contents" />
          {claims ? null : <div className="ml-auto lg:hidden"><MoreMenu menu={[]} orbit={items} /></div>}
        </div>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {active ? null : <div data-slot="orbit-home" className="relative flex min-h-0 flex-1 flex-col">
            <div className="relative flex min-h-0 flex-1 flex-col"><OrbitHome team={teamName} apps={team ? TEAM_APPS : undefined} guest={guest} unseen={unseen} tabs={tabs} onLaunch={launch} onText={sayAndShow} onClose={close} onCloseAll={closeEvery} /></div>
            {prefs.wallpaper === "photo" && prefs.credit ? <CreditLine credit={prefs.credit} className="relative px-3 py-1" /> : null}
          </div>}
          {/* Open apps stay alive behind the one shown, so switching loses nothing. */}
          {tabs.map((app) => <div key={app} id={`${team ? "team" : "orbit"}-app-${app}`} role={prefs.railLayout === "tabs" ? "tabpanel" : undefined} aria-label={prefs.railLayout === "tabs" ? label(app) : undefined} className={active === app ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
            {team ? <TeamAppView app={app} /> : <OrbitAppView app={app} shown={active === app} bar={active === app ? bar : null} onText={sayAndShow} onAdd={add} />}
          </div>)}
        </div>
      </div>
    </div>
    {prefs.railLayout === "tabs" && prefs.tabPosition === "bottom" ? <OrbitTabs {...dock} chat={chatToggle} position="bottom" side={layout.side} onClose={close} onSwap={() => setLayout({ ...layout, side: layout.side === "right" ? "left" : "right" })} onHide={() => setOpen(false, true)} onNewTab={toHome} setTopSlot={setTopSlot} /> : null}
    <PhoneBar tabs={tabs} active={active} unseen={unseen} onLaunch={launch} onHome={toHome} onChat={() => setOpen(false, false)} />
  </aside>
  </OrbitMenu.Provider>;
}
