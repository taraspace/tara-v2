import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { makeKey } from "@/lib/servers/ssh-key";

test("a key made in the browser is one OpenSSH reads", async () => {
  const made = await makeKey("tara");
  expect(made.publicKey).toMatch(/^ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI\S{43} tara$/);
  if (!Bun.which("ssh-keygen")) return;
  const folder = mkdtempSync(join(tmpdir(), "tara-key-"));
  try {
    const file = join(folder, "key");
    writeFileSync(file, made.privateKey, { mode: 0o600 });
    const read = Bun.spawnSync(["ssh-keygen", "-y", "-P", "", "-f", file]);
    expect(read.stdout.toString().trim().split(" ").slice(0, 2)).toEqual(made.publicKey.split(" ").slice(0, 2));
  } finally { rmSync(folder, { recursive: true, force: true }); }
});
