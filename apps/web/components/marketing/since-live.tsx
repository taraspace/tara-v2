"use client";

import { useSyncExternalStore } from "react";
import { duration } from "@/lib/github-stats";

function subscribe(onChange: () => void) {
  const t = setInterval(onChange, 1000);
  return () => clearInterval(t);
}
const now = () => Math.floor(Date.now() / 1000) * 1000;

/** Counts up from the moment the latest deploy finished. */
export function SinceLive({ liveAt }: { liveAt: string }) {
  const t = useSyncExternalStore(subscribe, now, () => null);
  return <span className="tabular-nums">{t === null ? "…" : duration((t - Date.parse(liveAt)) / 1000)}</span>;
}
