"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useState, type KeyboardEvent } from "react";
import type { ChatSummary } from "@tara/sdk";
import { MessageSquare, Search } from "lucide-react";

import { Button } from "@tara/ui/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@tara/ui/ui/dialog";
import { Input } from "@tara/ui/ui/input";
import { chatClient } from "@/lib/chat/client";
import { chatLinkClick, goToChat } from "@/lib/chat/go";
import { useTeamStore } from "@/stores/team-store";
import { ScrollArea } from "@tara/ui/ui/scroll-area";

export function SearchDialog({ onNavigate }: { onNavigate: () => void }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<{ query: string; team?: string; chats: ChatSummary[] }>({ query: "", chats: [] });
  // Index of the highlighted result, -1 when none is highlighted yet.
  const [active, setActive] = useState(-1);
  const router = useRouter();
  const listId = useId();
  const asked = query.trim();
  // Only the sessions of the place the person is in; what was found elsewhere is not shown.
  const team = useTeamStore((state) => state.place?.id);
  const results = asked && found.team === team ? found.chats : [];
  const current = results.length === 0 ? -1 : Math.min(active, results.length - 1);

  // The server searches titles and messages, a moment after typing pauses.
  useEffect(() => {
    if (!open || !asked) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      chatClient.list(asked, controller.signal, team).then((chats) => setFound({ query: asked, team, chats }), () => {});
    }, 200);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [open, asked, team]);

  // Keep the highlighted result in view while the arrow keys move it.
  useEffect(() => {
    if (current < 0) return;
    document.getElementById(`${listId}-${current}`)?.scrollIntoView({ block: "nearest" });
  }, [current, listId]);

  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLocaleLowerCase() !== "k") return;
      event.preventDefault();
      setOpen(true);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const closeSearch = () => {
    setOpen(false);
    setQuery("");
    setActive(-1);
    setFound({ query: "", chats: [] });
  };

  const openChat = (id: string) => {
    closeSearch();
    onNavigate();
    goToChat(`/chat/${id}`, router);
  };

  const onInputKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (results.length === 0) return;
      event.preventDefault();
      setActive(event.key === "ArrowDown" ? Math.min(current + 1, results.length - 1) : Math.max(current - 1, 0));
      return;
    }
    if (event.key === "Enter" && !event.nativeEvent.isComposing) {
      const target = results[current >= 0 ? current : 0];
      if (!target) return;
      event.preventDefault();
      openChat(target.id);
    }
  };

  return <>
    <Button type="button" variant="ghost" size="icon-sm" className="rounded-lg [&_svg]:size-3.5" aria-label="Search" title="Search (Ctrl/Cmd+K)" onClick={() => setOpen(true)}>
      <Search className="size-3.5" aria-hidden="true" />
    </Button>
    <Dialog open={open} onOpenChange={(next) => {
      setOpen(next);
      // A closed search starts empty the next time, so an old query never greets the person.
      if (!next) { setQuery(""); setActive(-1); setFound({ query: "", chats: [] }); }
    }}>
      <DialogContent className="top-[12vh] max-h-[76vh] translate-y-0 flex-col gap-0 overflow-hidden p-0 flex">
        <DialogHeader className="sr-only"><DialogTitle>Search your sessions</DialogTitle><DialogDescription>Search your session history.</DialogDescription></DialogHeader>
        <div className="flex items-center gap-2 border-b border-border pl-4 pr-12">
          <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <Input
            type="search"
            role="combobox"
            aria-label="Search your sessions"
            aria-autocomplete="list"
            aria-expanded={results.length > 0}
            aria-controls={listId}
            aria-activedescendant={current >= 0 ? `${listId}-${current}` : undefined}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(-1);
            }}
            onKeyDown={onInputKeyDown}
            placeholder="Search session history…"
            autoComplete="off"
            autoFocus
            className="h-12 border-0 px-0 shadow-none focus-visible:ring-0"
          />
        </div>
        <ScrollArea className="min-h-52">
        {results.length > 0 ? <ul id={listId} role="listbox" aria-label="Sessions" className="space-y-1 p-2">
          {results.map((session, index) => <li key={session.id} role="presentation">
            <Link id={`${listId}-${index}`} role="option" aria-selected={index === current} href={`/chat/${session.id}`} onClick={(event) => { closeSearch(); onNavigate(); chatLinkClick(event, router); }} onMouseMove={() => setActive(index)} className={`flex min-h-12 items-center gap-3 rounded-md px-2 text-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring${index === current ? " bg-muted" : ""}`}>
              <MessageSquare className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" /><span className="truncate font-medium">{session.title}</span>
            </Link>
          </li>)}
        </ul> : null}
        <p aria-live="polite" className={results.length === 0 ? "px-6 py-16 text-center text-sm text-muted-foreground" : "sr-only"}>{results.length === 0 ? (!asked ? "Find past conversations." : found.query === asked ? `No matches for “${asked}”` : "Searching…") : ""}</p>
        </ScrollArea>
      </DialogContent>
    </Dialog>
  </>;
}
