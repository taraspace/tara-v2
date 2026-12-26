"use client";

import { useEffect, useState, useSyncExternalStore } from "react";

import { authorization } from "@/lib/core";

const RETRY_MS = 5_000;

/** `off`: this server sends no live updates. `lost`: it does, but cannot be reached now. */
export type LiveState = "starting" | "on" | "off" | "lost";

/**
 * The one connection to `GET /v1/live` (server-sent events from our own Redis), shared by every screen that listens and
 * closed when none does. A ping only says that something of this person's changed: read it through the core.
 */
export function createLive({ open, page = typeof document === "undefined" ? undefined : document, retryMs = RETRY_MS }: { open: (signal: AbortSignal) => Promise<Response>; page?: Document; retryMs?: number }) {
  const pings = new Set<() => void>();
  const states = new Set<() => void>();
  let state: LiveState = "starting";
  let running: AbortController | null = null;

  const become = (next: LiveState) => {
    if (state === next) return;
    state = next;
    for (const tell of states) tell();
  };
  const ping = () => { for (const tell of [...pings]) tell(); };
  const looked = () => {
    if (page?.visibilityState !== "visible") return;
    ping();
  };

  const listen = async (stop: AbortSignal) => {
    while (!stop.aborted) {
      try {
        const response = await open(stop);
        // Off (503) or refused: nothing to listen to, looking again still works. Any other failure is a server that is
        // restarting, so listen again in a moment.
        if (response.status === 503 || (response.status >= 400 && response.status < 500 && response.status !== 429)) return become("off");
        if (!response.ok || !response.body) throw new Error("not listening yet");
        const missed = state === "lost";
        become("on");
        if (missed) ping();
        const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
        let tail = "";
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          const events = (tail + value).split("\n\n");
          tail = events.pop() ?? "";
          for (const event of events) if (event.includes("event: ping")) ping();
        }
        // The connection ended: say so, then listen again so nothing between is missed.
        if (!stop.aborted) ping();
      } catch {
        if (stop.aborted) return;
        become("lost");
      }
      await new Promise((resolve) => setTimeout(resolve, retryMs));
    }
  };

  return {
    state: () => state,
    onState: (tell: () => void) => { states.add(tell); return () => void states.delete(tell); },
    subscribe(tell: () => void) {
      pings.add(tell);
      if (!running) {
        running = new AbortController();
        page?.addEventListener("visibilitychange", looked);
        void listen(running.signal);
      }
      return () => {
        pings.delete(tell);
        // A screen that closes as another opens keeps the connection.
        setTimeout(() => {
          if (pings.size || !running) return;
          running.abort();
          running = null;
          state = "starting";
          page?.removeEventListener("visibilitychange", looked);
        }, 0);
      };
    },
  };
}

export const live = createLive({ open: async (signal) => fetch("/v1/live", { headers: await authorization(), signal }) });

/** Goes up when something of this person's changed, and when the tab is looked at again. */
export function usePings() {
  const [pings, setPings] = useState(0);
  useEffect(() => live.subscribe(() => setPings((count) => count + 1)), []);
  return pings;
}

export const useLiveState = () => useSyncExternalStore(live.onState, live.state, () => "starting" as const);
