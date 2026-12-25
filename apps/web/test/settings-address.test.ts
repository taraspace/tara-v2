import { expect, test } from "bun:test";

import { settingsAddress } from "../lib/settings-address";

const at = (pathname: string, search = "", hash = "") => ({ pathname, search, hash });

test("settings open and close on the page the person is on", () => {
  expect(settingsAddress(at("/chat/abc"), "account")).toBe("/chat/abc?settings=account");
  expect(settingsAddress(at("/chat/abc", "?settings=account"), "usage")).toBe("/chat/abc?settings=usage");
  expect(settingsAddress(at("/chat/abc", "?settings=account"), null)).toBe("/chat/abc");
});

test("the rest of the address stays", () => {
  expect(settingsAddress(at("/chat", "?polar=success&settings=usage", "#top"), null)).toBe("/chat?polar=success#top");
});
