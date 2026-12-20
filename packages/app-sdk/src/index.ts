/**
 * @tara/app-sdk: the contract user-built Orbit apps speak.
 *
 * Write one `app.ts` with `defineApp(...)`, compile it with `compileApp` (or `bun run tara:lint <dir>`),
 * and publish the artifact to the core's registry. The core turns each action into `/v1/apps/{id}/{action}`,
 * a CLI command, an SDK call, an MCP tool and a Tara chat tool — with `area`, `ask_first` and `show` taken
 * from this artifact. Handlers run in the hosted runtime (`serveApp`) and get only the capabilities declared
 * in the manifest, checked by the core.
 */
import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export const CAPABILITIES = ["identity", "storage", "wallet", "gateway", "spaces", "realtime", "core.actions"] as const;
export type Capability = (typeof CAPABILITIES)[number];

export const GROUPS = ["everyday", "people", "cloud", "tara", "more"] as const;
export type Group = (typeof GROUPS)[number];

export const MAX_ACTIONS = 32;
export const ARTIFACT_FORMAT = "tara.orbit.app/v1" as const;
const KEBAB = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const SNAKE = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/;
const ICON = /^[A-Z][A-Za-z0-9]*$/;

export type JsonSchema = {
  type: "object";
  properties: Record<string, unknown>;
  required?: string[];
  additionalProperties?: boolean;
  [key: string]: unknown;
};

export type AppManifest = {
  id: string;
  name: string;
  description: string;
  keywords: string[];
  group: Group;
  icon: string;
  needsAccount?: boolean;
  screen?: boolean;
  /** What the app may ask the core for. The core enforces this list; nothing else is reachable. */
  capabilities: Capability[];
};

export type CapabilityContext = {
  account: string;
  appId: string;
  capabilities: readonly Capability[];
  /** Called by the hosted runtime after the core has checked the signature. */
  request: (capability: Capability, method: string, params: Record<string, unknown>) => Promise<unknown>;
};

export type ActionDefinition<Input = Record<string, unknown>, Output = unknown> = {
  /** Snake_case name inside the app; the tool name becomes `<app_id>_<action>`. */
  action: string;
  description: string;
  inputSchema: JsonSchema;
  /** Explicit: any action that changes data, spends credit or sends something must say true. */
  askFirst: boolean;
  /** Optional dotted path into the result that Orbit opens as the app's screen id (for example "item.id"). */
  show?: string;
  /** The hosted handler. Omitted for a declarative action the app does not run here. */
  run?: (input: Input, ctx: CapabilityContext) => Promise<Output> | Output;
};

export type AppDefinition = {
  manifest: AppManifest;
  actions: ActionDefinition[];
};

export type CompiledAction = {
  name: string;
  action: string;
  description: string;
  input_schema: JsonSchema;
  ask_first: boolean;
  show?: string;
};

export type AppArtifact = {
  format: typeof ARTIFACT_FORMAT;
  manifest: AppManifest & { needs_account: boolean; screen: boolean };
  actions: CompiledAction[];
  capabilities: Capability[];
  hash: `sha256:${string}`;
};

/** Declares an app. Validation happens in `compileApp` so errors list every problem at once. */
export function defineApp(definition: AppDefinition): AppDefinition {
  return definition;
}

const snakeId = (id: string) => id.replace(/-/g, "_");

/** Deterministic JSON: object keys sorted, no whitespace. Same bytes in TS and Rust. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(",")}}`;
}

export function sha256(text: string): `sha256:${string}` {
  return `sha256:${createHash("sha256").update(text, "utf8").digest("hex")}`;
}

export function validateManifest(manifest: unknown): string[] {
  const problems: string[] = [];
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) return ["manifest must be an object"];
  const m = manifest as Record<string, unknown>;
  const known = new Set(["id", "name", "description", "keywords", "group", "icon", "needsAccount", "screen", "capabilities"]);
  for (const key of Object.keys(m)) if (!known.has(key)) problems.push(`unknown manifest field "${key}"`);
  if (typeof m.id !== "string" || m.id.length < 2 || m.id.length > 40 || !KEBAB.test(m.id)) problems.push("id must be 2 to 40 lowercase letters, digits or single hyphens");
  if (typeof m.name !== "string" || !m.name.trim() || m.name.length > 60) problems.push("name must be 1 to 60 characters");
  if (typeof m.description !== "string" || !m.description.trim() || m.description.length > 240) problems.push("description must be 1 to 240 characters");
  if (!Array.isArray(m.keywords) || m.keywords.length < 1 || m.keywords.length > 20) problems.push("keywords must have 1 to 20 entries");
  else {
    const seen = new Set<string>();
    for (const keyword of m.keywords) {
      if (typeof keyword !== "string" || !keyword.trim() || keyword.trim() !== keyword || keyword.length > 40) problems.push(`keyword ${JSON.stringify(keyword)} must be 1 to 40 trimmed characters`);
      else if (seen.has(keyword.toLowerCase())) problems.push(`keyword "${keyword}" is repeated`);
      else seen.add(keyword.toLowerCase());
    }
  }
  if (typeof m.group !== "string" || !(GROUPS as readonly string[]).includes(m.group)) problems.push(`group must be one of ${GROUPS.join(", ")}`);
  if (typeof m.icon !== "string" || !ICON.test(m.icon)) problems.push("icon must be a PascalCase Lucide icon name");
  for (const flag of ["needsAccount", "screen"]) if (m[flag] !== undefined && typeof m[flag] !== "boolean") problems.push(`${flag} must be true or false`);
  if (!Array.isArray(m.capabilities)) problems.push("capabilities must be an array (use [] if the app needs none)");
  else {
    const seen = new Set<string>();
    for (const capability of m.capabilities) {
      if (typeof capability !== "string" || !(CAPABILITIES as readonly string[]).includes(capability)) problems.push(`unknown capability ${JSON.stringify(capability)}; allowed: ${CAPABILITIES.join(", ")}`);
      else if (seen.has(capability)) problems.push(`capability "${capability}" is repeated`);
      else seen.add(capability);
    }
  }
  return problems;
}

export function validateActions(manifestId: string, actions: unknown): string[] {
  const problems: string[] = [];
  if (!Array.isArray(actions) || actions.length === 0) return ["an app needs at least one action"];
  if (actions.length > MAX_ACTIONS) problems.push(`an app may have at most ${MAX_ACTIONS} actions; merge overlapping ones so discovery stays sharp`);
  const seen = new Set<string>();
  for (const [index, raw] of actions.entries()) {
    const label = `action[${index}]`;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      problems.push(`${label} must be an object`);
      continue;
    }
    const a = raw as Record<string, unknown>;
    const action = a.action;
    if (typeof action !== "string" || !SNAKE.test(action) || action.length > 60) problems.push(`${label}: action must be snake_case (up to 60 characters)`);
    else if (seen.has(action)) problems.push(`action "${action}" is used twice`);
    else seen.add(action);
    if (typeof a.description !== "string" || !a.description.trim() || a.description.length > 500) problems.push(`${label}: description must be 1 to 500 characters`);
    if (typeof a.askFirst !== "boolean") problems.push(`${label}: askFirst must be true or false (it has no default)`);
    if (a.show !== undefined) {
      if (typeof a.show !== "string" || !/^[A-Za-z0-9_.-]{1,64}$/.test(a.show)) problems.push(`${label}: show must be a dotted result path such as "item.id"`);
    }
    const schema = a.inputSchema as Record<string, unknown> | undefined;
    if (!schema || typeof schema !== "object" || schema.type !== "object" || !schema.properties || typeof schema.properties !== "object" || Array.isArray(schema.properties)) {
      problems.push(`${label}: inputSchema must be a JSON Schema object with type "object" and a properties object`);
    }
    if (typeof action === "string" && !/^[a-z]/.test(action)) problems.push(`${label}: action must start with a letter`);
    void manifestId;
  }
  return problems;
}

/** Validates and compiles an app definition into the portable registry artifact the core reads. */
export function compileApp(app: AppDefinition): AppArtifact {
  if (!app || typeof app !== "object") throw new Error("app must be an object");
  const problems = [...validateManifest(app.manifest), ...validateActions(app.manifest?.id ?? "", app.actions)];
  if (app.manifest && typeof app.manifest.id === "string") {
    for (const action of app.actions ?? []) {
      if (action && typeof action.action === "string" && !SNAKE.test(action.action)) continue;
      if (action && action.askFirst === true && typeof action.description === "string" && action.description.length < 12) {
        problems.push(`action "${action.action}": an ask-first action needs a description that says what it changes`);
      }
    }
  }
  if (problems.length > 0) throw new Error(`invalid Orbit app:\n- ${problems.join("\n- ")}`);
  const m = app.manifest;
  const manifest = {
    id: m.id,
    name: m.name,
    description: m.description,
    keywords: [...m.keywords],
    group: m.group,
    icon: m.icon,
    needs_account: m.needsAccount ?? true,
    screen: m.screen ?? true,
    capabilities: [...m.capabilities],
  };
  const actions: CompiledAction[] = app.actions.map((a) => ({
    name: `${snakeId(m.id)}_${a.action}`,
    action: a.action,
    description: a.description,
    input_schema: a.inputSchema,
    ask_first: a.askFirst,
    ...(a.show !== undefined ? { show: a.show } : {}),
  }));
  const body = { format: ARTIFACT_FORMAT, manifest, actions, capabilities: [...m.capabilities] };
  return { ...body, hash: sha256(canonicalJson(body)) };
}

/** Reads and verifies an artifact JSON (hash included). */
export function parseArtifact(value: unknown): AppArtifact {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("artifact must be an object");
  const artifact = value as AppArtifact;
  if (artifact.format !== ARTIFACT_FORMAT) throw new Error(`unsupported artifact format ${JSON.stringify(artifact.format)}`);
  if (!/^sha256:[0-9a-f]{64}$/.test(artifact.hash ?? "")) throw new Error("artifact hash must be sha256:<64 hex>");
  const m = artifact.manifest;
  const forValidation = m
    ? { id: m.id, name: m.name, description: m.description, keywords: m.keywords, group: m.group, icon: m.icon, needsAccount: m.needs_account, screen: m.screen, capabilities: artifact.capabilities }
    : {};
  const problems = [...validateManifest(forValidation), ...validateActions(m?.id ?? "", artifact.actions?.map((a) => ({ ...a, askFirst: a.ask_first, inputSchema: a.input_schema })))];
  if (problems.length > 0) throw new Error(`invalid artifact:\n- ${problems.join("\n- ")}`);
  const body = { format: artifact.format, manifest: m, actions: artifact.actions, capabilities: artifact.capabilities };
  if (sha256(canonicalJson(body)) !== artifact.hash) throw new Error("artifact hash does not match its contents");
  return artifact;
}

export type SignatureHeaders = {
  appId: string;
  account: string;
  action: string;
  timestamp: number;
  body: string;
};

/** HMAC-SHA256 over `${timestamp}\n${appId}\n${account}\n${action}\n${body}` (same as `tara_app_kit`). */
export function signRequest(secret: string, request: SignatureHeaders): string {
  return createHmac("sha256", secret)
    .update(`${request.timestamp}\n${request.appId}\n${request.account}\n${request.action}\n${request.body}`, "utf8")
    .digest("hex");
}

/** Verifies a core-to-app request. Rejects old timestamps and constant-time compares the signature. */
export function verifyRequest(secret: string, request: SignatureHeaders, signature: string, now = Math.floor(Date.now() / 1000), maxSkew = 300): boolean {
  if (!Number.isInteger(request.timestamp) || Math.abs(now - request.timestamp) > maxSkew) return false;
  if (!/^[0-9a-f]{64}$/.test(signature)) return false;
  const expected = signRequest(secret, request);
  return timingSafeEqual(Buffer.from(expected, "utf8"), Buffer.from(signature, "utf8"));
}

/** Looks up a dotted path (`"item.id"`) in an action result; returns undefined when it is not a string/number. */
export function showId(result: unknown, path: string): string | undefined {
  let value: unknown = result;
  for (const part of path.split(".")) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
    value = (value as Record<string, unknown>)[part];
  }
  if (typeof value === "string" && value.length > 0 && value.length <= 120) return value;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return undefined;
}

/**
 * The hosted runtime: a fetch handler that verifies the core's signature, runs one action and returns
 * `{result, show?}`. Mount it on Bun/Node/Cloudflare with the same `TARA_APP_SECRET` the core holds.
 */
export function createAppHandler(
  app: AppDefinition,
  options: {
    secret: string;
    now?: () => number;
    /** Local preview/test capability resolver. The Tara runtime supplies the real capability host. */
    capability?: (capability: Capability, method: string, params: Record<string, unknown>, account: string) => Promise<unknown>;
  },
): (request: Request) => Promise<Response> {
  const compiled = compileApp(app);
  const actions = new Map(app.actions.map((action) => [action.action, action]));
  const now = options.now ?? (() => Math.floor(Date.now() / 1000));
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

  return async (request: Request) => {
    const appId = request.headers.get("x-tara-app");
    const account = request.headers.get("x-tara-account");
    const action = request.headers.get("x-tara-action");
    const timestamp = Number(request.headers.get("x-tara-timestamp"));
    const signature = request.headers.get("x-tara-signature") ?? "";
    if (!appId || !account || !action || !Number.isInteger(timestamp)) return json(401, { error: "Missing capability headers" });
    if (appId !== compiled.manifest.id) return json(401, { error: "Wrong app" });
    const body = await request.text();
    if (body.length > 1_000_000) return json(413, { error: "Arguments are too large" });
    if (!verifyRequest(options.secret, { appId, account, action, timestamp, body }, signature, now())) return json(401, { error: "Invalid or expired signature" });
    const handler = actions.get(action);
    if (!handler) return json(404, { error: "There is no such action" });
    if (!handler.run) return json(501, { error: "This action has no handler in the hosted runtime" });
    let input: Record<string, unknown>;
    try {
      input = JSON.parse(body || "{}") as Record<string, unknown>;
    } catch {
      return json(400, { error: "Arguments must be JSON" });
    }
    if (!input || typeof input !== "object" || Array.isArray(input)) return json(400, { error: "Arguments must be a JSON object" });
    const ctx: CapabilityContext = {
      account,
      appId,
      capabilities: compiled.capabilities,
      request: async (capability, method, params) => {
        if (!compiled.capabilities.includes(capability)) throw new Error(`Capability "${capability}" is not declared by this app`);
        if (!options.capability) throw new Error("Capability host is not connected in this runtime");
        return options.capability(capability, method, params, account);
      },
    };
    try {
      const result = await handler.run(input, ctx);
      const id = handler.show ? showId(result, handler.show) : undefined;
      return json(200, id === undefined ? { result } : { result, show: { app: appId, id } });
    } catch (failure) {
      return json(400, { error: failure instanceof Error ? failure.message : "The action failed" });
    }
  };
}
