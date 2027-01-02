"use client";

import { useEffect, useState } from "react";

/**
 * Delayed thinking indicator: dots own the wait, language owns the work.
 * `progress` changes whenever the stream delivers something; if the reply is still active and has no `label`
 * (words were written, so nothing else says Tara is busy) and `progress` stops changing, it says `Working…`
 * so a pause between steps never looks like a hang.
 */
export function ThinkingStatus({ label, active, progress }: { label?: string; active: boolean; progress?: string | number }) {
  const [show, setShow] = useState(false);
  const [quiet, setQuiet] = useState(false);
  useEffect(() => {
    if (!active) return;
    // Hide fast responses entirely so they never flash.
    const timer = setTimeout(() => setShow(true), 250);
    return () => {
      clearTimeout(timer);
      setShow(false);
    };
  }, [active]);
  useEffect(() => {
    setQuiet(false);
    if (!active) return;
    const timer = setTimeout(() => setQuiet(true), 1500);
    return () => clearTimeout(timer);
  }, [active, progress]);
  const shown = label ?? (quiet ? "Working…" : undefined);
  if (!active || !show || !shown) return null;
  return <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
    <span aria-hidden="true" className="flex items-center gap-1">
      <span className="tara-ai-dot size-1.5 rounded-full bg-current" />
      <span className="tara-ai-dot size-1.5 rounded-full bg-current" style={{ animationDelay: "150ms" }} />
      <span className="tara-ai-dot size-1.5 rounded-full bg-current" style={{ animationDelay: "300ms" }} />
    </span>
    <span className="tara-ai-breathe">{shown}</span>
  </p>;
}
