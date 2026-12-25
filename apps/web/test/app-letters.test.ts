import { expect, test } from "bun:test";

import { APP_IDS, APP_LETTERS, appsUnder } from "@/lib/orbit/apps";

test("every app is under exactly one letter, and no letter is empty", () => {
  const found = APP_LETTERS.flatMap(appsUnder);
  expect(found.toSorted()).toEqual([...APP_IDS].toSorted());
  expect(APP_LETTERS.every((letter) => /^[A-Z]$/.test(letter) && appsUnder(letter).length > 0)).toBe(true);
});
