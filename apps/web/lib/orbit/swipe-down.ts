/** Far enough, or a quick flick: the sheet goes. Anything less and it springs back. */
export const swipedAway = (down: number, ms: number) => down > 120 || (down > 30 && down / Math.max(ms, 1) > 0.5);

/** Things a finger drags for their own sake. */
const OWN_DRAG = "input, textarea, select, [role=slider], [contenteditable=true], [role=dialog], [data-own-drag]";

/** Whether a swipe that starts here may move the sheet: its top strip always, its home page only when scrolled to the top. */
function mayPull(target: Element, sheet: HTMLElement) {
  if (target.closest(OWN_DRAG)) return false;
  if (target.closest("[data-sheet-grip]")) return true;
  // Inside an open app a finger draws, scrolls or drags things, so only the strip above it moves the sheet.
  if (!target.closest("[data-slot=orbit-home]")) return false;
  for (let at: Element | null = target; at && at !== sheet; at = at.parentElement) if (at.scrollTop > 0) return false;
  return true;
}

/**
 * Phones: the sheet follows a finger pulling it down, and `onAway` runs once it has left the screen. The listeners are
 * the page's own because React's touch listeners cannot stop the page from scrolling. Returns the way to stop.
 */
export function swipeDown(sheet: HTMLElement, onAway: () => void): () => void {
  const shade = sheet.previousElementSibling instanceof HTMLElement ? sheet.previousElementSibling : null;
  const narrow = window.matchMedia("(max-width: 1023.98px)");
  const still = window.matchMedia("(prefers-reduced-motion: reduce)");
  let from: { x: number; y: number; at: number; moving: boolean } | null = null;
  let down = 0;
  let timer = 0;

  const place = (y: string, faded: number, eased: boolean) => {
    const time = eased && !still.matches ? "200ms ease-out" : "0s";
    sheet.style.transition = `transform ${time}`;
    sheet.style.transform = y;
    if (shade) { shade.style.transition = `opacity ${time}`; shade.style.opacity = String(1 - faded); }
  };
  const clear = () => {
    for (const element of [sheet, shade]) for (const name of ["transition", "transform", "opacity"]) element?.style.removeProperty(name);
  };
  const back = () => {
    from = null;
    place("translateY(0)", 0, true);
    window.clearTimeout(timer);
    timer = window.setTimeout(clear, 220);
  };

  const start = (event: TouchEvent) => {
    if (from?.moving) return back();
    from = null;
    if (!narrow.matches || event.touches.length !== 1 || !(event.target instanceof Element) || !mayPull(event.target, sheet)) return;
    const { clientX: x, clientY: y } = event.touches[0];
    from = { x, y, at: event.timeStamp, moving: false };
    down = 0;
  };
  const move = (event: TouchEvent) => {
    if (!from) return;
    const { clientX, clientY } = event.touches[0];
    const y = clientY - from.y;
    if (!from.moving) {
      const x = Math.abs(clientX - from.x);
      if (x < 3 && Math.abs(y) < 3) return;
      // Up or sideways is somebody else's, and so is a scroll the browser has already begun.
      if (y <= x || !event.cancelable) { from = null; return; }
      from.moving = true;
      window.clearTimeout(timer);
    }
    event.preventDefault();
    down = Math.max(0, y);
    place(`translateY(${down}px)`, Math.min(1, down / sheet.offsetHeight), false);
  };
  const end = (event: TouchEvent) => {
    if (!from?.moving) { from = null; return; }
    if (event.type === "touchcancel" || !swipedAway(down, event.timeStamp - from.at)) return back();
    from = null;
    place("translateY(100%)", 1, true);
    window.clearTimeout(timer);
    timer = window.setTimeout(onAway, still.matches ? 0 : 200);
  };

  sheet.addEventListener("touchstart", start, { passive: true });
  sheet.addEventListener("touchmove", move, { passive: false });
  sheet.addEventListener("touchend", end);
  sheet.addEventListener("touchcancel", end);
  return () => {
    window.clearTimeout(timer);
    clear();
    sheet.removeEventListener("touchstart", start);
    sheet.removeEventListener("touchmove", move);
    sheet.removeEventListener("touchend", end);
    sheet.removeEventListener("touchcancel", end);
  };
}
