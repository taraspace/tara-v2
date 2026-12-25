"use client";

import { useEffect, useState } from "react";

import { authorization } from "@/lib/core";

const RETRY_MS = 5_000;

/**
 * Goes up when the core says something of this person's changed (`GET /v1/live`, server-sent events from our own
 * Redis), and when the tab is looked at again. A ping only says that: read what changed through the core. Without
 * live updates, looking again still works.
 */
export function usePings() {
  const [pings, setPings] = useState(0);

  useEffect(() => {
    const stop = new AbortController();
    const ping = () => setPings((count) => count + 1);
    const looked = () => { if (document.visibilityState === "visible") ping(); };
    document.addEventListener("visibilitychange", looked);

    const listen = async () => {
      while (!stop.signal.aborted) {
        try {
          const response = await fetch("/v1/live", { headers: await authorization(), signal: stop.signal });
          // Off (503) or refused: nothing to listen to, looking again still works. Any other failure is a server that is
          // restarting, so listen again in a moment.
          if (response.status === 503 || (response.status >= 400 && response.status < 500 && response.status !== 429)) return;
          if (!response.ok || !response.body) throw new Error("not listening yet");
          const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
          let tail = "";
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            const text = tail + value;
            const events = text.split("\n\n");
            tail = events.pop() ?? "";
            for (const event of events) if (event.includes("event: ping")) ping();
          }
          // The connection ended: say so, then listen again so nothing between is missed.
          ping();
        } catch {
          if (stop.signal.aborted) return;
        }
        await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
      }
    };
    void listen();

    return () => {
      stop.abort();
      document.removeEventListener("visibilitychange", looked);
    };
  }, []);

  return pings;
}
