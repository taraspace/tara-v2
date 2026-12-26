import { expect, test } from "bun:test";
import type { ActionShow, ChatMessage } from "@tara/sdk";

import { linksOf, pictureAsked } from "../lib/orbit/opens";

const message = (id: string, ...opens: ActionShow[]) => ({ id, turn: "t", role: "assistant", text: "", tools: [], at: "", opens }) as ChatMessage;

test("a design made in a reply is linked to by its name, once, where it was last changed", () => {
  const made = message("1", { app: "images", id: "design:spring-post" });
  const changed = message("2", { app: "images", id: "design:spring-post" }, { app: "images", id: "design:spring-post" });
  expect(linksOf(made, [made, changed])).toEqual([]);
  expect(linksOf(changed, [made, changed])).toEqual([{ app: "images", id: "design:spring-post", title: "spring-post" }]);
});

test("a link never repeats an order to draw", () => {
  const drawn = message("1", { app: "images", id: "draw:a red kite" });
  expect(linksOf(drawn, [drawn])).toEqual([{ app: "images", id: "", title: "Images" }]);
});

test("closing, artifacts, apps this version does not know, and older replies have no link", () => {
  const none = message("1", { app: "notes", id: "", action: "close" }, { app: "artifacts", id: "a" }, { app: "not-an-app", id: "x" });
  expect(linksOf(none, [none])).toEqual([]);
  const old = { ...none, opens: undefined };
  expect(linksOf(old, [old])).toEqual([]);
});

test("Tara finds the picture she was asked to open, whoever put it in the chat", () => {
  const theirs = { ...message("1"), role: "user", images: ["a", "b"] } as ChatMessage;
  const hers = { ...message("2"), pictures: [{ id: "f1", space: "s", name: "kite.png" }] } as ChatMessage;
  const find = (id: string) => pictureAsked(id, [theirs, hers], (value) => `/u/${value}`);
  expect(find("picture")).toEqual({ space: "s", id: "f1" });
  expect(find("picture:2")).toEqual({ url: "/u/b" });
  expect(find("picture:f1")).toEqual({ space: "s", id: "f1" });
  expect(find("picture:9")).toBeNull();
  expect(find("picture:other")).toBeNull();
  const opened = message("3", { app: "images", id: "picture", action: "open" });
  expect(linksOf(opened, [opened])).toEqual([]);
});
