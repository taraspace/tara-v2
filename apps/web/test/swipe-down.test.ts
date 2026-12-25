import { expect, test } from "bun:test";

import { swipedAway } from "@/lib/orbit/swipe-down";

test("a long pull or a quick flick closes the apps; a short or slow one springs back", () => {
  expect(swipedAway(160, 2000)).toBe(true);
  expect(swipedAway(60, 80)).toBe(true);
  expect(swipedAway(60, 600)).toBe(false);
  expect(swipedAway(12, 10)).toBe(false);
});
