import { describe, expect, test } from "bun:test";

import { letter } from "@tara/ui/chat/ask-card";
import { asTyped, mentionQuery, peopleFor } from "../components/chat/project-mention";

const who = (tag: string, name = tag) => ({ id: tag, name, tag });

describe("naming people with @", () => {
  test("the word being typed is a tag, dashes and all", () => {
    expect(mentionQuery("say hi to @ko")).toBe("ko");
    expect(mentionQuery("say hi to @aung-ko_1")).toBe("aung-ko_1");
    expect(mentionQuery("say hi to @koko now")).toBeUndefined();
    expect(mentionQuery("mail me@koko")).toBeUndefined();
  });

  test("the exact tag leads, so nobody similar is written to by mistake", () => {
    expect(peopleFor([who("kokoaung")], [who("koko")], "koko").map((p) => p.tag)).toEqual(["koko", "kokoaung"]);
  });

  test("people they already write with come first and once, found by name too", () => {
    expect(peopleFor([who("mimi", "Koko Mimi")], [who("koko9"), who("mimi", "Koko Mimi")], "Ko").map((p) => p.tag)).toEqual(["mimi", "koko9"]);
  });

  test("Enter before the search is back never takes someone similar", () => {
    expect(asTyped([who("kokoaung")], "koko", true)).toBe(true);
    expect(asTyped([who("kokoaung")], "koko", false)).toBe(false);
    expect(asTyped([who("koko")], "Koko", false)).toBe(true);
  });

  test("an answer to an earlier word is not shown for this one", () => {
    expect(peopleFor([], [who("koko")], "thiri")).toEqual([]);
  });
});

describe("the card for a message Tara wrote", () => {
  test("shows who and what, with every tag written the same way", () => {
    expect(letter("send_message", { to: ["koko", "@mimi"], body: "Hi!" })).toEqual({ to: "@koko, @mimi", subject: "", body: "Hi!" });
  });

  test("anything it cannot show in full keeps the full card", () => {
    expect(letter("send_message", { to: ["koko"], body: "Hi!", extra: 1 })).toBeNull();
    expect(letter("send_message", { to: "koko", body: "Hi!" })).toBeNull();
    expect(letter("reply_message", { threadId: "t", body: "Hi!" })).toBeNull();
  });
});
