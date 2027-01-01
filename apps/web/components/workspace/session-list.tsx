"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { memo, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode, type RefObject } from "react";
import type { ChatSummary } from "@tara/sdk";
import { Check, X } from "lucide-react";

import { confirmAction } from "@/components/confirm-host";
import { WorkingDots, WorkingNow, type Ended } from "@/components/workspace/working-now";
import { Button } from "@tara/ui/ui/button";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "@tara/ui/ui/sidebar";
import { useWorking } from "@/hooks/use-working";
import { chatLinkClick } from "@/lib/chat/go";
import { orbitSync } from "@/lib/orbit/sync";
import { stepTo } from "@/lib/roving";
import { groupSessions, holdGroups, shortAgo, type Group, type Work } from "@/lib/workspace/session-groups";
import { useTeamStore } from "@/stores/team-store";
import { useWorkspaceStore } from "@/stores/workspace-store";

/** How long Undo is offered. */
const UNDO = 10_000;

type RowProps = {
  session: ChatSummary;
  when: string;
  active: boolean;
  picked: boolean;
  /** Its name is being changed. */
  naming: boolean;
  /** The one row Tab stops at; the arrow keys reach the others. */
  tabStop: boolean;
  onReach: (id: string) => void;
  onNavigate: () => void;
  onPick: (id: string) => void;
  onNamed: (id: string, name: string | null) => void;
};

/** One session. Drawn again only when it changes: the list is read every few seconds while Tara works. */
const SessionRow = memo(function SessionRow({ session, when, active, picked, naming, tabStop, onReach, onNavigate, onPick, onNamed }: RowProps) {
  const router = useRouter();
  const readChat = useWorkspaceStore((state) => state.prefetch);
  // The words and the apps beside them, read while the pointer is on its way.
  const prefetch = (id: string) => { readChat(id); if (!active && !useTeamStore.getState().place) void orbitSync.prefetch(id); };
  const tabIndex = tabStop ? 0 : -1;
  if (naming) return <SidebarMenuItem className="flex h-10 items-center rounded-lg bg-sidebar-accent px-1 sm:h-8">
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
  const quiet = picked ? "hidden" : "[@media(hover:none)]:hidden group-hover/row:hidden group-focus-within/row:hidden";
  // A row scrolled out of sight costs no layout or paint. That clips what is drawn outside it, so focus rings are inside.
  return <SidebarMenuItem data-active={active || picked} onFocus={() => onReach(session.id)} className="group/row flex items-center rounded-lg [contain-intrinsic-block-size:auto_2.5rem] [content-visibility:auto] sm:[contain-intrinsic-block-size:auto_2rem] hover:bg-sidebar-accent/60 data-[active=true]:bg-sidebar-accent">
    <SidebarMenuButton className="h-10 min-w-0 flex-1 gap-2 rounded-lg bg-transparent px-2 text-sm hover:bg-transparent active:bg-transparent focus-visible:ring-inset data-[active=true]:bg-transparent sm:h-8 sm:text-[13px]" render={<Link data-session-link tabIndex={tabIndex} prefetch={false} href={`/chat/${session.id}`} onClick={(event) => { onNavigate(); chatLinkClick(event, router); }} onPointerEnter={() => prefetch(session.id)} onPointerDown={() => prefetch(session.id)} onFocus={() => prefetch(session.id)} aria-current={active ? "page" : undefined} />}>
      {/* Quiet until it is the open one, so the open one stands out. */}
      <span className="min-w-0 flex-1 truncate text-muted-foreground transition-colors group-hover/row:text-sidebar-foreground group-focus-within/row:text-sidebar-foreground group-data-[active=true]/row:text-sidebar-foreground" title={session.title}>{session.title}</span>
      {session.asking ? <span className="size-2 shrink-0 rounded-full bg-accent" role="img" aria-label="Needs your answer" title="Needs your answer" /> : session.working ? <span role="img" aria-label="Tara is working"><WorkingDots moving={false} /></span> : null}
      <span className={`shrink-0 font-mono text-xs tabular-nums text-muted-foreground ${quiet}`}>{when}</span>
    </SidebarMenuButton>
    <button type="button" tabIndex={tabIndex} aria-label={`Select ${session.title}`} aria-pressed={picked} title="Select" onClick={() => onPick(session.id)} className={`size-10 shrink-0 place-items-center rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset sm:size-8 ${picked ? "grid" : "hidden group-focus-within/row:grid group-hover/row:grid [@media(hover:none)]:grid"}`}>
      <span className={`grid size-4 place-items-center rounded-sm border ${picked ? "border-foreground bg-foreground text-background" : "border-muted-foreground"}`}>{picked ? <Check className="size-3" strokeWidth={3} aria-hidden="true" /> : null}</span>
    </button>
  </SidebarMenuItem>;
});

type Layout = { works: Work[]; ended: Ended[]; groups: Group[] };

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
 * What Tara works on, `children` (the Fellows), then the sessions by day. Ticking some offers what can be done with
 * them. Nothing changes place while the mouse is on the list, so a click lands on what it was aimed at.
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
  const { works, ended, stop } = useWorking(sessions);

  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);

  const layout = useMemo<Layout>(() => {
    const away = new Set([...works, ...ended.map((one) => one.work)].map((work) => work.chat));
    // A session touched since the last tick of the clock is from now, not from the future.
    return { works, ended, groups: groupSessions(sessions, away, now) };
  }, [sessions, works, ended, now]);
  const [held, setHeld] = useState<Layout | null>(null);
  const shown = useMemo<Layout>(() => {
    if (!held) return layout;
    const there = new Map(works.map((work) => [work.key, work]));
    const rows = held.works.filter((work) => sessions.some((session) => session.id === work.chat));
    const over = rows.filter((work) => !there.has(work.key)).map((work): Ended => ended.find((one) => one.work.key === work.key) ?? held.ended.find((one) => one.work.key === work.key) ?? { work, end: sessions.find((session) => session.id === work.chat)?.failed ? "failed" : "done" });
    const away = new Set([...rows, ...held.ended.map((one) => one.work)].map((work) => work.chat));
    return {
      works: rows.flatMap((work) => there.get(work.key) ?? []),
      ended: [...over, ...held.ended.filter((one) => !rows.includes(one.work))],
      groups: holdGroups(held.groups, sessions, away, now),
    };
  }, [held, layout, works, ended, sessions, now]);
  const hold = (event: PointerEvent) => { if (event.pointerType === "mouse" && !held) setHeld(layout); };
  // What the person does here is shown at once; the next move of the mouse holds it again.
  const settle = useCallback(() => setHeld(null), []);

  const byId = useMemo(() => new Map(sessions.map((session) => [session.id, session])), [sessions]);
  const order = shown.groups.flatMap((group) => group.ids);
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
  const [naming, setNaming] = useState<string | null>(null);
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
  const pinPicked = () => {
    const [ids, on] = [picked, !allPinned];
    setTicked([]);
    settle();
    pin(ids, on).catch(() => setNote({ text: "Could not change the pins" }));
  };
  const deletePicked = async () => {
    const ids = picked;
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
        <WorkingNow works={shown.works} ended={shown.ended} activeId={activeId} stopping={stopping} stopFailed={stopFailed} onNavigate={onNavigate} onStop={(work) => { settle(); stop(work, stopReply); }} />
        {children}
        <div onKeyDown={onArrows}>{shown.groups.map((group) => <section key={group.name} aria-label={group.name} className="pt-1">
          <h2 className="flex h-8 items-center px-2 text-xs font-medium text-muted-foreground">{group.name}</h2>
          <SidebarMenu>{group.ids.map((id) => {
            const session = byId.get(id);
            return session ? <SessionRow key={id} session={session} when={shortAgo(session.updated_at, now)} active={activeId === id} picked={picked.includes(id)} naming={naming === id} tabStop={id === tabStop} onReach={setReached} onNavigate={onNavigate} onPick={pick} onNamed={named} /> : null;
          })}</SidebarMenu>
        </section>)}</div>
        <MoreSessions viewport={viewport} />
        {/* A list that comes at once never flashes this. */}
        {none && !loaded ? <div role="status" aria-label="Loading sessions" className="animate-in pt-9 delay-250 duration-200 fill-mode-backwards fade-in"><div className="tara-ai-wait">
          {["w-3/5", "w-2/5", "w-3/4", "w-1/2", "w-2/3", "w-2/5", "w-3/5", "w-3/4"].map((width, index) => <div key={index} className="flex h-10 items-center px-2 sm:h-8"><span className={`h-2.5 rounded-sm bg-sidebar-accent ${width}`} /></div>)}
        </div></div> : null}
        {none && loaded ? <p className="px-2 py-2 text-xs leading-5 text-muted-foreground">{inTeam ? "You have no sessions in this team yet" : "No chats yet"}</p> : null}
      </div>
    </ScrollArea>
    {picked.length ? <div role="toolbar" aria-label="Selected sessions" className="-mx-3 flex h-12 shrink-0 items-center gap-0.5 border-t border-sidebar-border bg-sidebar-accent/60 pr-1.5 pl-4 text-xs">
      <span className="min-w-0 flex-1 truncate">{picked.length} selected</span>
      {picked.length === 1 ? <Button type="button" variant="ghost" size="xs" className="h-9 px-1.5" onClick={() => { setNaming(picked[0]); setTicked([]); }}>Rename</Button> : null}
      <Button type="button" variant="ghost" size="xs" className="h-9 px-1.5" onClick={pinPicked}>{allPinned ? "Unpin" : "Pin"}</Button>
      <Button type="button" variant="ghost" size="xs" className="h-9 px-1.5 text-destructive hover:text-destructive" onClick={() => void deletePicked()}>Delete</Button>
      <Button type="button" variant="ghost" size="icon-xs" className="size-9 sm:size-7" aria-label="Clear selection" title="Clear selection" onClick={() => setTicked([])}><X aria-hidden="true" /></Button>
    </div> : note ? <div role="status" className="-mx-3 flex h-12 shrink-0 items-center border-t border-sidebar-border bg-sidebar-accent/60 pr-1.5 pl-4 text-xs">
      <span className="min-w-0 flex-1 truncate">{note.text}</span>
      {note.undo ? <Button type="button" variant="ghost" size="xs" className="h-9" onClick={note.undo}>Undo</Button> : null}
    </div> : null}
  </>;
}
