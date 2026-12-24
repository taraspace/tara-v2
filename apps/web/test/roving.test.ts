import { expect, test } from "bun:test";

import { stepTo } from "../lib/roving";

test("a list moves up and down and stops at its ends", () => {
  expect(stepTo("ArrowDown", 0, 3, "vertical")).toBe(1);
  expect(stepTo("ArrowDown", 2, 3, "vertical")).toBe(2);
  expect(stepTo("ArrowUp", 0, 3, "vertical")).toBe(0);
  expect(stepTo("End", 0, 3, "vertical")).toBe(2);
  expect(stepTo("Home", 2, 3, "vertical")).toBe(0);
});

test("a row of tabs moves left and right and goes round", () => {
  expect(stepTo("ArrowRight", 2, 3, "horizontal")).toBe(0);
  expect(stepTo("ArrowLeft", 0, 3, "horizontal")).toBe(2);
});

test("other keys, the other direction and an empty list are left alone", () => {
  expect(stepTo("Enter", 0, 3, "vertical")).toBeNull();
  expect(stepTo("ArrowRight", 0, 3, "vertical")).toBeNull();
  expect(stepTo("ArrowDown", 0, 3, "horizontal")).toBeNull();
  expect(stepTo("Home", 0, 0, "vertical")).toBeNull();
  expect(stepTo("ArrowDown", -1, 3, "vertical")).toBeNull();
});
