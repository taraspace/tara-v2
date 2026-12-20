"use client";

import { useState } from "react";

type Reading = { id: string; title: string; summary: string; traits: string[]; element: string };

/**
 * AstroGuru's Tara Factory screen. The frame passes `call(action, input)` (the core's
 * `/v1/apps/astroguru/<action>` call with the person's session) and `show(id)` to open a result.
 */
export function AstroGuruScreen({ call, show }: { call: (action: string, input: Record<string, unknown>) => Promise<{ result?: { reading?: Reading }; error?: string }>; show?: (id: string) => void }) {
  const [name, setName] = useState("");
  const [birthDate, setBirthDate] = useState("");
  const [birthTime, setBirthTime] = useState("");
  const [birthPlace, setBirthPlace] = useState("");
  const [reading, setReading] = useState<Reading | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setProblem(null);
    try {
      const answer = await call("submit", { name, birthDate, birthTime, birthPlace });
      if (answer.error || !answer.result?.reading) throw new Error(answer.error ?? "The reading could not be made.");
      setReading(answer.result.reading);
      show?.(answer.result.reading.id);
    } catch (failure) {
      setProblem(failure instanceof Error ? failure.message : "The reading could not be made.");
    } finally {
      setBusy(false);
    }
  };

  return <main className="@container mx-auto flex min-h-full w-full max-w-xl flex-col gap-4 p-4 text-foreground">
    <header>
      <h1 className="text-lg font-semibold">AstroGuru</h1>
      <p className="text-sm text-muted-foreground">Your birth details stay in your own AstroGuru storage and are only used to make your reading.</p>
    </header>
    <form onSubmit={(event) => void submit(event)} className="flex flex-col gap-3 rounded-xl border border-border p-4">
      <label className="flex flex-col gap-1 text-sm">
        <span>Name</span>
        <input aria-label="Name" required maxLength={80} value={name} onChange={(event) => setName(event.target.value)} className="h-10 rounded-lg border border-input bg-transparent px-3" />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        <span>Birth date</span>
        <input aria-label="Birth date" required type="date" value={birthDate} onChange={(event) => setBirthDate(event.target.value)} className="h-10 rounded-lg border border-input bg-transparent px-3" />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        <span>Birth time (optional)</span>
        <input aria-label="Birth time" type="time" value={birthTime} onChange={(event) => setBirthTime(event.target.value)} className="h-10 rounded-lg border border-input bg-transparent px-3" />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        <span>Birth place (optional)</span>
        <input aria-label="Birth place" maxLength={120} value={birthPlace} onChange={(event) => setBirthPlace(event.target.value)} className="h-10 rounded-lg border border-input bg-transparent px-3" />
      </label>
      {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
      <button type="submit" disabled={busy || !name.trim() || !birthDate} className="h-10 rounded-lg bg-accent px-4 text-sm font-medium text-accent-foreground disabled:opacity-50">
        {busy ? "Reading the stars…" : "Get my reading"}
      </button>
    </form>
    {reading ? <section aria-live="polite" className="rounded-xl border border-border p-4">
      <h2 className="text-base font-semibold">{reading.title}</h2>
      <p className="mt-2 text-sm leading-6">{reading.summary}</p>
      <p className="mt-2 text-xs text-muted-foreground">{reading.element} · {reading.traits.join(" · ")}</p>
    </section> : null}
  </main>;
}
