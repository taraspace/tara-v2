"use client";

import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";

/**
 * A to Z down the right side, as in some Android app drawers: slide along it and the list follows; tap the same letter
 * again for everything. Only letters that have something are given.
 */
export function LetterRail({ letters, value, onChange }: { letters: string[]; value: string | null; onChange: (letter: string | null) => void }) {
  const list = useRef<HTMLDivElement>(null);
  // What was chosen before this touch, to tell a second tap on a letter from a slide over it.
  const press = useRef<{ before: string | null; first: string; slid: boolean } | null>(null);
  /** The letter under the finger, drawn large beside it, where the finger does not hide it. */
  const [bubble, setBubble] = useState<{ letter: string; y: number } | null>(null);

  const at = (y: number) => {
    const box = list.current!.getBoundingClientRect();
    const index = Math.min(letters.length - 1, Math.max(0, Math.floor((y - box.top) / (box.height / letters.length))));
    return { letter: letters[index], y: (index + 0.5) * (box.height / letters.length) };
  };
  const show = (found: { letter: string; y: number }) => {
    setBubble(found);
    if (found.letter !== value) onChange(found.letter);
  };

  const down = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const found = at(event.clientY);
    press.current = { before: value, first: found.letter, slid: false };
    show(found);
  };
  const move = (event: PointerEvent<HTMLDivElement>) => {
    if (!press.current) return;
    const found = at(event.clientY);
    if (found.letter === (bubble?.letter ?? value)) return;
    press.current.slid = true;
    navigator.vibrate?.(5);
    show(found);
  };
  const up = () => {
    const held = press.current;
    press.current = null;
    setBubble(null);
    if (held && !held.slid && held.before === held.first) onChange(null);
  };
  const key = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const buttons = [...list.current!.querySelectorAll("button")];
    buttons[buttons.indexOf(document.activeElement as HTMLButtonElement) + step]?.focus();
  };

  return <div className="flex w-8 shrink-0 items-center py-2 [@media(max-height:480px)]:hidden">
    <div ref={list} role="group" aria-label="Apps by first letter" data-own-drag onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onKeyDown={key} className="relative flex max-h-full w-full cursor-pointer touch-none flex-col select-none">
      {letters.map((letter, index) => <button
        key={letter}
        type="button"
        aria-label={`Apps starting with ${letter}`}
        aria-pressed={letter === value}
        tabIndex={letter === value || (value === null && index === 0) ? 0 : -1}
        // Pointers are handled above; this is Enter and Space.
        onClick={(event) => { if (event.detail === 0) onChange(letter === value ? null : letter); }}
        className={`flex h-6 min-h-0 shrink items-center justify-center rounded-full text-[11px] leading-none font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring ${letter === value ? "bg-accent text-accent-foreground" : "text-muted-foreground hover:text-foreground"}`}
      >{letter}</button>)}
      {bubble ? <span aria-hidden="true" style={{ top: bubble.y }} className="pointer-events-none absolute right-11 z-10 grid size-14 -translate-y-1/2 place-items-center rounded-2xl bg-accent text-2xl font-semibold text-accent-foreground shadow-lg">{bubble.letter}</span> : null}
    </div>
  </div>;
}
