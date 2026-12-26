"use client";

import { useEffect } from "react";
import { create } from "zustand";

import { Buddy } from "@/components/chat/buddy-drawing";
import { buddyOf, freshLook, getAppearanceSnapshot, refreshLook, setStoredAppearance, type Appearance } from "@/lib/appearance";
import { oneLook, type OneLook } from "@/lib/one-look";

/** The looks before this one, for the way back. Only while the page is open. */
const before: Appearance[] = [];
const useShown = create<{ shown: { name: string; buddy: OneLook["buddy"] | null; key: number } | null }>(() => ({ shown: null }));
let opening: ViewTransition | null = null;

/** Puts a look on, spreading from the message box like a drop of paint, and says its name. */
export function changeLook(next: Appearance, remember = true) {
  if (remember) before.push(getAppearanceSnapshot());
  const put = () => setStoredAppearance(next);
  const one = next.backdrop === "one" && next.look !== null ? oneLook(next.look) : null;
  useShown.setState({ shown: { name: one?.name ?? "Back to your look", buddy: one ? buddyOf(next) : null, key: Date.now() } });
  // Pressed again while the last one is still spreading: that one is finished at once.
  opening?.skipTransition();
  if (!document.startViewTransition || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return put();
  const root = document.documentElement;
  root.dataset.lookChanging = "";
  const now = opening = document.startViewTransition(put);
  now.ready.then(() => {
    const box = document.querySelector("[data-composer]")?.getBoundingClientRect();
    const x = box ? box.x + box.width / 2 : innerWidth / 2;
    const y = box ? box.y + box.height / 2 : innerHeight / 2;
    const far = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    root.animate({ clipPath: [`circle(0 at ${x}px ${y}px)`, `circle(${far}px at ${x}px ${y}px)`] }, { duration: 550, easing: "cubic-bezier(.3,.8,.3,1)", pseudoElement: "::view-transition-new(root)" });
  }, () => {});
  now.finished.finally(() => { if (opening === now) { opening = null; delete root.dataset.lookChanging; } });
}

/** Alt+B: a look nobody has seen. Alt+Shift+B: the one before. Its name shows for a moment. */
export function LookKeys() {
  const shown = useShown((state) => state.shown);
  useEffect(refreshLook, []);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!event.altKey || event.ctrlKey || event.metaKey || event.code !== "KeyB" || event.repeat) return;
      event.preventDefault();
      if (!event.shiftKey) return changeLook(freshLook(getAppearanceSnapshot()));
      const last = before.pop();
      if (last) changeLook(last, false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
  useEffect(() => {
    if (!shown) return;
    const timer = window.setTimeout(() => useShown.setState({ shown: null }), 2800);
    return () => window.clearTimeout(timer);
  }, [shown]);

  return <div role="status" className="pointer-events-none fixed inset-x-0 bottom-20 z-[70] flex justify-center px-4">
    {shown ? <p key={shown.key} className="flex items-center gap-3 rounded-pill border border-border bg-popover py-2 pr-4 pl-2 text-sm text-popover-foreground shadow-lg motion-safe:animate-in motion-safe:fade-in motion-safe:zoom-in-90 motion-safe:slide-in-from-bottom-2">
      <span aria-hidden="true" className="grid size-8 shrink-0 place-items-end justify-center overflow-hidden rounded-pill bg-muted">{shown.buddy ? <Buddy kind={shown.buddy.kind} className="w-7" /> : <span className="size-8 bg-accent" />}</span>
      <span><span className="block font-medium">{shown.name}</span>{shown.buddy ? <span className="block text-xs text-muted-foreground">with {shown.buddy.name} the {shown.buddy.kind}</span> : null}</span>
      <kbd className="hidden font-sans text-xs text-muted-foreground sm:inline">Alt+B again · Alt+Shift+B back</kbd>
    </p> : null}
  </div>;
}
