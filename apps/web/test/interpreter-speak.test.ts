import { expect, test } from "bun:test";

import { target } from "../lib/interpreter/speak";

test("a translation goes into the other language of the pair", () => {
  expect(target("th-en", "th")).toBe("en");
  expect(target("th-en", "en")).toBe("th");
  expect(target("th-my", "my")).toBe("th");
  expect(target("en-my", "en")).toBe("my");
});

test("nothing is read for silence, a Burmese-only project or a language outside the pair", () => {
  expect(target("th-en", "none")).toBeNull();
  expect(target("my", "my")).toBeNull();
  expect(target("th-en", "my")).toBeNull();
});
