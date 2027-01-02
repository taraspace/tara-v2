"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { memo, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode, type RefObject } from "react";
import type { ChatSummary } from "@tara/sdk";
import { Check, CircleCheck, Ellipsis, Pencil, Pin, PinOff, Square, Trash2, X } from "lucide-react";

import { confirmAction } from "@/components/confirm-host";
import { FoldHeading } from "@/components/workspace/fold-heading";
import { Button } from "@tara/ui/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator } from "@tara/ui/ui/dropdown-menu";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "@tara/ui/ui/sidebar";
import { useFolded } from "@/hooks/use-folded";
import { useWorking } from "@/hooks/use-working";
import { chatLinkClick } from "@/lib/chat/go";
import { orbitSync } from "@/lib/orbit/sync";
import { stepTo } from "@/lib/roving";
import { groupSessions, holdGroups, type Group } from "@/lib/workspace/session-groups";
import { useTeamStore } from "@/stores/team-store";
import { useWorkspaceStore } from "@/stores/workspace-store";

/** How long Undo is offered. */
const UNDO = 10_000;
/** How long a finger rests on a row before its menu opens, and how far it may slip meanwhile. */
const PRESS = 450, SLIP = 10;

type RowProps = {
  session: ChatSummary;
  active: boolean;
  /** Ticking sessions: a press ticks the row and opens nothing. */
  picking: boolean;
  picked: boolean;
  /** What goes on there, in a word or two. */
  doing?: string;
  /** Its menu is open. */
  menu: boolean;
  /** Its name is being changed. */
  naming: boolean;
  /** The one row Tab stops at; the arrow keys reach the others. */
  tabStop: boolean;
  onReach: (id: string) => void;
  onNavigate: () => void;
  onPick: (id: string) => void;
  onMenu: (id: string, row: Element) => void;
  onNamed: (id: string, name: string | null) => void;
};

/** One session. Drawn again only when it changes: the list is read every few seconds while Tara works. */
const SessionRow = memo(function SessionRow({ session, active, picking, picked, doing, menu, naming, tabStop, onReach, onNavigate, onPick, onMenu, onNamed }: RowProps) {
  const router = useRouter();
  const readChat = useWorkspaceStore((state) => state.prefetch);
  // The words and the apps beside them, read while the pointer is on its way.
  const prefetch = (id: string) => { readChat(id); if (!active && !useTeamStore.getState().place) void orbitSync.prefetch(id); };
  const tabIndex = tabStop ? 0 : -1;
  const press = useRef<{ x: number; y: number; timer: ReturnType<typeof setTimeout> } | null>(null);
  /** The finger opened the menu, so lifting it must not open the session too. */
  const held = useRef(false);
  const letGo = () => { if (press.current) clearTimeout(press.current.timer); press.current = null; };
  useEffect(() => letGo, []);
  if (naming) return <SidebarMenuItem className="flex h-11 items-center rounded-lg bg-sidebar-accent px-1 sm:h-8">
    <input
      autoFocus
      aria-label="Session name"
      maxLength={160}
      defaultValue={session.title}
      onFocus={(event) => event.currentTarget.select()}
      onBlur={(event) => onNamed(session.id, event.currentTarget.value)}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Enter") event.currentTarget.blur();
        else if (event.key === "Escape") onNamed(session.id, null);
      }}
      className="h-8 w-full min-w-0 rounded-md bg-transparent px-1 text-base outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-7 sm:text-[13px]"
    />
  </SidebarMenuItem>;
  const openMenu = (row: Element) => { letGo(); held.current = true; onMenu(session.id, row); };
  const look = "h-11 min-w-0 flex-1 gap-2.5 rounded-lg bg-transparent px-2 text-sm hover:bg-transparent active:bg-transparent focus-visible:ring-inset data-[active=true]:bg-transparent sm:h-8 sm:text-[13px]";
  const title = <span className="min-w-0 flex-1 truncate text-sidebar-foreground/85 transition-[color,translate] duration-200 group-hover/row:translate-x-0.5 group-hover/row:text-sidebar-foreground group-data-[active=true]/row:font-medium group-data-[active=true]/row:text-sidebar-foreground" title={session.title}>{session.title}</span>;
  // Said in words: a dot has to be learned.
  const state = session.asking ? <span className="tara-side-pop shrink-0 text-xs font-medium text-accent">Needs you</span> : doing ? <span className="tara-side-shine shrink-0 text-xs text-muted-foreground">{doing}</span> : null;
  // A row scrolled out of sight costs no layout or paint. That clips what is drawn outside it, so focus rings are inside.
  return <SidebarMenuItem data-active={picking ? picked : active} data-menu={menu} onFocus={() => onReach(session.id)} className="tara-side-row group/row flex items-center rounded-lg transition-colors duration-150 [contain-intrinsic-block-size:auto_2.75rem] [content-visibility:auto] sm:[contain-intrinsic-block-size:auto_2rem] hover:bg-sidebar-accent/60 data-[menu=true]:bg-sidebar-accent/60 data-[active=true]:bg-sidebar-accent">
    {picking ? <SidebarMenuButton data-session-link type="button" role="checkbox" aria-checked={picked} tabIndex={tabIndex} onClick={() => onPick(session.id)} className={look}>
      <span aria-hidden="true" className={`grid size-4 tara-side-pop shrink-0 place-items-center rounded-sm border transition-colors duration-200 ${picked ? "border-foreground bg-foreground text-background" : "border-muted-foreground"}`}>{picked ? <Check className="tara-side-pop size-3!" strokeWidth={3} /> : null}</span>
      {title}
    </SidebarMenuButton> : <>
      <SidebarMenuButton
        className={`${look} [-webkit-touch-callout:none] [@media(hover:none)]:select-none`}
        render={<Link
          data-session-link
          tabIndex={tabIndex}
          prefetch={false}
          href={`/chat/${session.id}`}
          aria-current={active ? "page" : undefined}
          onClick={(event) => {
            if (held.current) { held.current = false; event.preventDefault(); return; }
            onNavigate();
            chatLinkClick(event, router);
          }}
          onPointerEnter={() => prefetch(session.id)}
          onPointerDown={(event) => {
            prefetch(session.id);
            held.current = false;
            letGo();
            if (event.pointerType !== "touch") return;
            const row = event.currentTarget.closest("li")!;
            press.current = { x: event.clientX, y: event.clientY, timer: setTimeout(() => openMenu(row), PRESS) };
          }}
          onPointerMove={(event) => { if (press.current && Math.hypot(event.clientX - press.current.x, event.clientY - press.current.y) > SLIP) letGo(); }}
          onPointerUp={letGo}
          onPointerCancel={letGo}
          // A phone's own menu for links would cover ours. A mouse keeps the browser's.
          onContextMenu={(event) => {
            if (!press.current && !held.current) return;
            event.preventDefault();
            if (!held.current) openMenu(event.currentTarget.closest("li")!);
          }}
          onFocus={() => prefetch(session.id)}
        />}
      >{title}{state}</SidebarMenuButton>
      {/* Touch shows it on the open session and answers a long press on the rest, where a screen reader still finds it. */}
      <button type="button" tabIndex={tabIndex} aria-label={`Options for ${session.title}`} aria-haspopup="menu" aria-expanded={menu} title="Options" onClick={(event) => onMenu(session.id, event.currentTarget.closest("li")!)} className={`size-11 shrink-0 place-items-center rounded-md text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset sm:size-8 ${menu ? "grid" : active ? "hidden group-focus-within/row:grid group-hover/row:grid [@media(hover:none)]:grid" : "[@media(hover:none)]:sr-only [@media(hover:hover)]:hidden [@media(hover:hover)]:group-focus-within/row:grid [@media(hover:hover)]:group-hover/row:grid"}`}>
        <Ellipsis className="size-4" aria-hidden="true" />
      </button>
    </>}
  </SidebarMenuItem>;
});

/** The end of what is loaded: coming near it loads the next page. The button does the same for a keyboard. */
function MoreSessions({ viewport }: { viewport: RefObject<HTMLDivElement | null> }) {
  const more = useWorkspaceStore((state) => state.more);
  const paging = useWorkspaceStore((state) => state.paging);
  const loadMore = useWorkspaceStore((state) => state.loadMore);
  const end = useRef<HTMLDivElement>(null);
  // Watched afresh after each page, so a list still short of the bottom goes on. After a failure only the button asks.
  useEffect(() => {
    const target = end.current;
    if (!target || paging !== "idle" || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) => { if (entries.some((entry) => entry.isIntersecting)) void loadMore(); }, { root: viewport.current, rootMargin: "0px 0px 240px 0px" });
    observer.observe(target);
    return () => observer.disconnect();
  }, [more, paging, loadMore, viewport]);
  if (!more) return null;
  return <div ref={end} className="flex min-h-10 items-center gap-2 px-2 text-xs text-muted-foreground sm:min-h-8">
    {paging === "failed" ? <span role="alert">Could not load more.</span> : null}
    {/* Never disabled, so the keyboard stays on it; a second press while loading does nothing. */}
    <Button type="button" variant="ghost" size="xs" className="h-9 px-1.5 sm:h-7" aria-busy={paging === "loading"} onClick={() => void loadMore()}>
      {paging === "loading" ? "Loading sessions…" : paging === "failed" ? "Try again" : "Load more"}
    </Button>
  </div>;
}

/**
 * `children` (the Fellows), then the pinned sessions and the rest by day. Each has a menu; its Select starts
 * ticking several. Nothing changes place while the mouse is on the list, so a click lands on what it was aimed at.
 */
export function SessionList({ activeId, onNavigate, onDeleted, children }: { activeId?: string; onNavigate: () => void; onDeleted: (id: string) => void; children?: ReactNode }) {
  const sessions = useWorkspaceStore((state) => state.sessions);
  const loaded = useWorkspaceStore((state) => state.sessionsLoaded);
  const rename = useWorkspaceStore((state) => state.rename);
  const remove = useWorkspaceStore((state) => state.remove);
  const pin = useWorkspaceStore((state) => state.pin);
  const restore = useWorkspaceStore((state) => state.restore);
  const stopReply = useWorkspaceStore((state) => state.stop);
  const stopping = useWorkspaceStore((state) => state.stopping);
  const stopFailed = useWorkspaceStore((state) => state.stopFailed);
  const inTeam = useTeamStore((state) => Boolean(state.place));
  const { works, stop } = useWorking(sessions);
  const [pinsFolded, foldPins] = useFolded("pinned");

  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);

  // A session touched since the last tick of the clock is from now, not from the future.
  const layout = useMemo(() => groupSessions(sessions, now), [sessions, now]);
  const [held, setHeld] = useState<Group[] | null>(null);
  const groups = useMemo(() => (held ? holdGroups(held, sessions, now) : layout), [held, layout, sessions, now]);
  const folded = (group: Group) => pinsFolded && group.name === "Pinned";
  const doing = (id: string) => (stopping[id] ? "Stopping…" : !works.has(id) ? undefined : stopFailed[id] ? "Could not stop" : "Working");
  const hold = (event: PointerEvent) => { if (event.pointerType === "mouse" && !held) setHeld(layout); };
  // What the person does here is shown at once; the next move of the mouse holds it again.
  const settle = useCallback(() => setHeld(null), []);

  const byId = useMemo(() => new Map(sessions.map((session) => [session.id, session])), [sessions]);
  const order = groups.flatMap((group) => (folded(group) ? [] : group.ids));
  // Tab stops at one session (the last one reached, else the open one, else the newest) and the arrows move through the rest.
  const [reached, setReached] = useState<string | null>(null);
  const tabStop = [reached, activeId].find((id) => id && order.includes(id)) ?? order[0];
  const onArrows = (event: KeyboardEvent<HTMLElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.target instanceof HTMLInputElement) return;
    const links = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-session-link]")];
    const row = (event.target as HTMLElement).closest("li");
    const next = stepTo(event.key, links.findIndex((link) => row?.contains(link)), links.length, "vertical");
    if (next === null) return;
    event.preventDefault();
    links[next].focus();
  };

  const [ticked, setTicked] = useState<string[]>([]);
  const picked = ticked.filter((id) => byId.has(id));
  const picking = picked.length > 0;
  /** The one menu all rows share, and the row it is beside. Kept while it closes, so its words do not change. */
  const [menu, setMenu] = useState<{ id: string; row: Element; open: boolean } | null>(null);
  const chosen = menu ? byId.get(menu.id) : undefined;
  const openMenu = useCallback((id: string, row: Element) => setMenu({ id, row, open: true }), [setMenu]);
  const [naming, setNaming] = useState<string | null>(null);
  /** Asked for in the menu: starting before it has closed would lose the keyboard to it, which ends the naming. */
  const renaming = useRef<string | null>(null);
  const [note, setNote] = useState<{ text: string; undo?: () => void } | null>(null);
  useEffect(() => {
    if (!note) return;
    const timer = setTimeout(() => setNote(null), UNDO);
    return () => clearTimeout(timer);
  }, [note]);
  const pick = useCallback((id: string) => {
    setNote(null);
    setTicked((all) => (all.includes(id) ? all.filter((other) => other !== id) : [...all, id]));
  }, []);
  const named = useCallback((id: string, name: string | null) => {
    setNaming(null);
    if (name?.trim() && name.trim() !== useWorkspaceStore.getState().sessions.find((session) => session.id === id)?.title) void rename(id, name);
  }, [rename, setNaming]);

  const allPinned = picked.length > 0 && picked.every((id) => byId.get(id)?.pinned);
  const count = (many: number) => (many === 1 ? "1 session" : `${many} sessions`);
  const pinAll = (ids: string[], on: boolean) => {
    setTicked([]);
    settle();
    pin(ids, on).catch(() => setNote({ text: "Could not change the pins" }));
  };
  const deleteAll = async (ids: string[]) => {
    const busy = ids.filter((id) => byId.get(id)?.working).length;
    // Undo brings a session back, not the work that was stopped.
    if (busy && !await confirmAction({ title: `Delete ${count(ids.length)}?`, description: "Tara is still working there. That work stops, and Undo does not start it again.", confirm: "Delete", destructive: true })) return;
    setTicked([]);
    settle();
    const gone = Promise.all(ids.map((id) => remove(id)));
    if (activeId && ids.includes(activeId)) onDeleted(activeId);
    setNote({
      text: `Deleted ${count(ids.length)}`,
      undo: () => {
        setNote(null);
        settle();
        void gone.then(() => restore(ids)).then((problem) => { if (problem) setNote({ text: "Could not bring them all back" }); });
      },
    });
  };

  const none = sessions.length === 0;
  const viewport = useRef<HTMLDivElement>(null);
  return <>
    <ScrollArea className="-mr-3 min-h-0 flex-1" viewportRef={viewport} viewportProps={{ className: "overscroll-contain pr-3" }}>
      <div onPointerEnter={hold} onPointerMove={hold} onPointerLeave={settle} className="pb-2">
        {children}
        <div onKeyDown={onArrows}>{groups.map((group) => <section key={group.name} aria-label={group.name} className="pt-1">
          {group.name === "Pinned" ? <FoldHeading name="Pinned" folded={pinsFolded} count={group.ids.length} onToggle={foldPins}>{group.ids.some((id) => byId.get(id)?.asking) ? <span className="font-medium text-accent">Needs you</span> : undefined}</FoldHeading>
            : <h2 className="flex h-8 items-center px-2 text-xs font-medium text-muted-foreground">{group.name}</h2>}
          {folded(group) ? null : <SidebarMenu>{group.ids.map((id) => {
            const session = byId.get(id);
            return session ? <SessionRow key={id} session={session} active={activeId === id} picking={picking} picked={picked.includes(id)} doing={doing(id)} menu={Boolean(menu?.open) && menu?.id === id} naming={naming === id} tabStop={id === tabStop} onReach={setReached} onNavigate={onNavigate} onPick={pick} onMenu={openMenu} onNamed={named} /> : null;
          })}</SidebarMenu>}
        </section>)}</div>
        <MoreSessions viewport={viewport} />
        {/* A list that comes at once never flashes this. */}
        {none && !loaded ? <div role="status" aria-label="Loading sessions" className="animate-in pt-9 delay-250 duration-200 fill-mode-backwards fade-in"><div className="tara-ai-wait">
          {["w-3/5", "w-2/5", "w-3/4", "w-1/2", "w-2/3", "w-2/5", "w-3/5", "w-3/4"].map((width, index) => <div key={index} className="flex h-11 items-center px-2 sm:h-8"><span className={`h-2.5 rounded-sm bg-sidebar-accent ${width}`} /></div>)}
        </div></div> : null}
        {none && loaded ? <p className="px-2 py-2 text-xs leading-5 text-muted-foreground">{inTeam ? "You have no sessions in this team yet" : "No chats yet"}</p> : null}
      </div>
    </ScrollArea>
    <DropdownMenu open={Boolean(menu?.open && chosen)} onOpenChange={(open) => { if (!open) setMenu((now) => now && { ...now, open: false }); }} onOpenChangeComplete={(open) => { if (!open && renaming.current) { setNaming(renaming.current); renaming.current = null; } }}>
      {/* The keyboard goes back to the row, but for Rename, whose box takes it once the menu is gone. */}
      <DropdownMenuContent className="tara-side-pop origin-(--transform-origin)" align="end" anchor={menu?.row} finalFocus={() => !renaming.current && (document.querySelector<HTMLElement>(`[data-session-link][href="/chat/${menu?.id}"]`) ?? true)}>
        {chosen ? <>
          {works.has(chosen.id) && !stopping[chosen.id] ? <DropdownMenuItem className="pointer-coarse:min-h-11" onClick={() => stop(chosen.id, stopReply)}><Square className="size-3.5! fill-current" aria-hidden="true" /> Stop</DropdownMenuItem> : null}
          <DropdownMenuItem className="pointer-coarse:min-h-11" onClick={() => pinAll([chosen.id], !chosen.pinned)}>{chosen.pinned ? <><PinOff aria-hidden="true" /> Unpin</> : <><Pin aria-hidden="true" /> Pin</>}</DropdownMenuItem>
          <DropdownMenuItem className="pointer-coarse:min-h-11" onClick={() => { renaming.current = chosen.id; }}><Pencil aria-hidden="true" /> Rename</DropdownMenuItem>
          <DropdownMenuItem className="pointer-coarse:min-h-11" onClick={() => pick(chosen.id)}><CircleCheck aria-hidden="true" /> Select</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem className="text-destructive pointer-coarse:min-h-11" onClick={() => void deleteAll([chosen.id])}><Trash2 aria-hidden="true" /> Delete</DropdownMenuItem>
        </> : null}
      </DropdownMenuContent>
    </DropdownMenu>
    {picking ? <div role="toolbar" aria-label="Selected sessions" className="tara-side-up -mx-3 flex h-12 shrink-0 items-center gap-0.5 border-t border-sidebar-border pr-1.5 pl-1.5 text-xs">
      <Button type="button" variant="ghost" size="icon-xs" className="size-9 sm:size-8" aria-label="Stop selecting" title="Stop selecting" onClick={() => setTicked([])}><X aria-hidden="true" /></Button>
      <span aria-live="polite" className="min-w-0 flex-1 truncate font-medium">{picked.length} selected</span>
      <Button type="button" variant="ghost" size="xs" className="h-9 px-2" onClick={() => pinAll(picked, !allPinned)}>{allPinned ? "Unpin" : "Pin"}</Button>
      <Button type="button" variant="ghost" size="xs" className="h-9 px-2 text-destructive hover:text-destructive" onClick={() => void deleteAll(picked)}>Delete</Button>
    </div> : note ? <div role="status" className="tara-side-up -mx-3 flex h-12 shrink-0 items-center border-t border-sidebar-border bg-sidebar-accent/60 pr-1.5 pl-4 text-xs">
      <span className="min-w-0 flex-1 truncate">{note.text}</span>
      {note.undo ? <Button type="button" variant="ghost" size="xs" className="h-9" onClick={note.undo}>Undo</Button> : null}
    </div> : null}
  </>;
}
