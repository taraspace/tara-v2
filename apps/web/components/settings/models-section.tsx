"use client";

/** Settings → Models: which makers and models the model picker in the message box shows. Saved with the account. */
import { useEffect, useState } from "react";
import { Search } from "lucide-react";

import { SectionHeading } from "@/components/settings/section-heading";
import { useHiddenModels } from "@/hooks/use-hidden-models";
import { cacheModels, cachedModels, groupByMaker, isHidden, listModels, withMaker, withModel, type Model } from "@/lib/chat/models";
import { Button } from "@tara/ui/ui/button";
import { Skeleton } from "@tara/ui/ui/skeleton";

const STATUS = { idle: "Saved to your account", saving: "Saving…", saved: "Saved", failed: "Not saved. Check your connection and try again." };

function Switch({ label, note, on, locked, onChange, strong }: { label: string; note?: string; on: boolean; locked: boolean; onChange: (on: boolean) => void; strong?: boolean }) {
  return <button type="button" role="switch" aria-checked={on} disabled={locked} title={locked ? "At least one model has to stay" : undefined} onClick={() => onChange(!on)}
    className={`flex min-h-11 w-full items-center justify-between gap-3 px-3 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset enabled:hover:bg-muted/50 disabled:cursor-not-allowed ${strong ? "font-medium" : on ? "" : "text-muted-foreground"}`}>
    <span className="min-w-0 py-1.5"><span className="block truncate">{label}</span>{note ? <span className="block text-xs text-muted-foreground">{note}</span> : null}</span>
    <span aria-hidden="true" className={`flex h-6 w-10 shrink-0 items-center rounded-pill border p-0.5 ${on ? "justify-end border-accent bg-accent" : "border-border bg-muted"} ${locked ? "opacity-50" : ""}`}><span className={`size-4.5 rounded-pill ${on ? "bg-accent-foreground" : "bg-muted-foreground"}`} /></span>
  </button>;
}

export function ModelsSection() {
  const { hidden, status, change } = useHiddenModels();
  const [models, setModels] = useState<Model[]>(cachedModels);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    listModels(undefined, controller.signal).then((list) => {
      if (controller.signal.aborted) return;
      if (list.length) { cacheModels(list); setModels(list); }
      setFailed(!list.length);
    }, () => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [attempt]);

  const shown = models.filter((model) => !isHidden(model, hidden));
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const groups = groupByMaker(models)
    .map((group) => ({ ...group, found: group.models.filter((model) => words.every((word) => `${model.id} ${group.maker}`.toLowerCase().includes(word))) }))
    .filter((group) => group.found.length);

  return <section aria-label="Models" className="space-y-4">
    <SectionHeading title="Models" description="Turn off the providers or models you don't want in the model list of your chats." />
    {!models.length && !failed ? <div className="space-y-2">{[0, 1, 2].map((at) => <Skeleton key={at} className="h-24 rounded-xl" />)}</div> : null}
    {failed ? <div role="alert" className="flex items-center justify-between gap-3 rounded-xl border border-border p-3 text-sm text-destructive">
      Couldn&apos;t load the models.
      <Button type="button" variant="outline" size="sm" onClick={() => { setFailed(false); setAttempt((count) => count + 1); }}>Retry</Button>
    </div> : null}
    {models.length ? <>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <p>{shown.length} of {models.length} shown</p>
        <p role="status" className={status === "failed" ? "text-destructive" : ""}>{STATUS[status]}</p>
      </div>
      <div className="flex gap-2">
        <label className="flex h-10 min-w-0 flex-1 items-center gap-2 rounded-lg border border-border px-3 focus-within:ring-2 focus-within:ring-ring">
          <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="sr-only">Search models</span>
          <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search models" className="min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground sm:text-sm" />
        </label>
        <Button type="button" variant="outline" className="h-10" disabled={!hidden.makers.length && !hidden.models.length} onClick={() => void change({ makers: [], models: [] })}>Show all</Button>
      </div>
      {models.some((model) => model.trains) ? <p role="note" className="rounded-xl border border-border bg-muted/50 p-3 text-sm">
        <span className="font-medium">Some models train on your chats.</span> Models marked &ldquo;Trains on your chats&rdquo; are free because their makers keep what you write, and what Tara looks up for you in that chat, to train AI. Don&apos;t use them for anything private.
      </p> : null}
      {groups.map(({ maker, models: all, found }) => {
        const on = all.filter((model) => shown.includes(model));
        return <div key={maker} role="group" aria-label={maker} className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
          <Switch strong label={maker} on={on.length > 0} locked={on.length > 0 && on.length === shown.length} onChange={(show) => void change(withMaker(hidden, models, maker, show))} />
          {found.map((model) => {
            const seen = shown.includes(model);
            return <div key={model.id} className="pl-4"><Switch label={model.id} note={model.trains ? "Free. Trains on your chats" : undefined} on={seen} locked={seen && shown.length === 1} onChange={(show) => void change(withModel(hidden, models, model, show))} /></div>;
          })}
        </div>;
      })}
      {!groups.length ? <p className="py-6 text-center text-sm text-muted-foreground">No model matches.</p> : null}
      <p className="text-xs text-muted-foreground">This changes only the list you choose from. In a team, the team decides which models show.</p>
    </> : null}
  </section>;
}
