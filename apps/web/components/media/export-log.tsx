"use client";

import { useEffect, useState } from "react";

import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@tara/ui/ui/dialog";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { clock } from "@/lib/media/edit";
import { exportsOf, parts, spent, type Export } from "@/lib/media/exports";
import { fileSize } from "@/lib/spaces/client";

const about = (one: Export) => [one.frame && one.output !== "mp3" ? `${one.frame[0]}×${one.frame[1]}` : null, one.length ? clock(one.length) : null, one.bytes ? fileSize(one.bytes) : null].filter(Boolean).join(" · ");

/** How long it has been going, and about how long such a file takes here. */
export function Making({ since, about: usual }: { since: number; about: number | null }) {
  const [now, setNow] = useState(since);
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(tick);
  }, []);
  return <p className="flex-1 text-center text-sm text-muted-foreground">
    <span role="status">Making your file</span> <span className="text-foreground tabular-nums">{clock((now - since) / 1000)}</span>
    {usual ? ` · usually about ${spent(Math.max(1000, Math.round(usual / 1000) * 1000)).replace(".0", "")}` : " · up to two minutes"}
  </p>;
}

/** Under a file that was made here: what it is and how long it took. Opens the log. */
export function MadeIn({ space, file, onOpen }: { space: string; file: string; onOpen: () => void }) {
  const [one] = useState(() => exportsOf(space).find((made) => made.file === file));
  if (!one) return null;
  return <button type="button" onClick={onOpen} className="mx-auto mt-3 block min-h-10 rounded-pill px-4 text-xs text-muted-foreground tabular-nums outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">Exported in {spent(one.total)}{about(one) ? ` · ${about(one)}` : ""}</button>;
}

export function ExportLog({ space, onClose }: { space: string; onClose: () => void }) {
  const [list] = useState(() => exportsOf(space));
  return <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
    <DialogContent className="max-w-md">
      <DialogHeader><DialogTitle>Export log</DialogTitle><DialogDescription>What this browser exported here, and where the time went.</DialogDescription></DialogHeader>
      {list.length ? <ScrollArea className="max-h-96"><ul className="space-y-4 pr-3">{list.map((one) => <li key={`${one.at}:${one.name}`} className="text-sm">
        <div className="flex items-baseline gap-3"><span className="min-w-0 flex-1 truncate" title={one.name}>{one.name}</span><span className="shrink-0 tabular-nums">{one.problem ? "Failed after " : ""}{spent(one.total)}</span></div>
        <p className="text-xs text-muted-foreground tabular-nums">{[new Date(one.at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }), about(one)].filter(Boolean).join(" · ")}</p>
        {one.problem ? <p className="text-xs text-destructive">{one.problem}</p> : parts(one).length ? <p className="text-xs text-muted-foreground tabular-nums">{parts(one).map(([what, ms]) => `${what} ${spent(ms)}`).join(" · ")}</p> : null}
      </li>)}</ul></ScrollArea> : <p className="text-sm text-muted-foreground">Nothing exported yet.</p>}
    </DialogContent>
  </Dialog>;
}
