// Public numbers about the repository, read from GitHub's own API (no key, public repo).
// Nothing is typed in by hand; if GitHub does not answer, the page says so.
export const REPO = "taraspace/tara-v2";
export const REPO_URL = `https://github.com/${REPO}`;

export type Language = { name: string; bytes: number; share: number };
export type Deploy = { sha: string; message: string; mergedAt: string; liveAt: string; seconds: number };

async function gh<T>(path: string): Promise<T | null> {
  try {
    const res = await fetch(`https://api.github.com/repos/${REPO}${path}`, {
      headers: { Accept: "application/vnd.github+json" },
      next: { revalidate: 600 },
    });
    return res.ok ? ((await res.json()) as T) : null;
  } catch {
    return null;
  }
}

export async function getLanguages(): Promise<Language[] | null> {
  const data = await gh<Record<string, number>>("/languages");
  if (!data) return null;
  const total = Object.values(data).reduce((a, b) => a + b, 0) || 1;
  return Object.entries(data)
    .map(([name, bytes]) => ({ name, bytes, share: bytes / total }))
    .sort((a, b) => b.bytes - a.bytes);
}

type Run = {
  head_sha: string; conclusion: string | null; updated_at: string;
  head_commit: { message: string; timestamp: string } | null;
};

/** Successful production deploys on main: from the commit landing to the deploy finishing. */
export async function getDeploys(): Promise<Deploy[] | null> {
  const data = await gh<{ workflow_runs: Run[] }>("/actions/workflows/deploy.yml/runs?branch=main&status=success&per_page=30");
  if (!data) return null;
  return data.workflow_runs
    .filter((r) => r.head_commit)
    .map((r) => ({
      sha: r.head_sha,
      message: r.head_commit!.message.split("\n")[0],
      mergedAt: r.head_commit!.timestamp,
      liveAt: r.updated_at,
      seconds: Math.max(0, (Date.parse(r.updated_at) - Date.parse(r.head_commit!.timestamp)) / 1000),
    }));
}

export function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : 0;
}

export function duration(seconds: number): string {
  const s = Math.round(seconds);
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;
  return `${Math.floor(s / 3600)}h ${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}m`;
}
