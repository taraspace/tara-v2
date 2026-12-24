/**
 * Where an arrow key goes in a row or list that Tab stops at only once: the next place, or null when the key is not for
 * moving. A row goes round at its ends; a list stops there.
 */
export function stepTo(key: string, at: number, size: number, way: "horizontal" | "vertical"): number | null {
  if (size === 0 || at < 0) return null;
  if (key === "Home") return 0;
  if (key === "End") return size - 1;
  const by = way === "vertical" ? { ArrowDown: 1, ArrowUp: -1 }[key] : { ArrowRight: 1, ArrowLeft: -1 }[key];
  if (!by) return null;
  return way === "vertical" ? Math.min(size - 1, Math.max(0, at + by)) : (at + by + size) % size;
}
