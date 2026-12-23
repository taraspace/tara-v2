import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { createApp } from "../src/app.ts";
import { createAuth } from "../src/auth.ts";
import type { Db } from "../src/db/index.ts";
import { createHqAuth } from "../src/hq-auth.ts";
import type { Storage } from "../src/uploads/r2.ts";
import * as schema from "../src/db/schema.ts";
import { memoryKv } from "../src/kv.ts";

export const WEB = "http://localhost:3000";
export const DESKTOP = "http://tauri.localhost";
export const HQ = "http://localhost:3200";
const SECRET = "test-secret-that-is-long-enough-123456";

// Creating a database and applying every migration takes seconds, so it is done once, when this file loads.
const migrated = await migratedDatabase();

async function migratedDatabase() {
  const pglite = new PGlite();
  // The API's tables first: some of the core's views read them.
  await migrate(drizzle(pglite, { schema }), { migrationsFolder: fileURLToPath(new URL("../drizzle", import.meta.url)) });
  // HQ sign-in reads who is staff, which the core owns.
  const core = new URL("../../../crates/db/migrations/", import.meta.url);
  await pglite.exec("CREATE SCHEMA core");
  for (const file of readdirSync(core).sort()) await pglite.exec(readFileSync(new URL(file, core), "utf8"));
  const copy = await pglite.dumpDataDir("none");
  await pglite.close();
  return copy;
}

/** The whole API in memory, for tests of it and of the apps that call it. */
export async function testApp(storage?: Storage) {
  return (await testServer(storage)).app;
}

/** The app, with the database under it, and the core's tables beside the API's own. */
export async function testServer(storage?: Storage) {
  // A copy of its own, so nothing one test writes reaches another.
  const pglite = new PGlite({ loadDataDir: migrated });
  const db = drizzle(pglite, { schema });
  const kv = memoryKv();
  const auth = createAuth(db as unknown as Db, kv, { secret: SECRET, webOrigin: WEB, trustedOrigins: [WEB, DESKTOP], ipHeader: "x-tara-ip", passwords: true });
  const hqAuth = createHqAuth(db as unknown as Db, kv, { secret: SECRET, origin: HQ, ipHeader: "x-tara-ip" });
  const app = createApp({ db: db as unknown as Db, auth, hqAuth, kv, storage, config: { webOrigin: WEB, appOrigins: [DESKTOP], adminKey: "test-admin-key-123456" }, log: () => {} });
  return { app, pglite, auth };
}
