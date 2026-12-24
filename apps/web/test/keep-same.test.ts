import { expect, test } from "bun:test";

import { keepSame } from "@/lib/keep-same";

const before = { id: "c", messages: [{ id: "1", text: "a", tools: [] as string[] }, { id: "2", text: "b", tools: ["x"] }], turns: [{ id: "t", status: "running" }] };

test("the same content is the same object", () => {
  expect(keepSame(before, structuredClone(before))).toBe(before);
});

test("only what changed is new", () => {
  const next = structuredClone(before);
  next.messages[1].text = "c";
  const kept = keepSame(before, next);
  expect(kept).toEqual(next);
  expect(kept.messages[0]).toBe(before.messages[0]);
  expect(kept.messages[1]).not.toBe(before.messages[1]);
  expect(kept.turns).toBe(before.turns);
});

test("one added at the top, moved or removed leaves the others the same", () => {
  const [one, two] = before.messages;
  const added = keepSame(before.messages, structuredClone([{ id: "0", text: "z", tools: [] }, one, two]));
  expect(added[1]).toBe(one);
  expect(added[2]).toBe(two);
  const swapped = keepSame(before.messages, structuredClone([two, one]));
  expect(swapped).not.toBe(before.messages);
  expect(swapped[0]).toBe(two);
  expect(keepSame(before.messages, structuredClone([one]))).toEqual([one]);
});

test("a field that goes away, comes, or becomes undefined is a change", () => {
  const old = { a: 1, b: undefined as number | undefined };
  expect(keepSame(old, { a: 1 } as typeof old)).not.toBe(old);
  expect(keepSame({ a: 1 }, { b: undefined })).toEqual({ b: undefined });
  expect(keepSame(null, { a: 1 })).toEqual({ a: 1 });
  expect(keepSame([1], { a: 1 } as unknown)).toEqual({ a: 1 });
});
