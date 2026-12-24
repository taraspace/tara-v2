"use client";

import { ScrollArea as Primitive } from "@base-ui/react/scroll-area";
import type { ComponentProps, ReactNode, Ref } from "react";

import { cn } from "../utils";

type ScrollAreaProps = {
  children: ReactNode;
  /** Sizes and places the area. */
  className?: string;
  /** The element that scrolls: give it roles, labels and handlers here. */
  viewportProps?: Omit<ComponentProps<typeof Primitive.Viewport>, "children">;
  viewportRef?: Ref<HTMLDivElement>;
  orientation?: "vertical" | "horizontal" | "both";
};

/** Tara's scroll area: a thumb that shows on hover and scroll, grows under the pointer, and edges that fade where there is more. */
export function ScrollArea({ children, className, viewportProps, viewportRef, orientation = "vertical" }: ScrollAreaProps) {
  const vertical = orientation !== "horizontal";
  const horizontal = orientation !== "vertical";
  return <Primitive.Root data-slot="scroll-area" className={cn("relative flex min-h-0 min-w-0 flex-col overflow-hidden", className)}>
    <Primitive.Viewport
      {...viewportProps}
      ref={viewportRef}
      className={cn("min-h-0 w-full flex-1 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset", orientation === "vertical" && "tara-fade-y", orientation === "horizontal" && "tara-fade-x", viewportProps?.className)}
    >
      {/* Base UI keeps content at least as wide as it likes; a vertical list must be able to truncate instead. */}
      <Primitive.Content style={horizontal ? undefined : { minWidth: 0 }}>{children}</Primitive.Content>
    </Primitive.Viewport>
    {vertical ? <Bar orientation="vertical" /> : null}
    {horizontal ? <Bar orientation="horizontal" /> : null}
  </Primitive.Root>;
}

function Bar({ orientation }: { orientation: "vertical" | "horizontal" }) {
  return <Primitive.Scrollbar
    orientation={orientation}
    className="group/bar pointer-events-none absolute z-20 flex touch-none opacity-0 transition-opacity delay-500 duration-300 select-none data-[hovering]:pointer-events-auto data-[hovering]:opacity-100 data-[hovering]:delay-0 data-[scrolling]:pointer-events-auto data-[scrolling]:opacity-100 data-[scrolling]:delay-0 motion-reduce:transition-none data-[orientation=horizontal]:inset-x-0.5 data-[orientation=horizontal]:bottom-0 data-[orientation=horizontal]:h-2.5 data-[orientation=horizontal]:items-center data-[orientation=vertical]:inset-y-0.5 data-[orientation=vertical]:right-0 data-[orientation=vertical]:w-2.5 data-[orientation=vertical]:justify-center"
  >
    <Primitive.Thumb className="rounded-full bg-foreground/25 transition-[width,height,background-color,box-shadow] duration-200 group-hover/bar:bg-foreground/45 group-data-[scrolling]/bar:bg-accent group-data-[scrolling]/bar:shadow-[0_0_8px_var(--accent)] motion-reduce:transition-none data-[orientation=horizontal]:h-1 group-hover/bar:data-[orientation=horizontal]:h-2 data-[orientation=vertical]:w-1 group-hover/bar:data-[orientation=vertical]:w-2" />
  </Primitive.Scrollbar>;
}
