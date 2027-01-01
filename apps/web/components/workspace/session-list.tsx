"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { memo, useCallback, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import type { ChatSummary } from "@tara/sdk";
import { EllipsisVertical, LoaderCircle } from "lucide-react";

import { Button } from "@tara/ui/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@tara/ui/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem } from "@tara/ui/ui/dropdown-menu";
import { Input } from "@tara/ui/ui/input";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "@tara/ui/ui/sidebar";
import { chatLinkClick } from "@/lib/chat/go";
import { orbitSync } from "@/lib/orbit/sync";
import { stepTo } from "@/lib/roving";
import { useTeamStore } from "@/stores/team-store";
import { useWorkspaceStore } from "@/stores/workspace-store";

type RowProps = {
  session: ChatSummary;
  active: boolean;
  /** Its menu is open. */
  menuOpen: boolean;
  /** The one row Tab stops at; the arrow keys reach the others. */
  tabStop: boolean;
  onReach: (id: string) => void;
  onNavigate: () => void;
  onMenu: (session: ChatSummary, button: HTMLButtonElement) => void;
};

/** One session. Drawn again only when it changes: the list is read every few seconds while Tara works. */
const SessionRow = memo(function SessionRow({ session, active, menuOpen, tabStop, onReach, onNavigate, onMenu }: RowProps) {
  const router = useRouter();
  const readChat = useWorkspaceStore((state) => state.prefetch);
  // The words and the apps beside them, read while the pointer is on its way.
  const prefetch = (id: string) => { readChat(id); if (!active && !useTeamStore.getState().place) void orbitSync.prefetch(id); };
  const tabIndex = tabStop ? 0 : -1;
  return <SidebarMenuItem data-active={active} onFocus={() => onReach(session.id)} className="group/row flex flex-wrap items-center rounded-lg hover:bg-sidebar-accent/60 data-[active=true]:bg-sidebar-accent">
    <SidebarMenuButton className="h-10 min-w-0 flex-1 rounded-lg bg-transparent px-2 hover:bg-transparent active:bg-transparent data-[active=true]:bg-transparent text-sm sm:h-7 sm:text-[13px]" render={<Link data-session-link tabIndex={tabIndex} prefetch={false} href={`/chat/${session.id}`} onClick={(event) => { onNavigate(); chatLinkClick(event, router); }} onPointerEnter={() => prefetch(session.id)} onPointerDown={() => prefetch(session.id)} onFocus={() => prefetch(session.id)} aria-current={active ? "page" : undefined} />}>
      {/* Quiet until it is the open one, so the open one stands out. */}
      <span className={`min-w-0 flex-1 truncate ${menuOpen ? "text-sidebar-foreground" : "text-muted-foreground transition-colors group-hover/row:text-sidebar-foreground group-focus-within/row:text-sidebar-foreground group-data-[active=true]/row:text-sidebar-foreground"}`} title={session.title}>{session.title}</span>
      {session.asking ? <span className="size-2 shrink-0 rounded-full bg-accent" role="img" aria-label="Needs your answer" title="Needs your answer" /> : session.working ? <LoaderCircle className="ml-auto size-3.5 shrink-0 animate-spin text-accent" aria-label="Tara is working" /> : null}
    </SidebarMenuButton>
    <button type="button" tabIndex={tabIndex} aria-label={`More options for ${session.title}`} aria-haspopup="menu" aria-expanded={menuOpen} onClick={(event) => onMenu(session, event.currentTarget)} className={`mr-0.5 grid size-10 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-sidebar-accent focus-visible:outline-2 focus-visible:outline-ring sm:size-6 ${active || menuOpen ? "" : "[@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover/row:opacity-100 [@media(hover:hover)]:group-focus-within/row:opacity-100"}`}>
      <EllipsisVertical className="size-3.5" aria-hidden="true" />
    </button>
  </SidebarMenuItem>;
});

/** The sessions, newest first, with rename and delete. */
export function SessionList({ activeId, onNavigate, onDeleted }: { activeId?: string; onNavigate: () => void; onDeleted: (id: string) => void }) {
  const sessions = useWorkspaceStore((state) => state.sessions);
  const sessionsLoaded = useWorkspaceStore((state) => state.sessionsLoaded);
  const rename = useWorkspaceStore((state) => state.rename);
  const remove = useWorkspaceStore((state) => state.remove);
  // One menu for the whole list, opened beside the row it is for: a menu in every row was most of the list's cost.
  const [menu, setMenu] = useState<{ session: ChatSummary; button: HTMLButtonElement } | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  // Where the keyboard goes when the menu closes: back to its button, or nowhere when a dialog takes over.
  const backTo = useRef<HTMLButtonElement | null>(null);
  const openMenu = useCallback((session: ChatSummary, button: HTMLButtonElement) => {
    backTo.current = button;
    setMenu({ session, button });
    setMenuOpen(true);
  }, []);
  // Tab stops at one session (the last one reached, else the open one, else the newest) and the arrows move through the rest.
  const [reached, setReached] = useState<string | null>(null);
  const stop = [reached, activeId].find((id) => id && sessions.some((session) => session.id === id)) ?? sessions[0]?.id;
  const onArrows = (event: KeyboardEvent<HTMLElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const links = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-session-link]")];
    const row = (event.target as HTMLElement).closest("li");
    const next = stepTo(event.key, links.findIndex((link) => row?.contains(link)), links.length, "vertical");
    if (next === null) return;
    event.preventDefault();
    links[next].focus();
  };
  const [renaming, setRenaming] = useState<ChatSummary | null>(null);
  const [deleting, setDeleting] = useState<ChatSummary | null>(null);
  const [name, setName] = useState("");

  const saveName = (event: FormEvent) => {
    event.preventDefault();
    if (!renaming || !name.trim()) return;
    void rename(renaming.id, name);
    setRenaming(null);
  };

  return <>
    <SidebarMenu onKeyDown={onArrows}>{sessions.map((session) => <SessionRow key={session.id} session={session} active={activeId === session.id} menuOpen={menuOpen && menu?.session.id === session.id} tabStop={session.id === stop} onReach={setReached} onNavigate={onNavigate} onMenu={openMenu} />)}</SidebarMenu>
    <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
      <DropdownMenuContent align="end" anchor={menu?.button} finalFocus={() => backTo.current ?? false}>
        <DropdownMenuItem className="min-h-10 sm:min-h-8 sm:text-xs" onClick={() => { if (!menu) return; backTo.current = null; setName(menu.session.title); setRenaming(menu.session); }}>Rename</DropdownMenuItem>
        <DropdownMenuItem className="min-h-10 sm:min-h-8 sm:text-xs" onClick={() => { if (!menu) return; backTo.current = null; setDeleting(menu.session); }}>Delete</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
    {sessions.length === 0 && !sessionsLoaded ? <div role="status" aria-label="Loading conversations" className="space-y-1 px-0.5 py-1">
      {["w-3/4", "w-full", "w-2/3", "w-5/6", "w-3/5", "w-4/5"].map((width, index) => <div key={index} className={`h-10 animate-pulse rounded-lg bg-sidebar-accent/50 sm:h-7 ${width}`} />)}
    </div> : null}
    {sessions.length === 0 && sessionsLoaded ? <p className="px-2 py-2 text-xs leading-5 text-muted-foreground">No chats yet</p> : null}

    <Dialog open={renaming !== null} onOpenChange={(open) => { if (!open) setRenaming(null); }}>
      <DialogContent className="max-w-sm">
        <DialogHeader><DialogTitle>Rename session</DialogTitle></DialogHeader>
        <form onSubmit={saveName} className="space-y-4">
          <Input autoFocus aria-label="Session title" maxLength={160} value={name} onChange={(event) => setName(event.target.value)} />
          <DialogFooter><Button type="submit" variant="accent" disabled={!name.trim()}>Save name</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>

    <Dialog open={deleting !== null} onOpenChange={(open) => { if (!open) setDeleting(null); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Delete this session?</DialogTitle>
          <DialogDescription>“{deleting?.title}” leaves your sessions, and anything still running in it stops.</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => setDeleting(null)}>Cancel</Button>
          <Button type="button" variant="destructive" onClick={() => { if (!deleting) return; void remove(deleting.id); onDeleted(deleting.id); setDeleting(null); }}>Delete session</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </>;
}
