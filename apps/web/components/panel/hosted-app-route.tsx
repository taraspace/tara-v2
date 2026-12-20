"use client";

import { useEffect } from "react";

import { NewChat } from "@/components/chat/new-chat";
import type { HostedAppId } from "@/lib/orbit/hosted";
import { isWide, usePanelStore } from "@/stores/panel-store";

/**
 * The page behind `/inswarmgen` and `/inswarmgen/...`: the ordinary workspace — Tara chat on one side, Orbit on the
 * other — with the hosted app's tab open. The URL only says which app and where inside it; the chat beside it is a
 * new session until the person sends something, and then it is an ordinary `/chat/{id}`.
 */
export function HostedAppRoute({ app, path }: { app: HostedAppId; path: string[] }) {
  const launch = usePanelStore((state) => state.launch);
  const setOpen = usePanelStore((state) => state.setOpen);
  const setHostedPath = usePanelStore((state) => state.setHostedPath);
  const inside = path.join("/");

  useEffect(() => {
    launch(app);
    setHostedPath(app, inside);
    setOpen(true, isWide());
  }, [app, inside, launch, setHostedPath, setOpen]);

  return <NewChat />;
}
