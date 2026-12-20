"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ExternalLink, LoaderCircle, RefreshCw } from "lucide-react";

import { AppBar, type AppAction } from "@/components/panel/app-bar";
import { appsClient } from "@/lib/orbit/apps-client";
import { HOSTED_APPS, hostedFrameSrc, safeExternalUrl, type HostedAppId, type HostedMessage, type OrbitCommand } from "@/lib/orbit/hosted";
import { usePanelStore } from "@/stores/panel-store";

/** How long the frame may take before Orbit offers a reload, and how long after `load` it is shown without a hello. */
const SLOW_MS = 8000;
const QUIET_MS = 1500;

/**
 * A hosted Orbit app in a sandboxed frame: its own origin, its own sign-in, its own database. Orbit talks to it only
 * through the small postMessage bridge in `lib/orbit/hosted.ts`, checking `event.origin` and the frame's window on
 * everything that comes in. The frame stays mounted while the tab is hidden, so switching apps or sessions does not
 * reload it.
 */
export function HostedAppFrame({ app, bar, onText }: { app: HostedAppId; bar: HTMLElement | null; onText: (text: string) => void }) {
  const def = HOSTED_APPS[app];
  const frame = useRef<HTMLIFrameElement>(null);
  const path = usePanelStore((state) => state.hostedPath);
  const [nonce, setNonce] = useState(0);
  // Where the frame was first opened: later path changes are told to the app, not reloaded into it.
  const [initialPath] = useState(() => path);
  const [src] = useState(() => hostedFrameSrc(app, path));
  const [up, setUp] = useState(false);
  const [slow, setSlow] = useState(false);
  const quiet = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const post = useCallback((message: OrbitCommand) => {
    frame.current?.contentWindow?.postMessage({ source: "tara-orbit", ...message }, def.origin);
  }, [def.origin]);

  /** Say hello and the theme, and tell the app where Orbit wants it if the URL named a path. */
  const greet = useCallback(() => {
    const dark = typeof document !== "undefined" && document.documentElement.classList.contains("dark");
    post({ type: "orbit:init", app, theme: dark ? "dark" : "light" });
    if (path !== initialPath) post({ type: "orbit:navigate", path: path ? `/${path}` : "/" });
  }, [app, initialPath, path, post]);

  const reveal = useCallback(() => {
    clearTimeout(quiet.current);
    setUp(true);
    setSlow(false);
  }, []);

  // What the app may say. Only its own origin, and only from the frame's own window.
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== def.origin || event.source !== frame.current?.contentWindow) return;
      const data = event.data as HostedMessage | null;
      if (!data || typeof data !== "object" || data.source !== "swarmgg") return;
      if (data.type === "ready") {
        reveal();
        greet();
      } else if (data.type === "say" && typeof data.text === "string") {
        const text = data.text.trim().slice(0, 4000);
        if (text) onText(text);
      } else if (data.type === "openExternal") {
        const url = safeExternalUrl(data.url);
        if (url) window.open(url, "_blank", "noopener,noreferrer");
      } else if (data.type === "link-request") {
        // The app's Profile pressed "Connect Tara": mint a short-lived code for the signed-in person and hand it over.
        void appsClient.run("inswarmgen", "link", {}).then(
          (answer) => {
            const code = (answer.result as { code?: unknown } | null)?.code;
            if (typeof code === "string") post({ type: "orbit:link", code });
            else post({ type: "orbit:link", error: "Tara did not give a linking code." });
          },
          () => post({ type: "orbit:link", error: "Sign in to Tara first, then press Connect Tara again." }),
        );
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [def.origin, greet, onText, post, reveal]);

  // If the app never says hello, show it anyway a moment after it loaded; and offer a reload if it takes too long.
  useEffect(() => {
    if (up) return;
    const timer = setTimeout(() => setSlow(true), SLOW_MS);
    return () => clearTimeout(timer);
  }, [up, nonce]);

  useEffect(() => () => clearTimeout(quiet.current), []);

  // A URL inside the app (`/inswarmgen/...`) navigates the mounted frame instead of remounting it.
  useEffect(() => {
    if (path === initialPath) return;
    post({ type: "orbit:navigate", path: path ? `/${path}` : "/" });
  }, [initialPath, path, post]);

  const reload = useCallback(() => {
    clearTimeout(quiet.current);
    setUp(false);
    setSlow(false);
    setNonce((count) => count + 1);
  }, []);

  const openExternal = useCallback(() => {
    window.open(def.origin, "_blank", "noopener,noreferrer");
  }, [def.origin]);

  const menu = useMemo<AppAction[]>(() => [
    { label: "Reload", icon: RefreshCw, onSelect: reload },
    { label: "Open in new tab", icon: ExternalLink, onSelect: openExternal },
  ], [openExternal, reload]);

  return <section aria-label={def.name} className="relative flex min-h-0 flex-1 flex-col bg-[#070707]">
    <AppBar slot={bar} crumbs={[{ label: def.name }]} menu={menu} />
    <div className="relative min-h-0 flex-1 bg-[#070707]">
      <iframe
        key={nonce}
        ref={frame}
        title={def.name}
        src={src}
        // Own origin, so `allow-same-origin` keeps its cookies and storage while the browser still blocks it from
        // touching Tara's DOM, storage or API. Popups may escape the sandbox so the app's own sign-in can open.
        sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads"
        allow="autoplay; fullscreen; clipboard-write"
        referrerPolicy="strict-origin-when-cross-origin"
        onLoad={() => {
          greet();
          clearTimeout(quiet.current);
          quiet.current = setTimeout(reveal, QUIET_MS);
        }}
        className="block h-full w-full border-0 bg-[#070707]"
      />
      {!up ? <div role="status" className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[#070707] px-4 text-center text-sm text-white/60">
        {slow ? <>
          <p className="max-w-xs text-white/70">{def.name} is taking longer than usual to open.</p>
          <div className="flex items-center gap-2">
            <button type="button" onClick={reload} className="rounded-full border border-white/15 px-3 py-1.5 text-xs font-medium text-white hover:bg-white/10">Try again</button>
            <button type="button" onClick={openExternal} className="rounded-full border border-white/15 px-3 py-1.5 text-xs font-medium text-white hover:bg-white/10">Open in new tab</button>
          </div>
        </> : <>
          <LoaderCircle className="size-5 animate-spin text-white/60" aria-hidden="true" />
          <p>Opening {def.name}…</p>
        </>}
      </div> : null}
    </div>
  </section>;
}
