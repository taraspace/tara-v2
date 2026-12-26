"use client";

import { LayoutGrid } from "lucide-react";

import { Button } from "@tara/ui/ui/button";

/**
 * The phone's way into Orbit, in the chat header: a labelled pill, never a bare icon, 40px tall, and it always opens
 * on the home page. Apps already open are in the bar at the bottom.
 */
export function AppsButton({ onOpen, title = "Apps" }: { onOpen: () => void; title?: string }) {
  return <Button
    type="button"
    variant="outline"
    className="h-10 shrink-0 gap-1.5 rounded-pill px-3.5 text-sm font-medium motion-safe:transition-transform motion-safe:active:scale-95 [&_svg]:size-4"
    title={title}
    onClick={onOpen}
  >
    <LayoutGrid strokeWidth={2} aria-hidden="true" />
    Apps
  </Button>;
}

/** The same way in beside the message box, where a thumb reaches: there is room only for the icon, the pill above names it.
 *  As tall as the box at one line: the same button, padding and border (`data-composer-size` in globals.css too). */
export function AppsIconButton({ onOpen, title = "Apps" }: { onOpen: () => void; title?: string }) {
  return <Button data-composer-side type="button" variant="ghost" size="icon" className="box-content hidden size-9 shrink-0 p-1.5 pointer-coarse:size-10 rounded-pill border-border/70 bg-card/85 text-muted-foreground hover:text-foreground md:inline-flex lg:hidden" aria-label={title} title={title} onClick={onOpen}>
    <LayoutGrid className="size-5" aria-hidden="true" />
  </Button>;
}
