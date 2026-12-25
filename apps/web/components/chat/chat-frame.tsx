"use client";

import { useEffect, useLayoutEffect, useState, type ReactNode } from "react";

import { AnnouncementBar } from "@/components/chat/announcement-bar";
import { OrbitPlaceholder } from "@/components/panel/orbit-placeholder";
import { RightPanel } from "@/components/panel/right-panel";
import { isWide, usePanelStore } from "@/stores/panel-store";
import { useTeamStore } from "@/stores/team-store";

/**
 * The chat and Orbit beside it, shared by `/chat` and every `/chat/{id}`. Orbit lives here, not in the page, so
 * moving between sessions keeps its open apps alive (a drawing, a shell, a note being written) instead of
 * building them again; only the view each session had open changes.
 */
export function ChatFrame({ children }: { children: ReactNode }) {
  const ready = usePanelStore((state) => state.ready);
  const init = usePanelStore((state) => state.init);
  const say = usePanelStore((state) => state.say);
  // Chat hidden so an app (a game) has the whole width. Kept mounted: a reply goes on while it is out of sight.
  const [focus, setFocus] = useState(false);
  const open = usePanelStore((state) => state.open);
  const inTeam = useTeamStore((state) => state.place !== null);
  const focused = focus && open;
  useLayoutEffect(() => init(isWide()), [init]);
  // After first paint so the boot gate above only stills the reload frame.
  useEffect(() => { document.documentElement.setAttribute("data-booted", ""); }, []);
  return <div data-slot="chat-frame" className="relative flex min-h-0 flex-1 overflow-hidden">
    <div data-slot="chat-column" className={`min-w-0 flex-1 flex-col overflow-hidden ${focused ? "hidden lg:hidden" : "flex"}`}><AnnouncementBar />{children}</div>
    {/* The person's apps stay alive while a team is shown, out of sight and out of reach. */}
    {ready ? <div data-slot="orbit-keep" className={inTeam ? "hidden" : "contents"}><RightPanel onText={say} focus={focused} onFocus={setFocus} /></div> : <OrbitPlaceholder />}
    {ready && inTeam ? <RightPanel team onText={say} focus={focused} onFocus={setFocus} /> : null}
  </div>;
}
