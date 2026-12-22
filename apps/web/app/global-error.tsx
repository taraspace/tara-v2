"use client";

import { useEffect } from "react";

import "./globals.css";

/** Replaces the root layout when that itself fails, so it brings its own document. */
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => { console.error(error); }, [error]);
  return <html lang="en">
    <body>
      <main className="flex min-h-dvh flex-col items-center justify-center gap-3 p-6 text-center">
        <h1 className="text-xl font-semibold tracking-tight">Something went wrong</h1>
        <button type="button" className="h-10 rounded-lg border border-border px-4 text-sm" onClick={() => retry()}>Try again</button>
      </main>
    </body>
  </html>;
}
