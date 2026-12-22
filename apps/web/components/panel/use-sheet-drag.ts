import { useRef, type MouseEvent, type PointerEvent } from "react";

const EASE = "cubic-bezier(0.32, 0.72, 0, 1)";
const MS = 260;

/**
 * Small screens: Orbit is a sheet that follows the finger on its handle. Let go far enough down (or flick it) and it
 * slides away; otherwise it springs back. Styles are set on the elements directly, so nothing renders while dragging.
 */
export function useSheetDrag(onClosed: () => void) {
  const sheet = useRef<HTMLElement>(null);
  const shade = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; from: number; y: number; at: number; speed: number } | null>(null);
  const moved = useRef(false);
  const closing = useRef(false);

  const place = (offset: string, opacity: string, animate: boolean) => {
    const transition = animate && !window.matchMedia("(prefers-reduced-motion: reduce)").matches ? `${MS}ms ${EASE}` : "";
    if (sheet.current) Object.assign(sheet.current.style, { transition: transition && `transform ${transition}`, transform: offset });
    if (shade.current) Object.assign(shade.current.style, { transition: transition && `opacity ${transition}`, opacity });
    return transition ? MS : 0;
  };

  /** Slide the sheet off the screen, then close it. */
  const shut = () => {
    if (closing.current) return;
    if (window.matchMedia("(min-width: 1024px)").matches) return onClosed();
    closing.current = true;
    window.setTimeout(() => { closing.current = false; onClosed(); }, place("translateY(100%)", "0", true));
  };

  const release = (event: PointerEvent<HTMLElement>) => {
    const held = drag.current;
    if (!held || held.id !== event.pointerId) return;
    drag.current = null;
    const down = event.clientY - held.from;
    const height = sheet.current?.offsetHeight ?? 0;
    const flick = held.speed > 0.5 && down > 24 && event.timeStamp - held.at < 100;
    if (event.type === "pointerup" && (down > height / 4 || flick)) shut();
    else place("", "", true);
  };

  const handle = {
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      if (closing.current) return;
      moved.current = false;
      drag.current = { id: event.pointerId, from: event.clientY, y: event.clientY, at: event.timeStamp, speed: 0 };
      // Keeps the moves coming when the finger passes over a framed app.
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      const held = drag.current;
      if (!held || held.id !== event.pointerId) return;
      const down = Math.max(0, event.clientY - held.from);
      if (down > 4) moved.current = true;
      held.speed = (event.clientY - held.y) / Math.max(1, event.timeStamp - held.at);
      held.y = event.clientY;
      held.at = event.timeStamp;
      place(`translateY(${down}px)`, `${Math.max(0, 1 - down / (sheet.current?.offsetHeight || 1))}`, false);
    },
    onPointerUp: release,
    onPointerCancel: release,
    // A tap or the keyboard closes; the click a drag ends with does not.
    onClick: (event: MouseEvent) => { if (!moved.current || event.detail === 0) shut(); },
  };

  return { sheet, shade, handle, shut };
}
