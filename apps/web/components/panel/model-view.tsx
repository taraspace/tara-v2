"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { TextLoading } from "@/components/panel/space-loading";
import { MODEL_FAILED, MODEL_OPEN, MODEL_READY, MODEL_SHOWN, modelPage } from "@/lib/spaces/model-page";

/** three.js comes from a CDN; a page that cannot reach it says so instead of waiting for ever. */
const PATIENCE_MS = 30_000;

/** A 3D model (GLB) that can be turned and zoomed, in a frame that can reach neither our site nor the internet. */
export default function ModelView({ url, name, broken }: { url: string; name: string; broken: (why: string) => ReactNode }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const html = useMemo(() => modelPage(), []);
  const [state, setState] = useState<"opening" | "shown" | "failed">("opening");

  useEffect(() => {
    const late = setTimeout(() => setState((now) => (now === "opening" ? "failed" : now)), PATIENCE_MS);
    const heard = (event: MessageEvent<{ type?: string } | null>) => {
      const target = frame.current?.contentWindow;
      if (!target || event.source !== target) return;
      if (event.data?.type === MODEL_SHOWN) setState("shown");
      if (event.data?.type === MODEL_FAILED) setState("failed");
      // The frame has no origin of its own to name, so "*": only this frame is spoken to.
      if (event.data?.type === MODEL_READY) fetch(url).then((answer) => answer.arrayBuffer()).then((bytes) => target.postMessage({ type: MODEL_OPEN, bytes }, "*", [bytes]), () => setState("failed"));
    };
    window.addEventListener("message", heard);
    return () => { clearTimeout(late); window.removeEventListener("message", heard); };
  }, [url]);

  if (state === "failed") return broken("This 3D model could not be shown here.");
  return <div className="relative h-[70vh] min-h-80 overflow-hidden rounded-lg border">
    {state === "opening" ? <div className="absolute inset-0 bg-background p-3"><TextLoading label="Opening the 3D model" /></div> : null}
    <iframe ref={frame} title={`3D model: ${name}`} srcDoc={html} sandbox="allow-scripts" className="size-full" />
  </div>;
}
