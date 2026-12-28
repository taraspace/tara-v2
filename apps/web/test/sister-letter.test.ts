import { expect, test } from "bun:test";

import { APP_IDS, searchApps } from "@/lib/orbit/apps";
import { opensLetter } from "@/lib/orbit/sister-letter";

test("the secret words open the letter and hide no app", () => {
  expect(opensLetter("  Little   Sister ")).toBe(true);
  for (const words of ["", "sister", "tara", "little sister app"]) expect(opensLetter(words)).toBe(false);
  for (const words of ["little sister", "dear tara", "letter to tara"]) expect(searchApps(words, APP_IDS)).toEqual([]);
});
