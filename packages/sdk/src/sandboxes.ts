/** Linux machines on the core that run code in any language, paid by the second from credit. */
import type { TaraChatOptions } from "./chat";
import { refusal, TaraError } from "./index";

export type Sandbox = {
  id: string;
  status: "starting" | "running" | "stopped" | "failed";
  cpu_count: number;
  memory_mb: number;
  /** Millionths of a dollar per second. */
  rate: number;
  /** Wallet units: 1000 = $1. `charged` is null until it has stopped and been settled. */
  reserved: number;
  charged: number | null;
  created_at: string;
  expires_at: string | null;
  ended_at: string | null;
};
export type SandboxInfo = {
  available: boolean;
  cpu_count: number;
  memory_mb: number;
  rate: number;
  min_seconds: number;
  default_seconds: number;
  max_seconds: number;
  max_command_seconds: number;
  max_per_account: number;
};
export type SandboxOutput = { stdout: string; stderr: string; exit_code: number | null; truncated: boolean; duration_ms: number };

/** `token` gives a session token or an API key. */
export function createTaraSandboxes({ baseUrl, token, fetch: send = (input, init) => fetch(input, init) }: TaraChatOptions) {
  const base = baseUrl.replace(/\/+$/, "");

  async function request(path: string, method = "GET", body?: BodyInit, type?: string) {
    const headers: Record<string, string> = { authorization: `Bearer ${await token()}` };
    if (type) headers["content-type"] = type;
    const response = await send(`${base}/v1/sandboxes${path}`, { method, headers, body });
    if (!response.ok) throw await refusal(response);
    return response;
  }

  const one = (id: string) => `/${encodeURIComponent(id)}`;
  const file = (id: string, path: string) => `${one(id)}/files?path=${encodeURIComponent(path)}`;
  const post = (path: string, body: unknown) => request(path, "POST", JSON.stringify(body), "application/json");

  return {
    info: async () => (await (await request("/info")).json()) as SandboxInfo,
    list: async () => ((await (await request("")).json()) as { sandboxes: Sandbox[] }).sandboxes,
    get: async (id: string) => (await (await request(one(id))).json()) as Sandbox,
    /** Holds credit for the whole time asked for; the unused part comes back when it stops. */
    start: async (seconds?: number) => (await (await post("", { timeout_seconds: seconds })).json()) as Sandbox,
    stop: async (id: string) => (await (await request(one(id), "DELETE")).json()) as Sandbox,
    exec: async (id: string, command: string, options: { cwd?: string; seconds?: number } = {}) =>
      (await (await post(`${one(id)}/exec`, { command, cwd: options.cwd, timeout_seconds: options.seconds })).json()) as SandboxOutput,
    readFile: async (id: string, path: string) => (await request(file(id, path))).arrayBuffer(),
    writeFile: async (id: string, path: string, content: string | ArrayBuffer | Blob) =>
      ((await (await request(file(id, path), "PUT", content, "application/octet-stream")).json()) as { path: string }).path,
    /** The public address of a server on `port`: anyone who has it can open it while the sandbox runs. */
    /** A terminal: server-sent events `pid`, `data` (base64), `exit` and `fail`. Pass the pid to join a shell again. */
    terminal: async (id: string, options: { pid?: number; cols: number; rows: number; signal?: AbortSignal }) => {
      const query = new URLSearchParams({ cols: String(options.cols), rows: String(options.rows), ...(options.pid ? { pid: String(options.pid) } : {}) });
      const headers = { authorization: `Bearer ${await token()}`, accept: "text/event-stream" };
      const response = await send(`${base}/v1/sandboxes${one(id)}/terminal?${query}`, { headers, signal: options.signal });
      if (!response.ok || !response.body) throw new TaraError(response.status, `The terminal did not open (${response.status})`);
      return response.body;
    },
    /** `data` is base64 of what was typed. */
    typeInto: async (id: string, pid: number, data: string) => void (await post(`${one(id)}/terminal/input`, { pid, data })),
    resizeTerminal: async (id: string, pid: number, cols: number, rows: number) => void (await post(`${one(id)}/terminal/size`, { pid, cols, rows })),
    preview: async (id: string, port: number) => ((await (await request(`${one(id)}/ports/${port}`)).json()) as { url: string }).url,
  };
}

export type TaraSandboxes = ReturnType<typeof createTaraSandboxes>;
