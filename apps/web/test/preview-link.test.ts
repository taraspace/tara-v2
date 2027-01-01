import { describe, expect, test } from "bun:test";
import type { Sandbox } from "@tara/sdk";

import { ownPage, portIn } from "../lib/orbit/preview-link";

const machine = (id: string, status: Sandbox["status"] = "running") => ({ id, status }) as Sandbox;
const fake = (addresses: Record<string, string>, list: Sandbox[]) => ({
  list: async () => list,
  preview: async (id: string, port: number) => {
    if (!addresses[id]) throw new Error("gone");
    return `https://${port}-${addresses[id]}.e2b.app`;
  },
});

describe("a link to a page on a machine", () => {
  test("only a machine's first page, over https, has a port", () => {
    expect(portIn("https://3000-abc1.e2b.app/")).toBe(3000);
    for (const other of ["http://3000-abc1.e2b.app/", "https://3000-abc1.e2b.app/about", "https://3000-abc1.e2b.app.evil.test/", "https://80-abc1.e2b.app/", "https://taraspace.space/", "words"]) expect(portIn(other)).toBeUndefined();
  });

  test("the person's own running machine is found", async () => {
    const own = fake({ one: "abc1", two: "def2" }, [machine("one"), machine("two")]);
    expect(await ownPage("https://3000-def2.e2b.app/", own)).toEqual({ sandboxId: "two", port: 3000 });
  });

  test("a stranger's page, and a machine that has stopped, are not", async () => {
    expect(await ownPage("https://3000-zzz9.e2b.app/", fake({ one: "abc1" }, [machine("gone"), machine("one")]))).toBeUndefined();
    expect(await ownPage("https://3000-abc1.e2b.app/", fake({ one: "abc1" }, [machine("one", "stopped")]))).toBeUndefined();
  });
});
