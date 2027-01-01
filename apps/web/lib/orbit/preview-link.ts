import type { TaraSandboxes } from "@tara/sdk";

/** The port in the address of a page on a machine, `https://PORT-MACHINE.e2b.app/`. Only a first page: the preview shows no other. */
export function portIn(address: string): number | undefined {
  try {
    const url = new URL(address);
    const port = Number(/^(\d{2,5})-[a-z0-9-]+\.e2b\.app$/.exec(url.hostname)?.[1]);
    return url.protocol === "https:" && url.pathname === "/" && !url.search && port >= 1024 && port <= 65535 ? port : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The person's own running machine behind an address. Anyone can have a page on that domain, so the core is asked which
 * addresses are theirs: a stranger's page is never shown inside Taraspace, it goes through the question like any link.
 */
export async function ownPage(address: string, sandboxes: Pick<TaraSandboxes, "list" | "preview">): Promise<{ sandboxId: string; port: number } | undefined> {
  const port = portIn(address);
  if (!port) return undefined;
  const host = new URL(address).hostname;
  const running = (await sandboxes.list()).filter((sandbox) => sandbox.status === "running");
  const found = await Promise.all(running.map((sandbox) => sandboxes.preview(sandbox.id, port).then((url) => new URL(url).hostname === host, () => false)));
  const own = running[found.indexOf(true)];
  return own && { sandboxId: own.id, port };
}
