/**
 * Tara Factory app runner entry: invoked by the core for one registry app action.
 * Reads one JSON request on stdin, loads the app bundle from `appDir`, runs the action through
 * `createAppHandler` with capability calls back to the core's signed capability endpoint, and prints
 * `{result, show?}` (or `{error}`) on stdout. No secrets are logged.
 */
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { compileApp, createAppHandler, signRequest, type AppDefinition, type Capability } from "@tara/app-sdk";

type RequestInput = {
  appDir: string;
  action: string;
  input: Record<string, unknown>;
  account: string;
  appId: string;
  secret: string;
  timestamp: number;
  coreUrl: string;
};

const raw = await new Response(Bun.stdin.stream()).text();
const req = JSON.parse(raw) as RequestInput;
const appPath = join(req.appDir, "app.ts");
const imported = (await import(`${pathToFileURL(appPath).href}?t=${Date.now()}`)) as { default?: unknown };
const app = imported.default as AppDefinition | undefined;
if (!app) throw new Error("app.ts has no default export");
const artifact = compileApp(app);
if (artifact.manifest.id !== req.appId) throw new Error("app id does not match the registry");

const handler = createAppHandler(app, {
  secret: req.secret,
  now: () => req.timestamp,
  capability: async (capability, method, params, account) => {
    const body = JSON.stringify({ capability, method, params });
    const signature = signRequest(req.secret, { appId: req.appId, account, action: "capability", timestamp: req.timestamp, body });
    const response = await fetch(`${req.coreUrl.replace(/\/+$/, "")}/v1/internal/factory/capability`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-tara-app": req.appId,
        "x-tara-account": account,
        "x-tara-timestamp": String(req.timestamp),
        "x-tara-signature": signature,
      },
      body,
    });
    const answer = (await response.json()) as { result?: unknown; error?: string };
    if (!response.ok || answer.error) throw new Error(answer.error ?? "Capability call failed");
    return answer.result;
  },
});

const body = JSON.stringify(req.input);
const signature = signRequest(req.secret, { appId: req.appId, account: req.account, action: req.action, timestamp: req.timestamp, body });
const response = await handler(
  new Request(`http://factory.local/v1/apps/${req.appId}/${req.action}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-tara-app": req.appId,
      "x-tara-account": req.account,
      "x-tara-action": req.action,
      "x-tara-timestamp": String(req.timestamp),
      "x-tara-signature": signature,
    },
    body,
  }),
);
const answer = (await response.json()) as Record<string, unknown>;
if (!response.ok) {
  console.log(JSON.stringify({ error: String(answer.error ?? "The action failed") }));
  process.exit(1);
}
console.log(JSON.stringify(answer));
void (null as unknown as Capability);
