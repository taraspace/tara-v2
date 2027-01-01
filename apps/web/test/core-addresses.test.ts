import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const config = readFileSync(join(import.meta.dir, "../next.config.ts"), "utf8");

// Without a line of its own an address goes to the sign-in service, which answers 401 to everyone.
test("what the screens ask of the core reaches the core", () => {
  for (const path of ["/v1/background-jobs", "/v1/background-jobs/:path*", "/v1/code/:path*", "/v1/deployments/:path*", "/v1/designs/:path*", "/v1/apps/:path*", "/v1/chats/:path*", "/v1/sandboxes/:path*"]) {
    expect(config).toContain(`{ source: "${path}", destination: \`\${core}${path}\` }`);
  }
});
