import { expect, test } from "bun:test";
import type { ChatMessage } from "@tara/sdk";

import { filesOf } from "@/lib/orbit/opens";

const said = (text: string, files: [string, string][] = []) => ({ role: "assistant", text, files: files.map(([id, name]) => ({ id, space: "s", name })) }) as unknown as ChatMessage;
const names = (all: ChatMessage[], at = all.length - 1) => filesOf(all[at], all).map(({ id }) => id);

test("the cards are at the end of a reply, for the files it speaks of", () => {
  const steps = [said("Looking.", [["1", "look.mp4"]]), said("", [["2", "dress.pdf"], ["3", "dress.glb"]])];
  expect(names([...steps, said("Open dress.pdf and dress.glb.")])).toEqual(["2", "3"]);
  expect(names([...steps, said("All done.")])).toEqual(["1", "2", "3"]);
  expect(names([...steps, said("All done.")], 0)).toEqual([]);
  expect(names([said("", [["1", "dress.pdf"]]), said("", [["2", "dress.pdf"]]), said("dress.pdf")])).toEqual(["2"]);
});
