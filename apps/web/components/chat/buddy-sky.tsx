"use client";

import { useState, useSyncExternalStore } from "react";
import type { BuddyStar } from "@tara/sdk";

import { BuddyShape } from "@/components/chat/buddy-drawing";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@tara/ui/ui/dialog";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { buddyOf, getAppearanceServerSnapshot, getAppearanceSnapshot, subscribeAppearance } from "@/lib/appearance";
import { STARS, starPlaces } from "@/lib/buddy";
import type { BuddyKind } from "@/lib/one-look";
import { buddyClient, useBuddyStore } from "@/stores/buddy-store";

const STAR = "M0-10l3 6.500 7 .8-5.200 4.800 1.400 7L0 5.500-6.200 9.100l1.400-7L-10-2.700l7-.8z";

/** One drawing: a star for each answer, in the outline of the buddy. */
function Drawing({ kind, stars, className }: { kind: BuddyKind; stars: readonly string[]; className?: string }) {
  const full = stars.length >= STARS;
  return <svg viewBox="-4 -8 56 46" className={`overflow-visible ${className ?? ""}`} aria-hidden="true">
    <BuddyShape kind={kind} className={full ? "fill-accent/15 stroke-accent/60" : "fill-transparent stroke-muted-foreground/35"} />
    {starPlaces(kind).map(([x, y], at) => stars[at]
      ? <path key={at} d={STAR} transform={`translate(${x} ${y}) scale(.3)`} className={stars[at] === "chat" ? "fill-foreground" : "fill-accent"} />
      : <circle key={at} cx={x} cy={y} r="0.9" className="fill-muted-foreground/60" />)}
  </svg>;
}

const day = (at: string) => new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric" });

/** Above the greeting once there is a star: the drawing being made. A press opens the finished ones. Nothing here is ever lost or asked for. */
export function BuddySky() {
  const appearance = useSyncExternalStore(subscribeAppearance, getAppearanceSnapshot, getAppearanceServerSnapshot);
  const now = useBuddyStore((state) => state.now);
  const [album, setAlbum] = useState<BuddyStar[] | null | "failed">(null);
  const [open, setOpen] = useState(false);
  const buddy = buddyOf(appearance, true);
  if (!now || !buddy || (!now.stars.length && !now.drawings)) return null;
  // Just finished: it is shown whole until the next star starts another.
  const finished = now.stars.length === 0;
  const stars = finished ? Array<string>(STARS).fill("messages") : now.stars;
  const show = () => {
    setOpen(true);
    setAlbum(null);
    buddyClient.sky().then(setAlbum, () => setAlbum("failed"));
  };
  const drawings = Array.isArray(album) ? Array.from({ length: Math.ceil(album.length / STARS) }, (_, at) => album.slice(at * STARS, (at + 1) * STARS)).reverse() : [];
  return <>
    <button type="button" onClick={show} aria-label={finished ? `You drew ${buddy.name}. Open your sky` : `${now.stars.length} of ${STARS} stars. Open your sky`} className="mx-auto mb-4 block rounded-xl p-2 outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <Drawing kind={buddy.kind} stars={stars} className="block w-32" />
    </button>
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent>
        <DialogHeader><DialogTitle>Your sky</DialogTitle><DialogDescription>A star for everything you answered. Seven finish a drawing.</DialogDescription></DialogHeader>
        {album === "failed" ? <p role="alert" className="text-sm text-destructive">Your sky could not be read. Close this and try again.</p>
          : album === null ? <p className="text-sm text-muted-foreground">Looking up…</p>
          : <ScrollArea className="max-h-[60dvh]"><ul className="grid grid-cols-2 gap-3 pr-3 sm:grid-cols-3">
            {drawings.map((one) => <li key={one[0].at} className="rounded-xl border border-border bg-card p-3 text-center text-xs text-muted-foreground">
              <Drawing kind={buddy.kind} stars={one.map((star) => star.source)} className="mx-auto mb-2 block w-20" />
              {one.length < STARS ? `${one.length} of ${STARS}` : day(one[0].at) === day(one[one.length - 1].at) ? day(one[0].at) : `${day(one[0].at)} to ${day(one[one.length - 1].at)}`}
            </li>)}
          </ul></ScrollArea>}
      </DialogContent>
    </Dialog>
  </>;
}
