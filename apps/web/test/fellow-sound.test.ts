import { describe, expect, test } from "bun:test";
import { newFellowRun } from "@/lib/fellow-sound";

describe("a Fellow's run notification", () => {
  test("only a higher run count is a new run", () => {
    const before = new Map([["a", 2], ["b", 0]]);
    expect(newFellowRun(null, [{ id: "a", runs: 2 }])).toBe(false);
    expect(newFellowRun(before, [{ id: "a", runs: 2 }, { id: "b", runs: 0 }])).toBe(false);
    expect(newFellowRun(before, [{ id: "a", runs: 3 }, { id: "b", runs: 0 }])).toBe(true);
    expect(newFellowRun(before, [{ id: "a", runs: 2 }, { id: "new", runs: 1 }])).toBe(false);
  });
});
