"use client";

import { useEffect, useState } from "react";

const words = (ms: number) => {
  const whole = Math.max(0, Math.floor(ms / 1000));
  if (whole < 60) return `${whole}s`;
  const minutes = Math.floor(whole / 60);
  return minutes < 60 ? `${minutes}m ${whole % 60}s` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
};

/** How long something has been going on, counting. Not read out: it would never stop talking. */
export function Elapsed({ since }: { since?: number }) {
  const [start] = useState(() => since ?? Date.now());
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return <span aria-hidden="true" className="shrink-0 tabular-nums opacity-80">{words(now - start)}</span>;
}
