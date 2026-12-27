import { expect, test } from "bun:test";

import { sentParts } from "@tara/ui/chat/thread-message";
import { wantsUpload } from "@/lib/chat/attachments";
import { readTextFiles } from "@/lib/chat/files";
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
  expect(sentParts(`What is this?\n\n${line}`)).toEqual({ files: ["sensor.xyz"], words: "What is this?" });
  expect(sentParts(line)).toEqual({ files: ["sensor.xyz"], words: "" });
  expect(sentParts("I wrote [Attached file: x] myself").files).toEqual([]);
});
