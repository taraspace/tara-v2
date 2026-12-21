import { createApp } from "./app.ts";
import { createAuth } from "./auth.ts";
import { connect } from "./db/index.ts";
import { createHqAuth } from "./hq-auth.ts";
import { redisKv } from "./kv.ts";
import { folderStorage, MAX_UPLOAD_BYTES, r2Storage } from "./uploads/r2.ts";

const env = (name: string) => process.env[name]?.trim() || undefined;
function required(name: string, min = 1) {
  const value = env(name);
  if (!value || value.length < min) throw new Error(`${name} must be set${min > 1 ? ` (at least ${min} characters)` : ""}`);
  return value;
}

const webOrigin = new URL(env("WEB_ORIGIN") ?? "http://localhost:3000").origin;
/** Where the desktop app's pages come from. */
const appOrigins = ["tauri://localhost", "http://tauri.localhost"];
const proxyHeader = env("CLIENT_IP_HEADER");
const adminKey = env("ADMIN_KEY");
if (adminKey && adminKey.length < 16) throw new Error("ADMIN_KEY must be at least 16 characters");
const clientId = env("GOOGLE_CLIENT_ID");
const clientSecret = env("GOOGLE_CLIENT_SECRET");

const { db, close } = connect(required("DATABASE_URL"));
const kv = redisKv(required("REDIS_URL"));
await kv.ping();
const ipHeader = proxyHeader ?? "x-tara-ip";
const auth = createAuth(db, kv, {
  secret: required("BETTER_AUTH_SECRET", 32),
  webOrigin,
  trustedOrigins: [webOrigin, ...appOrigins],
  google: clientId && clientSecret ? { clientId, clientSecret } : undefined,
  ipHeader,
});
// Where HQ's pages are served from. Without it there is no HQ sign-in.
const hqOrigin = env("HQ_ORIGIN");
const secret = required("BETTER_AUTH_SECRET", 32);
const hqAuth = hqOrigin ? createHqAuth(db, kv, { secret, origin: new URL(hqOrigin).origin, ipHeader }) : undefined;
// Chat uploads (R2). Absent without all four, and the rest of the API stays up.
const r2Account = env("CLOUDFLARE_R2_ACCOUNT_ID");
const r2Key = env("CLOUDFLARE_R2_ACCESS_KEY_ID");
const r2Secret = env("CLOUDFLARE_R2_SECRET_ACCESS_KEY");
const r2Bucket = env("CLOUDFLARE_R2_BUCKET");
const uploadsDir = env("UPLOADS_DIR");
const storage = r2Account && r2Key && r2Secret && r2Bucket
  ? r2Storage({ accountId: r2Account, accessKeyId: r2Key, secretAccessKey: r2Secret, bucket: r2Bucket })
  : uploadsDir ? folderStorage(uploadsDir) : undefined;
const handle = createApp({ db, auth, hqAuth, kv, storage, config: { webOrigin, appOrigins, adminKey } });

const server = Bun.serve({
  port: Number(env("PORT") ?? 4871),
  hostname: env("HOST") ?? "127.0.0.1",
  // Room above the largest upload, so the app answers "too large" itself instead of the connection being cut.
  maxRequestBodySize: 2 * MAX_UPLOAD_BYTES,
  fetch(request, self) {
    // Without a proxy header, the address is the connection's own; a header sent by the caller is overwritten.
    if (!proxyHeader) request.headers.set(ipHeader, self.requestIP(request)?.address ?? "unknown");
    return handle(request);
  },
});
console.log(`api listening on ${server.url} (Google sign-in ${clientId && clientSecret ? "on" : "off: set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET"})`);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, async () => {
    await server.stop();
    kv.close();
    await close();
    process.exit(0);
  });
}
