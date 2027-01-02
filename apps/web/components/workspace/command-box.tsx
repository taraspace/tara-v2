"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { ChatSummary } from "@tara/sdk";
import { Search } from "lucide-react";

import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { useSidebar } from "@tara/ui/ui/sidebar";
import { chatClient } from "@/lib/chat/client";
import { goToChat } from "@/lib/chat/go";
import { APP_IDS, ORBIT_APPS, searchApps, TEAM_APPS, type AppId } from "@/lib/orbit/apps";
import { isWide, usePanelStore } from "@/stores/panel-store";
import { useTeamStore } from "@/stores/team-store";
import { useWorkspaceStore } from "@/stores/workspace-store";

type Result = { key: string; title: string; kind: string; run: () => void };
const NOTHING: { query: string; team?: string; chats: ChatSummary[] } = { query: "", chats: [] };

/** One box that finds a session, opens an app, or asks Tara in a new one. `children` is what stands under it while it is empty. */
export function CommandBox({ onNavigate, children }: { onNavigate: () => void; children: ReactNode }) {
  const router = useRouter();
  const { isMobile, setOpen, setOpenMobile } = useSidebar();
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState(NOTHING);
  const [active, setActive] = useState(0);
  const [problem, setProblem] = useState("");
  const sessions = useWorkspaceStore((state) => state.sessions);
  const team = useTeamStore((state) => state.place?.id);
  const asked = query.trim();

  // The server looks in titles and messages, a moment after typing pauses.
  useEffect(() => {
    if (!asked) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      // One that cannot be searched still lets the person ask Tara.
      chatClient.list(asked, controller.signal, team).then((chats) => setFound({ query: asked, team, chats }), () => { if (!controller.signal.aborted) setFound({ query: asked, team, chats: [] }); });
    }, 200);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [asked, team]);

  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey || event.key.toLowerCase() !== "k") return;
      event.preventDefault();
      (isMobile ? setOpenMobile : setOpen)(true);
      // A closed sidebar cannot take the focus until it is drawn open.
      requestAnimationFrame(() => requestAnimationFrame(() => input.current?.focus()));
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isMobile, setOpen, setOpenMobile]);

  const clear = () => { setQuery(""); setActive(0); setProblem(""); setFound(NOTHING); };
  const leave = () => { clear(); if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); };
  const openChat = (id: string) => { leave(); onNavigate(); goToChat(`/chat/${id}`, router); };
  const openApp = (app: AppId) => {
    leave();
    if (team) useTeamStore.getState().launch(app);
    else usePanelStore.getState().launch(app);
    usePanelStore.getState().setOpen(true, isWide());
    onNavigate();
  };
  const ask = () => {
    const words = asked;
    leave();
    onNavigate();
    const { id, sent } = useWorkspaceStore.getState().send(null, words);
    goToChat(`/chat/${id}`, router);
    void sent.then((failure) => {
      if (!failure) return;
      // The chat was never made. The words come back here, and the person is not left on an empty page.
      setQuery(words);
      setProblem(failure);
      if (window.location.pathname === `/chat/${id}`) goToChat("/chat", router);
    });
  };

  const low = asked.toLowerCase();
  const settled = found.query === asked && found.team === team;
  const named = (session: ChatSummary) => session.title.toLowerCase().includes(low);
  const loaded = asked ? sessions.filter(named) : [];
  const others = settled ? found.chats.filter((chat) => !loaded.some((session) => session.id === chat.id)) : [];
  // The sidebar holds only its newest pages, so an older session called that comes from the server.
  const here = [...loaded, ...others.filter(named)];
  const more = others.filter((chat) => !named(chat));
  const apps = asked ? searchApps(asked, team ? TEAM_APPS : APP_IDS).filter((app) => ORBIT_APPS[app].name.toLowerCase().includes(low)) : [];
  const results: Result[] = asked ? [
    ...here.slice(0, 6).map((session) => ({ key: session.id, title: session.title, kind: "Session", run: () => openChat(session.id) })),
    ...apps.slice(0, 4).map((app) => ({ key: app, title: ORBIT_APPS[app].name, kind: "App", run: () => openApp(app) })),
    // Said only in its messages, so after what is called that.
    ...more.slice(0, 6).map((session) => ({ key: session.id, title: session.title, kind: "In messages", run: () => openChat(session.id) })),
    { key: "ask", title: asked, kind: "Ask Tara", run: ask },
  ] : [];
  // Asking costs credit, so Enter does not ask while sessions are still being looked through.
  const waiting = results.length === 1 && !settled;
  const current = waiting ? -1 : Math.min(active, results.length - 1);

  useEffect(() => {
    if (current >= 0) document.getElementById(`${listId}-${current}`)?.scrollIntoView({ block: "nearest" });
  }, [current, listId]);

  const onKeys = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (!results.length) return;
      event.preventDefault();
      setActive(event.key === "ArrowDown" ? Math.min(current + 1, results.length - 1) : Math.max(current - 1, 0));
    } else if (event.key === "Enter") {
      event.preventDefault();
      results[current]?.run();
    } else if (event.key === "Escape" && query) {
      event.preventDefault();
      event.stopPropagation();
      clear();
    }
  };

  return <>
    <label className="flex h-10 shrink-0 items-center gap-2 rounded-lg bg-sidebar-accent/40 px-2 text-muted-foreground transition-colors duration-150 focus-within:ring-2 focus-within:ring-ring focus-within:ring-inset hover:bg-sidebar-accent/60 sm:h-9">
      <Search className="size-4 shrink-0" aria-hidden="true" />
      <input
        ref={input}
        type="text"
        role="combobox"
        aria-label="Ask, find or open"
        aria-autocomplete="list"
        aria-expanded={results.length > 0}
        aria-controls={listId}
        aria-activedescendant={current >= 0 ? `${listId}-${current}` : undefined}
        placeholder="Ask, find or open"
        autoComplete="off"
        enterKeyHint="go"
        value={query}
        onChange={(event) => { setQuery(event.target.value); setActive(0); setProblem(""); }}
        onKeyDown={onKeys}
        className="h-full min-w-0 flex-1 bg-transparent text-base text-sidebar-foreground outline-none placeholder:text-muted-foreground sm:text-[13px]"
      />
      <kbd className="hidden shrink-0 font-mono text-[11px] lg:block">Ctrl K</kbd>
    </label>
    {problem ? <p role="alert" className="px-2 pt-2 text-xs text-destructive">{problem}</p> : null}
    {asked ? <ScrollArea className="-mx-3 min-h-0 flex-1" viewportProps={{ className: "px-3 py-2" }}>
      <ul id={listId} role="listbox" aria-label="Results">{results.map((result, index) => <li
        key={result.key}
        id={`${listId}-${index}`}
        role="option"
        aria-selected={index === current}
        onMouseMove={() => setActive(index)}
        onClick={result.run}
        className={`flex min-h-10 cursor-pointer items-center gap-2 rounded-lg px-2 text-sm sm:min-h-9 sm:text-[13px] ${index === current ? "bg-sidebar-accent" : ""}`}
      >
        <span className="min-w-0 flex-1 truncate" title={result.title}>{result.title}</span>
        <span className="shrink-0 text-xs text-muted-foreground">{result.kind}</span>
      </li>)}</ul>
      <p aria-live="polite" className="sr-only">{settled ? `${results.length - 1} found` : "Searching"}</p>
    </ScrollArea> : children}
  </>;
}
