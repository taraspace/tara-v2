"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback } from "react";
import { ChevronRight, Lock, Network, PanelLeft, SquarePen } from "lucide-react";

import { TaraLogo } from "@tara/ui/brand/tara-logo";
import { Button } from "@tara/ui/ui/button";
import { SidebarContent, SidebarFooter, SidebarHeader, SidebarMenu, SidebarMenuButton, SidebarMenuItem, useSidebar } from "@tara/ui/ui/sidebar";
import { CommandBox } from "@/components/workspace/command-box";
import { FellowList } from "@/components/workspace/fellow-list";
import { SessionList } from "@/components/workspace/session-list";
import { TeamSwitcher, WaitingButton } from "@/components/teams/team-switcher";
import { isWide, usePanelStore } from "@/stores/panel-store";
import { useTeamStore } from "@/stores/team-store";
import { chatLinkClick } from "@/lib/chat/go";
import { useWorkspaceStore } from "@/stores/workspace-store";
import { UserAvatar } from "@tara/ui/ui/user-avatar";
import { openSettings } from "@/lib/settings-address";

export function WorkspaceSidebar({ activeId, showNewChat, onDeleted }: {
  activeId?: string;
  showNewChat: boolean;
  onDeleted: (id: string) => void;
}) {
  const sidebar = useSidebar();
  const viewer = useWorkspaceStore((state) => state.viewer);
  const router = useRouter();
  const startNewChat = useWorkspaceStore((state) => state.startNewChat);
  const teamsOpen = useTeamStore((state) => state.open);
  const place = useTeamStore((state) => state.place);
  const signedIn = viewer.status === "user";
  const name = (viewer.status === "user" && viewer.user.name.trim()) || "Account";
  /** Switching pages keeps the desktop sidebar open; only the mobile sheet gets out of the way. */
  const { setOpenMobile } = sidebar;
  const navigate = useCallback(() => setOpenMobile(false), [setOpenMobile]);

  const openBrain = () => {
    const panel = usePanelStore.getState();
    if (place) useTeamStore.getState().launch("brain");
    else panel.launch("brain");
    panel.setOpen(true, isWide());
    navigate();
  };

  return <section aria-label="Sidebar" className="contents" data-team-colour={place?.colour}>
    <SidebarHeader className="h-12 shrink-0 flex-row items-center justify-start gap-0.5 py-0 pr-1.5 pl-4">
      <TaraLogo showWordmark={false} markClassName="size-6" />
      {signedIn && teamsOpen ? <TeamSwitcher name={name} onNavigate={navigate} /> : null}
      <div className="ml-auto flex shrink-0 items-center">
        {signedIn ? <Button type="button" variant="ghost" size="icon-sm" className="size-9 rounded-lg sm:size-8" aria-label="Brain" title="Brain: your chats and what Tara did in them, as a map" onClick={openBrain}><Network className="size-4 text-accent" aria-hidden="true" /></Button> : null}
        <Button type="button" variant="ghost" size="icon-sm" className="size-9 rounded-lg text-muted-foreground hover:text-foreground sm:size-8" aria-label="Close sidebar" title="Close sidebar" onClick={() => { sidebar.setOpen(false); sidebar.setOpenMobile(false); }}>
          <PanelLeft className="size-4" aria-hidden="true" />
        </Button>
      </div>
    </SidebarHeader>
    <SidebarContent className="gap-0 px-3 py-0">
      <nav aria-label="Sessions" className="flex min-h-0 flex-1 flex-col">
        {signedIn ? <CommandBox onNavigate={navigate}>
        {/* Named and always here, so no other plus is taken for it. */}
        <Button nativeButton={false} render={<Link href="/chat" aria-current={showNewChat ? undefined : "page"} onClick={(event) => { startNewChat(); navigate(); chatLinkClick(event, router); }} />} variant="ghost" size="sm" title="New chat (Ctrl/Cmd+Shift+O)" className="group/new mt-1.5 mb-0.5 h-10 w-full shrink-0 justify-start gap-2 rounded-lg px-2 text-sm font-medium hover:bg-sidebar-accent aria-[current=page]:bg-sidebar-accent/60 sm:h-9">
          <SquarePen className="size-4 transition-transform duration-300 group-hover/new:scale-110 group-hover/new:-rotate-12" aria-hidden="true" />New chat
        </Button>
          <SessionList key={place?.id ?? "personal"} activeId={activeId} onNavigate={navigate} onDeleted={onDeleted}>
            {/* Fellows are the person's own; a team has none yet. */}
            <FellowList team={place ?? undefined} activeId={activeId} onNavigate={navigate} onDeleted={onDeleted} />
            {place ? <p className="flex items-center gap-1.5 px-2 pt-2 pb-1 text-xs text-muted-foreground"><Lock className="size-3.5" aria-hidden="true" />My sessions</p> : null}
          </SessionList>
        </CommandBox> : null}
      </nav>
    </SidebarContent>
    {signedIn ? <SidebarFooter className="border-t border-sidebar-border px-3 py-1.5">
      {teamsOpen ? <WaitingButton onNavigate={navigate} /> : null}
      <SidebarMenu>
        <SidebarMenuItem><SidebarMenuButton className="h-10 gap-2 rounded-lg px-3 py-1 sm:h-9" aria-label={`${name} profile`} render={<a href="?settings=account" onClick={(event) => {
          // A click with a key held opens a new tab, as any link does.
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          openSettings("account");
          navigate();
        }} />} tooltip={name}>
          <UserAvatar name={name} image={viewer.status === "user" ? viewer.user.image : null} className="size-6 text-xs" />
          <span className="min-w-0 flex-1 truncate text-left text-sm font-medium">{name}</span>
          <ChevronRight className="ml-auto size-4 text-muted-foreground" aria-hidden="true" />
        </SidebarMenuButton></SidebarMenuItem>
      </SidebarMenu>
    </SidebarFooter> : null}
  </section>;
}
