const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;
const idOf = (value: unknown) => (isObject(value) && typeof value.id === "string" ? value.id : undefined);

/**
 * `next`, with every part that equals `before` replaced by the old object itself, so what is drawn from it is not
 * drawn again. All the same: `before` is returned. For plain JSON; things with an `id` are matched by it, so one added
 * at the top does not make the rest look new.
 */
export function keepSame<T>(before: unknown, next: T): T {
  if (Object.is(before, next)) return next;
  if (!isObject(before) || !isObject(next)) return next;
  if (Array.isArray(next)) {
    if (!Array.isArray(before)) return next;
    const byId = new Map<string, unknown>();
    for (const item of before) {
      const id = idOf(item);
      if (id !== undefined) byId.set(id, item);
    }
    const kept = next.map((item: unknown, at) => {
      const id = idOf(item);
      return keepSame(id === undefined ? before[at] : byId.get(id), item);
    });
    return (kept.length === before.length && kept.every((item, at) => Object.is(item, before[at])) ? before : kept) as T;
  }
  if (Array.isArray(before)) return next;
  const keys = Object.keys(next);
  let same = keys.length === Object.keys(before).length;
  const kept: Record<string, unknown> = {};
  for (const key of keys) {
    kept[key] = keepSame(before[key], (next as Record<string, unknown>)[key]);
    if (!(key in before) || !Object.is(kept[key], before[key])) same = false;
  }
  return (same ? before : kept) as T;
}
