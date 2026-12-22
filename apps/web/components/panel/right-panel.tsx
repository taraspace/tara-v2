"use client";

import { useCallback, useMemo, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { ChevronLeft, ChevronsDown, Orbit as OrbitIcon, X, XCircle } from "lucide-react";

import { Button } from "@tara/ui/ui/button";
import { MoreMenu, OrbitMenu, type AppAction } from "@/components/panel/app-bar";

import { FULL } from "@/components/panel/add-pictures";
import { AppBoundary } from "@/components/panel/app-boundary";
import { ArtifactsApp } from "@/components/panel/artifacts-app";
import { BagApp } from "@/components/panel/bag-app";
import { CalendarApp } from "@/components/panel/calendar-app";
import { useEditorStore } from "@/stores/editor-store";
import { CodeApp, EditorApp } from "@/components/panel/code-app";
import { SecretsApp } from "@/components/panel/secrets-app";
import { GatherApp } from "@/components/panel/gather-app";
import { HostedAppFrame } from "@/components/panel/hosted-app-frame";
import { LiveApp } from "@/components/panel/live-app";
import { ReviewsApp } from "@/components/panel/reviews-app";
import { LeaderboardApp } from "@/components/panel/leaderboard-app";
import { AuditApp } from "@/components/panel/audit-app";
import { CraftsApp } from "@/components/panel/crafts-app";
import { NexteditorApp } from "@/components/panel/nexteditor-app";
import { DeploymentsApp } from "@/components/panel/deployments-app";
import { BrainApp } from "@/components/panel/brain-app";
import { MarketsApp } from "@/components/panel/markets-app";
import { ProjectsApp } from "@/components/panel/projects-app";
import { LinuxApp } from "@/components/panel/linux-app";
import { ArcadeApp } from "@/components/panel/arcade-app";
import { LocalAiApp } from "@/components/panel/local-ai-app";
import { ArgusApp } from "@/components/panel/argus-app";
import { ImagesApp } from "@/components/panel/images-app";
import { AdsApp } from "@/components/panel/ads-app";
import { UnslopApp } from "@/components/panel/unslop-app";
import { InterpreterApp } from "@/components/panel/interpreter-app";
import { LsiApp } from "@/components/panel/lsi-app";
import { MessagesApp } from "@/components/panel/messages-app";
import { NoiseApp } from "@/components/panel/noise-app";
import { NotMovedApp } from "@/components/panel/not-moved-app";
import { SkillsApp } from "@/components/panel/skills-app";
import { NotesApp } from "@/components/panel/notes-app";
import { ErpApp } from "@/components/panel/erp-app";
import { ActionsApp } from "@/components/panel/actions-app";
import { DistributorApp } from "@/components/panel/distributor-app";
import { ConnectorsApp } from "@/components/panel/connectors-app";
import { ModelsApp } from "@/components/panel/models-app";
import { OrbitRail, OrbitSwitcher, OrbitTabs } from "@/components/panel/orbit-dock";
import { OrbitHome } from "@/components/panel/orbit-home";
import { PaintApp } from "@/components/panel/paint-app";
import { CreditLine } from "@/components/panel/photo-credit";
import { PicturesApp } from "@/components/panel/pictures-app";
import { SettingsApp } from "@/components/panel/settings-app";
import { SpacesApp } from "@/components/panel/spaces-app";
import { ACTION_APPS, ORBIT_APPS, type AppId } from "@/lib/orbit/apps";
import { stopLinux } from "@/lib/orbit/linux";
import { useOrbitPrefs, VEILS } from "@/lib/orbit/prefs";
import type { Picture } from "@/lib/pictures";
import { isWide, usePanelStore } from "@/stores/panel-store";
import { useWorkspaceStore } from "@/stores/workspace-store";

type Layout = { width: number; side: "left" | "right" };

const LAYOUT_KEY = "tara:v2:panel-layout";
const MIN = 25;
const MAX = 75;
const NORMAL = 44;

const clampWidth = (percent: number) => Math.min(MAX, Math.max(MIN, Math.round(percent)));

function savedLayout(): Layout {
  try {
    const saved = JSON.parse(localStorage.getItem(LAYOUT_KEY) ?? "null") as Partial<Layout> | null;
    return { width: clampWidth(saved?.width ?? NORMAL), side: saved?.side === "left" ? "left" : "right" };
  } catch {
    return { width: NORMAL, side: "right" };
  }
}

/** Orbit, the panel beside the chat: apps with a rail, and what they make goes into the message. */
export function RightPanel({ onText, focus = false, onFocus }: { onText: (text: string) => void; focus?: boolean; onFocus?: (focus: boolean) => void }) {
  const tabs = usePanelStore((state) => state.tabs);
  const editing = useEditorStore((state) => (state.active ? state.names[state.active] : undefined));
  // The Editor is called after the project being edited.
  const label = (app: AppId) => (app === "editor" && editing ? editing : ORBIT_APPS[app].name);
  const active = usePanelStore((state) => state.active);
  const launch = usePanelStore((state) => state.launch);
  const home = usePanelStore((state) => state.home);
  const goHome = usePanelStore((state) => state.goHome);
  const browse = usePanelStore((state) => state.browse);
  const toHome = () => { home(); goHome(); };
  const closeTab = usePanelStore((state) => state.closeTab);
  const closeAll = usePanelStore((state) => state.closeAll);
  const setOpen = usePanelStore((state) => state.setOpen);
  const panelOpen = usePanelStore((state) => state.open);
  const unseen = usePanelStore((state) => state.unseen);
  const guest = useWorkspaceStore((state) => state.viewer.status === "guest");
  // The panel is only drawn in the browser, so the saved layout can be read at once.
  const [layout, setLayoutState] = useState<Layout>(savedLayout);
  const prefs = useOrbitPrefs();
  const [dragging, setDragging] = useState(false);
  // Where the shown app draws its main buttons and menu.
  const [bar, setBar] = useState<HTMLDivElement | null>(null);
  const close = (app: AppId) => {
    if (app === "linux") stopLinux();
    closeTab(app);
  };
  const closeEvery = () => {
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
    { label: "Hide Orbit", icon: ChevronsDown, onSelect: () => setOpen(false, false) },
  // close and closeEvery only read the store's functions.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [active, tabs, setOpen]);
  const orbitMenu = useMemo(
    () => ({ items, claim, tabs: prefs.railLayout === "tabs", appName: active ? label(active) : null, topSlot }),
    [items, claim, prefs.railLayout, active, topSlot],
  );
  const dock = { tabs, active, unseen, onLaunch: launch, onHome: toHome, onCloseAll: closeEvery };
  const chatToggle = onFocus ? { hidden: focus, onToggle: () => onFocus(!focus) } : undefined;

  const setLayout = (next: Layout) => {
    setLayoutState(next);
    try { localStorage.setItem(LAYOUT_KEY, JSON.stringify(next)); } catch { /* private mode: keep it for this visit */ }
  };

  // Dragging the edge stretches the panel; the width follows the pointer across the whole chat area.
  const startDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const area = event.currentTarget.parentElement?.parentElement?.getBoundingClientRect();
    if (!area || event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(true);
    const side = layout.side;
    let width = layout.width;
    const move = (e: globalThis.PointerEvent) => {
      const px = side === "right" ? area.right - e.clientX : e.clientX - area.left;
      width = clampWidth((px / area.width) * 100);
      setLayoutState({ width, side });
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
  const show = () => {
    if (!isWide()) setOpen(false, false);
  };
  const add = (picture: Picture) => {
    const { keep, attach } = usePanelStore.getState();
    keep(picture);
    if (!attach(picture)) return FULL;
    show();
    return null;
  };

  /** Small screens: pulling the handle down shuts the sheet, and so does tapping it. */
  const pull = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const from = event.clientY;
    const end = (e: globalThis.PointerEvent) => {
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      if (e.type === "pointerup" && e.clientY - from > 40) setOpen(false, false);
    };
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  };

  // Closed: only the rail stays, on the side it belongs to. Its planet is the same button that opened Orbit.
  if (!panelOpen) {
    const openPanel = () => setOpen(true, true);
    return <aside aria-label="Orbit rail" data-orbit-icons={prefs.icons} data-orbit-shape={prefs.shape} data-orbit-corners={prefs.corners} data-orbit-glass={prefs.glass} data-orbit-wallpaper={prefs.wallpaper} data-orbit-icon-size={prefs.iconSize} data-orbit-text={prefs.textSize} data-orbit-accent={prefs.accent} className={`hidden w-12 shrink-0 self-stretch bg-background lg:block ${layout.side === "left" ? "order-first border-r border-foreground/15" : "border-l border-foreground/15"}`}>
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
  <aside aria-label="Orbit" data-orbit-icons={prefs.icons} data-orbit-shape={prefs.shape} data-orbit-corners={prefs.corners} data-orbit-glass={prefs.glass} data-orbit-wallpaper={prefs.wallpaper} data-orbit-icon-size={prefs.iconSize} data-orbit-text={prefs.textSize} data-orbit-accent={prefs.accent} style={{ "--panel-w": `${layout.width}%` } as CSSProperties} className={`isolate fixed inset-x-0 bottom-0 z-50 flex min-h-0 w-full flex-col overflow-hidden bg-background pb-[env(safe-area-inset-bottom)] shadow-lg lg:relative lg:inset-auto lg:z-auto lg:h-auto ${focus ? "lg:w-full lg:flex-1" : "lg:w-[var(--panel-w)] lg:max-w-[calc(100%-22.5rem)] lg:shrink-0"} lg:rounded-none lg:border-t-0 lg:pt-0 lg:pb-0 lg:shadow-none ${active ? "h-dvh pt-[env(safe-area-inset-top)]" : "h-[75dvh] rounded-t-3xl border-t border-border"} ${layout.side === "left" ? "lg:order-first lg:border-r lg:border-foreground/15" : "lg:border-l lg:border-foreground/15"}`}>
    <button type="button" aria-label="Close Orbit" onClick={() => setOpen(false, false)} onPointerDown={pull} className="flex h-5 shrink-0 touch-none items-center justify-center outline-none focus-visible:bg-muted lg:hidden"><span className="h-1 w-10 rounded-full bg-muted-foreground/40" /></button>
    {/* The wallpaper sits behind the whole panel, so the rail and tab bar can be see-through over it. */}
    {active || prefs.wallpaper === "none" ? null : <div className={`pointer-events-none absolute inset-0 -z-10 bg-cover bg-center ${prefs.wallpaper === "photo" ? "" : `orbit-wallpaper-${prefs.wallpaper}`}`} style={prefs.wallpaper === "photo" && prefs.photo ? { backgroundImage: `url("${prefs.photo}")` } : undefined} aria-hidden="true">
      {prefs.wallpaper === "photo" ? <div className={`absolute inset-0 ${VEILS[prefs.dim]}`} /> : null}
    </div>}
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize Orbit"
      aria-valuemin={MIN}
      aria-valuemax={MAX}
      aria-valuenow={layout.width}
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
        <div data-orbit-header className={`@container relative flex min-h-12 shrink-0 flex-wrap items-center gap-1 px-1.5 py-0.5 ${prefs.railLayout === "tabs" && desktopClaims === 0 ? "lg:hidden" : ""}`}>
          {/* Phones: inside an app the first button goes back to All apps; on the home screen it is only a title.
              Closing is its own button at the end, so no control does two things. */}
          {active ? <Button type="button" variant="ghost" className="h-10 shrink-0 gap-1 rounded-lg px-2 text-sm font-medium text-muted-foreground hover:text-foreground lg:hidden [&_svg]:size-4" aria-label="Back to all apps" onClick={browse}>
            <ChevronLeft aria-hidden="true" />All apps
          </Button> : <span className="flex h-10 items-center gap-2 px-2 text-sm font-medium text-muted-foreground lg:hidden"><OrbitIcon className="size-4" strokeWidth={2} aria-hidden="true" />Orbit</span>}
          {active && prefs.railLayout !== "tabs" ? <span className="orbit-current hidden h-5 min-w-0 items-center leading-none lg:flex" aria-current="page">
            <span className="flex h-5 items-center truncate text-sm leading-5 font-medium text-muted-foreground">{label(active)}</span>
          </span> : null}
          {tabs.length ? <OrbitSwitcher {...dock} /> : null}
          {/* contents: what an app puts here flows in the header's own row, so its views can take the full width. */}
          <div ref={setBar} className="orbit-header-slot contents" />
          {claims ? null : <div className="ml-auto lg:hidden"><MoreMenu menu={[]} orbit={items} /></div>}
          <Button type="button" variant="ghost" size="icon" className={`size-10 shrink-0 text-muted-foreground hover:text-foreground lg:hidden ${claims ? "ml-auto" : ""}`} aria-label="Close Orbit" title="Close Orbit" onClick={() => setOpen(false, false)}>
            <X className="size-4" aria-hidden="true" />
          </Button>
        </div>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {active ? null : <div data-slot="orbit-home" className="relative flex min-h-0 flex-1 flex-col">
            <div className="relative flex min-h-0 flex-1 flex-col"><OrbitHome guest={guest} unseen={unseen} tabs={tabs} onLaunch={launch} onText={(text) => { onText(text); show(); }} bar={bar} /></div>
            {prefs.wallpaper === "photo" && prefs.credit ? <CreditLine credit={prefs.credit} className="relative px-3 py-1" /> : null}
          </div>}
          {/* Open apps stay alive behind the one shown, so switching loses nothing. */}
          {tabs.map((app) => <div key={app} className={active === app ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
            <AppBoundary>
              {app === "paint" ? <PaintApp bar={active === app ? bar : null} onAdd={add} />
                : app === "pictures" ? <PicturesApp onAdd={add} />
                : app === "notes" ? <NotesApp bar={active === app ? bar : null} onText={(text) => { onText(text); show(); }} />
                : app === "noise" ? <NoiseApp bar={active === app ? bar : null} onText={(text) => { onText(text); show(); }} />
                : app === "bag" ? <BagApp />
                : app === "gather" ? <GatherApp />
                : app === "live" ? <LiveApp bar={active === app ? bar : null} />
                : app === "shop" ? <NotMovedApp path="/bag/store" />
                : app === "messages" ? <MessagesApp bar={active === app ? bar : null} />
                : app === "calendar" ? <CalendarApp bar={active === app ? bar : null} />
                : app === "reviews" ? <ReviewsApp bar={active === app ? bar : null} />
                : app === "projects" ? <ProjectsApp bar={active === app ? bar : null} onText={(text) => { onText(text); show(); }} />
                : app === "brain" ? <BrainApp bar={active === app ? bar : null} onText={(text) => { onText(text); show(); }} />
                : app === "markets" ? <MarketsApp bar={active === app ? bar : null} />
                : app === "audit" ? <AuditApp bar={active === app ? bar : null} onText={(text) => { onText(text); show(); }} />
                : app === "crafts" ? <CraftsApp bar={active === app ? bar : null} onText={(text) => { onText(text); show(); }} />
                : app === "deployments" ? <DeploymentsApp bar={active === app ? bar : null} onText={(text) => { onText(text); show(); }} />
                : app === "nexteditor" ? <NexteditorApp bar={active === app ? bar : null} onText={(text) => { onText(text); show(); }} />
                : app === "leaderboard" ? <LeaderboardApp bar={active === app ? bar : null} />
                : app === "spaces" ? <SpacesApp bar={active === app ? bar : null} onText={(text) => { onText(text); show(); }} />
                : app === "settings" ? <SettingsApp />
                : app === "skills" ? <SkillsApp bar={active === app ? bar : null} onText={(text) => { onText(text); show(); }} />
                : app === "arcade" ? <ArcadeApp bar={active === app ? bar : null} />
                : app === "local-ai" ? <LocalAiApp bar={active === app ? bar : null} />
                : app === "images" ? <ImagesApp bar={active === app ? bar : null} />
                : app === "ads" ? <AdsApp bar={active === app ? bar : null} />
                : app === "unslop" ? <UnslopApp bar={active === app ? bar : null} />
                : app === "interpreter" ? <InterpreterApp bar={active === app ? bar : null} />
                : app === "argus" ? <ArgusApp bar={active === app ? bar : null} />
                : app === "lsi" ? <LsiApp bar={active === app ? bar : null} onText={(text) => { onText(text); show(); }} />
                : app === "inswarmgen" ? <HostedAppFrame app={app} bar={active === app ? bar : null} onText={(text) => { onText(text); show(); }} />
                : app === "linux" ? (active === app ? <LinuxApp /> : null)
                : app === "connectors" ? <ConnectorsApp />
                : app === "models" ? <ModelsApp />
                : app === "code" ? <CodeApp onText={(text) => { onText(text); show(); }} />
                : app === "editor" ? <EditorApp onText={(text) => { onText(text); show(); }} />
                : app === "erp" ? <ErpApp />
                : app === "secrets" ? <SecretsApp />
                : app === "distributor" ? <DistributorApp bar={active === app ? bar : null} />
                : ACTION_APPS.includes(app) ? <ActionsApp app={app} />
                : <ArtifactsApp bar={active === app ? bar : null} onText={(text) => { onText(text); show(); }} />}
            </AppBoundary>
          </div>)}
        </div>
      </div>
    </div>
    {prefs.railLayout === "tabs" && prefs.tabPosition === "bottom" ? <OrbitTabs {...dock} chat={chatToggle} position="bottom" side={layout.side} onClose={close} onSwap={() => setLayout({ ...layout, side: layout.side === "right" ? "left" : "right" })} onHide={() => setOpen(false, true)} onNewTab={toHome} setTopSlot={setTopSlot} /> : null}
  </aside>
  </OrbitMenu.Provider>;
}
