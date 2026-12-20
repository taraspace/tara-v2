"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

import { ORBIT_SOURCE, inOrbit, orbitPost } from "@/lib/orbit-bridge";

/** Pages of Tara's website whose messages this app listens to (space-separated override). */
const ORBIT_ORIGINS = (process.env.NEXT_PUBLIC_ORBIT_ORIGINS ?? "http://localhost:3000 http://127.0.0.1:3000 https://taraspace.space https://www.taraspace.space").split(/\s+/).filter(Boolean);

/** Orbit's own pages, plus any local development address while not in production. */
function fromOrbit(origin: string): boolean {
  if (ORBIT_ORIGINS.includes(origin)) return true;
  if (process.env.NODE_ENV === "production") return false;
  try {
    const url = new URL(origin);
    return url.protocol === "http:" && (url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname.startsWith("192.168.") || url.hostname.endsWith(".local"));
  } catch {
    return false;
  }
}

/**
 * Runs in the root layout. Says hello to Orbit when framed, listens for Orbit's commands (navigate, theme) from
 * allowed origins only, and refreshes the server components when the sign-in popup finishes.
 */
export function OrbitBridge() {
  const router = useRouter();

  useEffect(() => {
    // The sign-in popup (named "swarm-auth" by `lib/orbit-auth.ts`) lands on "/" after the callback: tell the frame
    // that started it, then close. This also covers Supabase sending the code to "/" instead of the callback URL.
    if (window.name === "swarm-auth" && window.opener) {
      const failed = new URLSearchParams(window.location.search).has("error");
      try {
        window.opener.postMessage({ source: ORBIT_SOURCE, type: "auth-complete", ok: !failed }, window.location.origin);
      } catch {
        /* the opener went away */
      }
      window.close();
      return;
    }
    const embedded = inOrbit();
    if (embedded) {
      document.documentElement.dataset.embed = "orbit";
      orbitPost("ready", { title: document.title });
    }

    const onMessage = (event: MessageEvent) => {
      const data = event.data as { source?: unknown; type?: unknown; path?: unknown; code?: unknown; error?: unknown } | null;
      if (!data || typeof data !== "object") return;
      // The sign-in popup is this same origin and tells the frame when it is done.
      if (event.origin === window.location.origin && data.source === ORBIT_SOURCE && data.type === "auth-complete") {
        router.refresh();
        return;
      }
      if (!embedded || !fromOrbit(event.origin) || data.source !== "tara-orbit") return;
      if (data.type === "orbit:navigate" && typeof data.path === "string" && data.path.startsWith("/")) {
        router.push(data.path);
      } else if (data.type === "orbit:link") {
        // Orbit answered a "Connect Tara" press with a short-lived code (or why it could not).
        const tell = (detail: { ok: boolean; error?: string }) => window.dispatchEvent(new CustomEvent("swarm:link-result", { detail }));
        const code = typeof data.code === "string" ? data.code : "";
        if (!code) {
          tell({ ok: false, error: typeof data.error === "string" ? data.error : "Linking did not start." });
          return;
        }
        void fetch("/api/orbit/link", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }) })
          .then(async (response) => {
            const answer = (await response.json().catch(() => ({}))) as { ok?: boolean; error?: string };
            if (response.ok && answer.ok) {
              tell({ ok: true });
              router.refresh();
            } else {
              tell({ ok: false, error: answer.error ?? "Linking failed." });
            }
          })
          .catch(() => tell({ ok: false, error: "Swarm could not be reached." }));
      }
    };

    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [router]);

  return null;
}
