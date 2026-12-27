"use client";

import { useMemo, useState, type KeyboardEvent, type PointerEvent } from "react";

import { drawWords } from "@/lib/media/letters";
import { isCaption, type Layer } from "@/lib/media/project";

/** The font the app is set in; other scripts fall back to the computer's own, as everywhere on the page. */
export const fontOf = () => getComputedStyle(document.body).fontFamily;

/** Its width as a part of the frame's. For words `size` is the height of the letters; for a picture its width. */
export function widthOf(layer: Layer, drawn?: { width: number }, at = 1) {
  return layer.kind === "picture" ? layer.size : ((drawn?.width ?? 0) / at) * layer.size;
}

const DRAWN = 96;
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
/** Close to the middle it settles there. */
const settle = (value: number) => (Math.abs(value - 0.5) < 0.015 ? 0.5 : value);

type Props = { layer: Layer; /** A picture's address, once it is open. */ url?: string; chosen: boolean; onChoose: () => void; onChange: (part: { x?: number; y?: number; size?: number }) => void; onRemove: () => void; onMoving: (moving: boolean) => void };

/** One layer on the preview: drag to move, its corner to resize; with the keyboard, arrows, + and -, and Delete. */
export function LayerBox({ layer, url, chosen, onChoose, onChange, onRemove, onMoving }: Props) {
  const drawn = useMemo(() => {
    if (layer.kind !== "words") return undefined;
    const canvas = drawWords(layer, DRAWN, fontOf(), isCaption(layer) ? (0.9 * DRAWN) / layer.size : undefined);
    return { url: canvas.toDataURL(), width: canvas.width };
  }, [layer]);
  const [grab, setGrab] = useState<{ x: number; y: number; from: { x: number; y: number; size: number }; resize: boolean } | null>(null);

  const start = (event: PointerEvent<HTMLElement>, resize: boolean) => {
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    setGrab({ x: event.clientX, y: event.clientY, from: { x: layer.x, y: layer.y, size: layer.size }, resize });
    onChoose();
    onMoving(true);
  };
  const move = (event: PointerEvent<HTMLElement>) => {
    const box = event.currentTarget.closest("[data-frame]")?.getBoundingClientRect();
    if (!grab || !box) return;
    const [dx, dy] = [(event.clientX - grab.x) / box.width, (event.clientY - grab.y) / box.height];
    if (!grab.resize) { onChange({ x: settle(clamp(grab.from.x + dx, 0, 1)), y: settle(clamp(grab.from.y + dy, 0, 1)) }); return; }
    // The middle stays, so the corner moves half of what the width grows.
    const width = widthOf({ ...layer, size: grab.from.size }, drawn, DRAWN);
    onChange({ size: resized(layer, grab.from.size * Math.max(0.1, (width + dx * 2) / Math.max(0.01, width))) });
  };
  const drop = () => { setGrab(null); onMoving(false); };
  const onKeyDown = (event: KeyboardEvent) => {
    const by = event.shiftKey ? 0.05 : 0.01;
    if (event.key === "Delete" || event.key === "Backspace") onRemove();
    else if (event.key === "ArrowLeft") onChange({ x: clamp(layer.x - by, 0, 1) });
    else if (event.key === "ArrowRight") onChange({ x: clamp(layer.x + by, 0, 1) });
    else if (event.key === "ArrowUp") onChange({ y: clamp(layer.y - by, 0, 1) });
    else if (event.key === "ArrowDown") onChange({ y: clamp(layer.y + by, 0, 1) });
    else if (event.key === "+" || event.key === "=") onChange({ size: resized(layer, layer.size * 1.1) });
    else if (event.key === "-") onChange({ size: resized(layer, layer.size / 1.1) });
    else return;
    event.preventDefault();
    event.stopPropagation();
  };

  return <div style={{ left: `${layer.x * 100}%`, top: `${layer.y * 100}%`, width: `${widthOf(layer, drawn, DRAWN) * 100}%` }} className="absolute -translate-x-1/2 -translate-y-1/2">
    <button type="button" aria-pressed={chosen} aria-label={`${layer.kind === "words" ? `${isCaption(layer) ? "Caption" : "Words"}: ${layer.text}` : `Picture: ${layer.name}`}. Arrow keys move it, plus and minus resize it, Delete removes it.`}
      onClick={onChoose} onKeyDown={onKeyDown} onPointerDown={(event) => start(event, false)} onPointerMove={move} onPointerUp={drop} onPointerCancel={drop}
      className={`block w-full cursor-move touch-none rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-white ${chosen ? "ring-1 ring-white" : "hover:ring-1 hover:ring-white/60"}`}>
      {/* Drawn in this page, or a file with a short-lived address: nothing for `next/image` to do. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={layer.kind === "words" ? drawn?.url : url} alt="" draggable={false} className="block w-full select-none" />
    </button>
    {chosen ? <span aria-hidden="true" onPointerDown={(event) => start(event, true)} onPointerMove={move} onPointerUp={drop} onPointerCancel={drop} className="absolute -right-4 -bottom-4 grid size-8 cursor-nwse-resize touch-none place-items-center"><span className="size-3 rounded-pill bg-white shadow" /></span> : null}
  </div>;
}

const resized = (layer: Layer, size: number) => (layer.kind === "words" ? clamp(size, 0.02, 0.4) : clamp(size, 0.04, 1.5));
