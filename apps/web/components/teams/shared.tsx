"use client";

import { useCallback, useEffect, useState } from "react";

import { errorText } from "@/lib/api";
import { useTeamStore } from "@/stores/team-store";

/**
 * Reads something of a team, again when a live ping says it may have changed. What was read stays on screen while the
 * next read is on its way. An answer for something no longer asked for is dropped.
 */
export function useTeamRead<T>(key: string, read: () => Promise<T>, live = true) {
  const changed = useTeamStore((state) => (live ? state.changed : 0));
  const [found, setFound] = useState<{ key: string; data?: T; problem?: string }>({ key });
  const [again, setAgain] = useState(0);
  const reload = useCallback(() => setAgain((count) => count + 1), []);
  useEffect(() => {
    let stale = false;
    read().then(
      (data) => { if (!stale) setFound({ key, data }); },
      (failure) => { if (!stale) setFound((now) => ({ key, data: now.key === key ? now.data : undefined, problem: errorText(failure) })); },
    );
    return () => { stale = true; };
    // `key` says what is read; `read` is new on every draw.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, changed, again]);
  const mine = found.key === key;
  return { data: mine ? found.data : undefined, problem: mine ? found.problem : undefined, reload };
}

export function Problem({ text }: { text?: string | null }) {
  return text ? <p role="alert" className="text-sm text-destructive">{text}</p> : null;
}

export function Loading() {
  return <p role="status" className="p-4 text-sm text-muted-foreground">Loading…</p>;
}

/** A native list of choices, sized for a thumb. */
export const SELECT = "h-11 rounded-lg border border-border bg-background px-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring";
/** Makes the shared Button big enough to tap. */
export const TAP = "h-11 min-w-11";
