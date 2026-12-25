"use client";

import { LayoutGrid } from "lucide-react";

import { Button } from "@tara/ui/ui/button";

/**
 * The phone's way into Orbit, in the chat header: a labelled pill, never a bare icon, 40px tall, and it always opens
 * on All apps so a person can browse. Apps already open are in the bar at the bottom.
 */
export function AppsButton({ onOpen, title = "All apps" }: { onOpen: () => void; title?: string }) {
  return <Button
    type="button"
    variant="outline"
    className="h-10 shrink-0 gap-1.5 rounded-full px-3.5 text-sm font-medium motion-safe:transition-transform motion-safe:active:scale-95 [&_svg]:size-4"
    title={title}
    onClick={onOpen}
  >
    <LayoutGrid strokeWidth={2} aria-hidden="true" />
    Apps
  </Button>;
}
