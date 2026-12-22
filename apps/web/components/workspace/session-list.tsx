"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import type { ChatSummary } from "@tara/sdk";
import { EllipsisVertical, LoaderCircle } from "lucide-react";

import { Button } from "@tara/ui/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@tara/ui/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@tara/ui/ui/dropdown-menu";
import { Input } from "@tara/ui/ui/input";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "@tara/ui/ui/sidebar";
import { useWorkspaceStore } from "@/stores/workspace-store";

/** The sessions, newest first, with rename and delete. */
export function SessionList({ activeId, onNavigate, onDeleted }: { activeId?: string; onNavigate: () => void; onDeleted: (id: string) => void }) {
  const sessions = useWorkspaceStore((state) => state.sessions);
  const sessionsLoaded = useWorkspaceStore((state) => state.sessionsLoaded);
  const rename = useWorkspaceStore((state) => state.rename);
  const remove = useWorkspaceStore((state) => state.remove);
  const prefetch = useWorkspaceStore((state) => state.prefetch);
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
    <SidebarMenu>{sessions.map((session) => <SidebarMenuItem key={session.id} data-active={activeId === session.id} className="group/row flex flex-wrap items-center rounded-lg hover:bg-sidebar-accent/60 data-[active=true]:bg-sidebar-accent">
      <SidebarMenuButton className="h-10 min-w-0 flex-1 rounded-lg bg-transparent px-2 hover:bg-transparent active:bg-transparent data-[active=true]:bg-transparent text-sm sm:h-7 sm:text-[13px]" render={<Link href={`/chat/${session.id}`} onClick={onNavigate} onPointerEnter={() => prefetch(session.id)} onPointerDown={() => prefetch(session.id)} onFocus={() => prefetch(session.id)} aria-current={activeId === session.id ? "page" : undefined} />}>
        <span className="min-w-0 flex-1 truncate" title={session.title}>{session.title}</span>
        {session.asking ? <span className="size-2 shrink-0 rounded-full bg-accent" role="img" aria-label="Needs your answer" title="Needs your answer" /> : session.working ? <LoaderCircle className="ml-auto size-3.5 shrink-0 animate-spin text-accent" aria-label="Tara is working" /> : null}
      </SidebarMenuButton>
      <DropdownMenu>
        <DropdownMenuTrigger render={<button type="button" aria-label={`More options for ${session.title}`} className={`mr-0.5 grid size-10 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-sidebar-accent focus-visible:outline-2 focus-visible:outline-ring data-[popup-open]:opacity-100! sm:size-6 ${activeId === session.id ? "" : "[@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover/row:opacity-100 [@media(hover:hover)]:group-focus-within/row:opacity-100"}`} />}>
          <EllipsisVertical className="size-3.5" aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem className="min-h-10 sm:min-h-8 sm:text-xs" onClick={() => { setName(session.title); setRenaming(session); }}>Rename</DropdownMenuItem>
          <DropdownMenuItem className="min-h-10 sm:min-h-8 sm:text-xs" onClick={() => setDeleting(session)}>Delete</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </SidebarMenuItem>)}</SidebarMenu>
    {sessions.length === 0 && !sessionsLoaded ? <div role="status" aria-label="Loading conversations" className="space-y-1 px-0.5 py-1">
      {["w-3/4", "w-full", "w-2/3", "w-5/6", "w-3/5", "w-4/5"].map((width, index) => <div key={index} className={`h-10 animate-pulse rounded-lg bg-sidebar-accent/50 sm:h-7 ${width}`} />)}
    </div> : null}
    {sessions.length === 0 && sessionsLoaded ? <p className="px-2 py-2 text-xs leading-5 text-muted-foreground">Your conversations will appear here.</p> : null}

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
