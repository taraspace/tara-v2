import { expect, test } from "bun:test";

import { sentParts } from "@tara/ui/chat/thread-message";
import { tableStart, wantsUpload, withUploads } from "@/lib/chat/attachments";
import { readTextFiles, withFiles } from "@/lib/chat/files";
import { sniff } from "@/lib/spaces/client";

const file = (name: string, body: BlobPart) => new File([body], name);

test("any kind of file can go: its bytes decide how, not its ending", async () => {
  // Words go into the message, whatever the file is called.
  for (const name of ["a.py", "Makefile", "notes.zig", "strange.xyz"]) expect(await wantsUpload(file(name, "hello ပုံ"))).toBe(false);
  // Everything else is uploaded for a sandbox to open.
  expect(await wantsUpload(file("firmware.bin", new Uint8Array([1, 0, 2])))).toBe(true);
  expect(await wantsUpload(file("scan.heic", new Uint8Array([0xff, 0xfe, 0x80])))).toBe(true);
  expect(await wantsUpload(file("renamed.txt", new Uint8Array([0x50, 0x4b, 3, 4, 0, 0])))).toBe(true);
  expect(await wantsUpload(file("book.pdf", "%PDF-"))).toBe(true);
  expect(await wantsUpload(file("long.log", "x".repeat(60_001)))).toBe(true);
  const { added, problem } = await readTextFiles([file("Makefile", "all:")], []);
  expect([added[0]?.text, problem]).toEqual(["all:", null]);
});

test("a file with no preview is not shown as text", () => {
  expect(sniff(new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1, 0]))).toBe("application/octet-stream");
  expect(sniff(new TextEncoder().encode("plain words here"))).toBe("text/plain");
});

test("a sent file is shown by its name, without the line written for Tara", () => {
  const line = "[Attached file: sensor.xyz, 1004 bytes, id 078a523a-3369-4168-b8f3-7dc24ed958f1]";
  const sent = { name: "sensor.xyz", size: 1004, id: "078a523a-3369-4168-b8f3-7dc24ed958f1" };
  expect(sentParts(`What is this?\n\n${line}`)).toEqual({ files: [sent], words: "What is this?" });
  expect(sentParts(line)).toEqual({ files: [sent], words: "" });
  expect(sentParts("I wrote [Attached file: x] myself").files).toEqual([]);
});

test("a CSV is uploaded where it can be, and its columns are told with it", async () => {
  const csv = file("jan.csv", "day,price\r\n1,[2]\r\n2,3\r\n3,4\r\n");
  expect(await wantsUpload(csv, true)).toBe(true);
  // A guest or a team has no uploads: its words go into the message.
  expect(await wantsUpload(csv)).toBe(false);
  const start = await tableStart(csv);
  expect(start).toBe("day,price ⏎ 1,_2_ ⏎ 2,3");
  const id = "078a523a-3369-4168-b8f3-7dc24ed958f1";
  const text = withUploads("Look", [{ id: "a", name: "jan.csv", size: 30, progress: 1, state: "ready", attachmentId: id, start }]);
  expect(text).toContain("[First lines: day,price");
  expect(sentParts(text)).toEqual({ files: [{ name: "jan.csv", size: 30, id }], words: "Look" });
});

test("a text file sent as words is a small file in the chat, with its words to open", () => {
  const files = [{ id: "1", name: "a.csv", text: "x,y\n1,2" }, { id: "2", name: "notes.md", text: "```js\n1\n```" }, { id: "3", name: "Makefile", text: "all:" }];
  expect(sentParts(withFiles("Read these", files))).toEqual({ files: files.map(({ name, text }) => ({ name, text })), words: "Read these" });
  // Code someone wrote under their own words is theirs.
  for (const own of ["Fix this code\n```js\n1\n```", "Look at main.py\n```js\n1\n```", "```js\n1\n```"]) expect(sentParts(own)).toEqual({ files: [], words: own });
});
