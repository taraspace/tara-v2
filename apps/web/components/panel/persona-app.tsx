"use client";

import { ExternalLink, RefreshCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { AppBar } from "@/components/panel/app-bar";

/** Where the Persona editor (packages/persona) is served. It is its own page on its own origin; unset means not set up. */
export const PERSONA_URL = process.env.NEXT_PUBLIC_PERSONA_URL ?? "";

const BODIES = [["tara", "Tara body"], ["epic", "MetaHuman"]] as const;
type Body = (typeof BODIES)[number][0];

function editorUrl(body: Body) {
  const url = new URL("editor.html", PERSONA_URL);
  url.searchParams.set("engine", body);
  return url.href;
}

/** The Persona character editor in Orbit, adapted from Humanoit by Avetis Zakharyan (MIT). */
export function PersonaApp({ bar }: { bar: HTMLElement | null }) {
  const [round, setRound] = useState(0);
  // `body` is what the frame was opened with; `shown` follows the switch inside the editor without reloading it.
  const [body, setBody] = useState<Body>("tara");
  const [shown, setShown] = useState<string>("tara");
  const frame = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    const listen = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow || event.origin !== new URL(PERSONA_URL).origin) return;
      if (event.data?.type === "persona-engine") setShown(String(event.data.engine));
    };
    window.addEventListener("message", listen);
    return () => window.removeEventListener("message", listen);
  }, []);
  const choose = (next: Body) => { setBody(next); setShown(next); setRound((value) => value + 1); };
  return <section aria-label="Persona" className="flex min-h-0 flex-1 flex-col">
    <AppBar
      slot={bar}
      crumbs={[{ label: "Persona" }]}
      views={PERSONA_URL ? { value: shown as Body, options: BODIES, onChange: choose } : undefined}
      menu={PERSONA_URL ? [
        { label: "Reload", icon: RefreshCw, onSelect: () => setRound((value) => value + 1) },
        { label: "Open in a new tab", icon: ExternalLink, onSelect: () => window.open(editorUrl(body), "_blank", "noopener,noreferrer") },
      ] : []}
    />
    {PERSONA_URL
      ? <iframe key={round} ref={frame} src={editorUrl(body)} title="Persona editor" allow="fullscreen; clipboard-write" className="min-h-0 w-full flex-1 border-0" />
      : <p className="p-4 text-sm text-muted-foreground">Persona is not set up on this server yet.</p>}
  </section>;
}
