"use client";

import { useEffect } from "react";

import { Button } from "@tara/ui/ui/button";

export default function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => { console.error(error); }, [error]);
  return <main className="flex min-h-dvh flex-col items-center justify-center gap-3 p-6 text-center">
    <h1 className="text-xl font-semibold tracking-tight">Something went wrong</h1>
    <Button type="button" variant="outline" className="h-10" onClick={() => retry()}>Try again</Button>
  </main>;
}
