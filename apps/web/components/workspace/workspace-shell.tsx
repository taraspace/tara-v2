"use client";

import { useEffect, useState, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";

import { Sidebar, SidebarInset, SidebarProvider } from "@tara/ui/ui/sidebar";
import { WorkspaceSidebar } from "@/components/workspace/workspace-sidebar";
import { BACKDROP_OPTIONS, getAppearanceSnapshot, setStoredAppearance } from "@/lib/appearance";
import { useViewer } from "@/hooks/use-viewer";
import { useWorkspaceStore } from "@/stores/workspace-store";

/** Rendered once by the workspace layout, so moving between pages never remounts or closes the sidebar. */
export function WorkspaceShell({ sidebarOpen: openAtStart, children }: { sidebarOpen: boolean; children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const guest = useViewer().status === "guest";
  // Signed out, there is only the new-chat screen and booking links, and no sidebar to open.
  const allowed = !guest || pathname === "/chat" || pathname.startsWith("/book/") || pathname === "/inswarmgen" || pathname.startsWith("/inswarmgen/");
  const [sidebarOpen, setSidebarOpen] = useState(openAtStart);
  useEffect(() => {
    if (!allowed) router.replace("/chat");
  }, [allowed, router]);
  const startedChatId = useWorkspaceStore((state) => state.startedChatId);
  const setStartedChat = useWorkspaceStore((state) => state.setStartedChat);
  const startNewChat = useWorkspaceStore((state) => state.startNewChat);
  const refresh = useWorkspaceStore((state) => state.refresh);
  const busy = useWorkspaceStore((state) => state.sessions.some((session) => session.working && !session.asking));

  // Replies run on the server, so the list is read again while any is under way, and on coming back to the tab.
  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(() => void refresh(), 3000);
    return () => clearInterval(timer);
  }, [busy, refresh]);
  useEffect(() => {
    const onFocus = () => void refresh();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refresh]);

  const onNewScreen = pathname === "/chat";
  const activeId = /^\/chat\/([^/]+)/.exec(pathname)?.[1] ?? (onNewScreen ? startedChatId ?? undefined : undefined);
  useEffect(() => {
    if (!onNewScreen && startedChatId) setStartedChat(null);
  }, [onNewScreen, startedChatId, setStartedChat]);

  // Alt+B changes the chat backdrop to the next one, Alt+Shift+B to the one before; it turns Glass on if the surface is Solid.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!event.altKey || event.ctrlKey || event.metaKey || event.code !== "KeyB") return;
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, [contenteditable=true]")) return;
      event.preventDefault();
      const now = getAppearanceSnapshot();
      const at = BACKDROP_OPTIONS.findIndex((option) => option.id === now.backdrop);
      const next = BACKDROP_OPTIONS[(at + (event.shiftKey ? -1 : 1) + BACKDROP_OPTIONS.length) % BACKDROP_OPTIONS.length];
      setStoredAppearance({ ...now, backdrop: next.id, surface: now.surface === "solid" ? "glass" : now.surface });
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // Ctrl/Cmd+Shift+O starts a new session from anywhere in the workspace.
  useEffect(() => {
    if (guest) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || !event.shiftKey || event.key.toLowerCase() !== "o") return;
      event.preventDefault();
      startNewChat();
      if (window.location.pathname !== "/chat") router.push("/chat");
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [guest, router, startNewChat]);

  return <SidebarProvider open={!guest && sidebarOpen} onOpenChange={setSidebarOpen} className="h-dvh min-h-0 overflow-hidden bg-background text-foreground">
    {/* A column of its own, like shadcn: opening it moves the chat and Orbit over, nothing is covered. */}
    {guest ? null : <Sidebar variant="sidebar" collapsible="offcanvas" className="border-sidebar-border bg-sidebar">
      <WorkspaceSidebar
        activeId={activeId}
        showNewChat={!onNewScreen || Boolean(startedChatId)}
        onDeleted={(id) => { if (id === activeId) { startNewChat(); router.push("/chat"); } }}
      />
    </Sidebar>}
    <SidebarInset className="min-h-0 min-w-0">
      {allowed ? children : null}
    </SidebarInset>
  </SidebarProvider>;
}
