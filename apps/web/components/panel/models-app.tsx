"use client";

/** Models: what Tara's gateway serves and its prices, what the person has used, and each request. Keys are made in Settings → API keys, never here. */
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Check, ChevronRight, Copy, KeyRound, MessageSquare, RefreshCw, Search } from "lucide-react";
import type { ModelCard } from "@tara/sdk";

import { AppBar } from "@/components/panel/app-bar";
import { RequestsView, UsageView } from "@/components/panel/models-usage";
import { ModelTry } from "@/components/settings/model-try";
import { Button } from "@tara/ui/ui/button";
import { Input } from "@tara/ui/ui/input";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@tara/ui/ui/table";
import { errorText } from "@/lib/api";
import { effortNames } from "@/lib/chat/efforts";
import { example, GROUPS, KINDS, modelsClient, onePrice, sorted, usd } from "@/lib/models";
import { isWide, usePanelStore } from "@/stores/panel-store";
import { useWorkspaceStore } from "@/stores/workspace-store";

const VIEWS = [["models", "Models"], ["usage", "Usage"], ["requests", "Requests"]] as const;
type View = (typeof VIEWS)[number][0];
const subscribe = () => () => {};

export function ModelsApp({ bar }: { bar: HTMLElement | null }) {
  const viewer = useWorkspaceStore((state) => state.viewer.status);
  const pathname = usePathname();
  if (viewer === "loading") return <p className="p-4 text-sm text-muted-foreground">Loading…</p>;
  if (viewer !== "user") return <p className="p-4 text-sm text-muted-foreground">
    <Link href={`/login?next=${encodeURIComponent(pathname)}`} className="text-foreground underline underline-offset-2">Sign in</Link> to see the models and your usage.
  </p>;
  return <Studio bar={bar} />;
}

function Studio({ bar }: { bar: HTMLElement | null }) {
  const router = useRouter();
  const [view, setView] = useState<View>("models");
  const [open, setOpen] = useState<ModelCard>();
  const [again, setAgain] = useState(0);
  const [models, setModels] = useState<ModelCard[]>();
  const [error, setError] = useState<string>();
  const [group, setGroup] = useState<(typeof GROUPS)[number][0]>("all");
  const [find, setFind] = useState("");

  useEffect(() => {
    let stale = false;
    modelsClient.list().then(
      (list) => { if (!stale) { setModels(list); setError(undefined); } },
      (problem) => { if (!stale) setError(errorText(problem)); },
    );
    return () => { stale = true; };
  }, [again]);

  const menu = [
    { label: "Refresh", icon: RefreshCw, onSelect: () => setAgain((count) => count + 1) },
    { label: "API keys", icon: KeyRound, onSelect: () => router.push("/settings/api-keys") },
  ];
  if (open) return <ScrollArea className="min-h-0 flex-1">
    <AppBar slot={bar} crumbs={[{ label: "Models", onSelect: () => setOpen(undefined) }, { label: open.id }]} menu={menu} />
    <Detail key={open.id} model={open} />
  </ScrollArea>;

  const sections = sorted(models ?? [], group, find);
  return <ScrollArea className="min-h-0 flex-1">
    <AppBar slot={bar} crumbs={[{ label: "Models" }]} views={{ value: view, options: VIEWS, onChange: setView }} menu={menu} />
    <div className="@container mx-auto w-full max-w-4xl space-y-5 p-4">
      {view === "usage" ? <UsageView key={again} /> : view === "requests" ? <RequestsView key={again} /> : <>
        <div className="space-y-2">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input type="search" value={find} onChange={(event) => setFind(event.target.value)} placeholder="Search models" aria-label="Search models" className="h-10 pl-9" />
          </div>
          <div role="group" aria-label="Category" className="flex gap-1 overflow-x-auto [scrollbar-width:none]">
            {GROUPS.map(([id, label]) => <Button key={id} type="button" size="sm" variant={group === id ? "secondary" : "ghost"} aria-pressed={group === id} className="shrink-0" onClick={() => setGroup(id)}>{label}</Button>)}
          </div>
        </div>
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
        {!models && !error ? <p role="status" className="text-sm text-muted-foreground">Loading…</p> : null}
        {models && !sections.length ? <p className="text-sm text-muted-foreground">{find || group !== "all" ? "No model matches." : "No model is available right now."}</p> : null}
        {sections.map((section) => <section key={section.kind} aria-label={section.title} className="space-y-2">
          <h3 className="flex items-baseline justify-between gap-2 text-sm font-medium">{section.title}
            <span className="text-xs font-normal text-muted-foreground">{section.kind === "chat" ? "Price per 1M tokens" : `${section.models.length} model${section.models.length === 1 ? "" : "s"}`}</span>
          </h3>
          <div className="overflow-hidden rounded-xl border border-border bg-card"><ModelTable models={section.models} chat={section.kind === "chat"} onOpen={setOpen} /></div>
        </section>)}
      </>}
    </div>
  </ScrollArea>;
}

function ModelTable({ models, chat, onOpen }: { models: ModelCard[]; chat: boolean; onOpen: (model: ModelCard) => void }) {
  return <Table className="table-fixed">
    <TableHeader><TableRow className="hover:bg-transparent">
      <TableHead className="pl-3 text-xs text-muted-foreground">Model</TableHead>
      {chat ? <>
        <TableHead className="hidden w-52 text-xs text-muted-foreground @2xl:table-cell">Thinking</TableHead>
        <TableHead className="w-18 text-right text-xs text-muted-foreground @md:w-24">Input</TableHead>
        <TableHead className="w-18 text-right text-xs text-muted-foreground @md:w-24">Output</TableHead>
      </> : <TableHead className="w-36 text-right text-xs text-muted-foreground @md:w-64">Price</TableHead>}
      <TableHead className="w-9"><span className="sr-only">Open</span></TableHead>
    </TableRow></TableHeader>
    <TableBody>
      {models.map((model) => {
        const price = onePrice(model);
        return <TableRow key={model.id} className="relative">
          <TableCell className="py-2.5 pl-3">
            {/* The button covers the whole row, so a tap anywhere opens the model. */}
            <button type="button" onClick={() => onOpen(model)} className="block max-w-full truncate text-left font-medium outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset">{model.id}</button>
            <span className="block truncate text-xs text-muted-foreground">{model.owned_by}</span>
          </TableCell>
          {chat ? <>
            <TableCell className="hidden truncate text-xs text-muted-foreground @2xl:table-cell">{model.efforts?.length ? effortNames(model.efforts) : "Not adjustable"}</TableCell>
            <TableCell className="text-right tabular-nums">{price.amount}</TableCell>
            <TableCell className="text-right tabular-nums">{model.pricing.per === "million" ? usd(model.pricing.output_usd) : "–"}</TableCell>
          </> : <TableCell className="text-right"><span className="block tabular-nums">{price.amount}</span><span className="block truncate text-xs text-muted-foreground" title={price.unit}>{price.unit}</span></TableCell>}
          <TableCell className="pr-3 text-muted-foreground"><ChevronRight className="size-4" aria-hidden="true" /></TableCell>
        </TableRow>;
      })}
    </TableBody>
  </Table>;
}

/** One model: what it costs, using it here, and calling it from code. */
function Detail({ model }: { model: ModelCard }) {
  const router = useRouter();
  const setModel = useWorkspaceStore((state) => state.setModel);
  const base = useSyncExternalStore(subscribe, () => `${window.location.origin}/v1`, () => "/v1");
  const [copied, setCopied] = useState(false);
  const kind = KINDS.find((item) => item.kind === model.kind);
  const code = example(model, base);
  const chat = model.kind === "chat";
  const tryable = ["embedding", "rerank", "image", "speech", "search"].includes(model.kind);
  const price = onePrice(model);
  const facts: [string, string][] = [
    ["Type", kind?.title ?? model.kind],
    ["Made by", model.owned_by],
    ...(chat && model.pricing.per === "million"
      ? [["Input", `${usd(model.pricing.input_usd)} per 1M tokens`], ["Output", `${usd(model.pricing.output_usd)} per 1M tokens`], ["Thinking", model.efforts?.length ? effortNames(model.efforts) : "Not adjustable"]] as [string, string][]
      : [["Price", `${price.amount} ${price.unit}`]] as [string, string][]),
  ];
  const use = () => {
    setModel(model.id);
    router.push("/chat");
    // On a phone this panel covers the chat.
    if (!isWide()) usePanelStore.getState().setOpen(false, false);
  };
  return <div className="mx-auto w-full max-w-2xl space-y-6 p-4">
    <dl className="divide-y divide-border rounded-xl border border-border bg-card text-sm">
      {facts.map(([name, value]) => <div key={name} className="flex justify-between gap-4 px-3 py-2.5"><dt className="shrink-0 text-muted-foreground">{name}</dt><dd className="min-w-0 text-right">{value}</dd></div>)}
    </dl>
    {chat ? <Button type="button" variant="accent" onClick={use}><MessageSquare aria-hidden="true" />Use in chat</Button> : null}
    {tryable ? <section aria-label="Try it" className="space-y-2">
      <h3 className="text-sm font-medium">Try it</h3>
      <ModelTry model={model} />
      <p className="text-xs text-muted-foreground">Each run uses your credit.</p>
    </section> : null}
    <section aria-label="API" className="space-y-2">
      <h3 className="flex items-center justify-between gap-2 text-sm font-medium">Call it from your code
        {code ? <Button type="button" variant="ghost" size="sm" onClick={() => void navigator.clipboard.writeText(code).then(() => setCopied(true), () => {})}>{copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}{copied ? "Copied" : "Copy"}</Button> : null}
      </h3>
      {code ? <>
        <pre className="overflow-x-auto rounded-xl border border-border bg-muted p-3 text-xs"><code>{code}</code></pre>
        {chat && model.efforts?.length ? <p className="text-xs text-muted-foreground"><code>reasoning_effort</code> takes {model.efforts.join(", ")}.</p> : null}
        <p className="text-xs text-muted-foreground">Needs a &ldquo;Models and apps only&rdquo; key from <Link href="/settings/api-keys" className="text-foreground underline underline-offset-2">API keys</Link>.</p>
      </> : <p className="text-sm text-muted-foreground">{kind?.path ? <>Send requests to <code>/v1/{kind.path}</code> with <code>{`"model": "${model.id}"`}</code>.</> : "Used inside Tara's own apps. It has no public API yet."}</p>}
    </section>
  </div>;
}
