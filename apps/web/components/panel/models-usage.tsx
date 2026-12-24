"use client";

/** The Usage and Requests views of Models. Counts and costs only: the core never gives what was asked or answered. */
import Link from "next/link";
import { useEffect, useState, type KeyboardEvent, type PointerEvent } from "react";
import { CircleAlert } from "lucide-react";
import type { Balance, Usage, UsageRequest } from "@tara/sdk";

import { Button } from "@tara/ui/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@tara/ui/ui/table";
import { errorText } from "@/lib/api";
import { accountClient, everyDay, KINDS, usageByGroup } from "@/lib/models";

const PERIODS = [[7, "7 days"], [30, "30 days"], [90, "90 days"]] as const;
const short = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });
const dayName = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en", { month: "short", day: "numeric", timeZone: "UTC" });
/** 1,000 units are $1. One number of decimals in a column, so it lines up. */
const total = (units: number) => `$${(units / 1000).toLocaleString("en", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const exact = (units: number) => `$${(units / 1000).toLocaleString("en", { minimumFractionDigits: 3, maximumFractionDigits: 3 })}`;
const HEAD = "text-xs text-muted-foreground";

function Problem({ text }: { text: string }) {
  return <p role="alert" className="text-sm text-destructive">{text}</p>;
}

export function UsageView() {
  const [days, setDays] = useState<number>(30);
  const [loaded, setLoaded] = useState<{ days: number; usage: Usage; balance: Balance }>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    let stale = false;
    Promise.all([accountClient.usage(days), accountClient.wallet()]).then(
      ([usage, balance]) => { if (!stale) { setLoaded({ days, usage, balance }); setError(undefined); } },
      (problem) => { if (!stale) setError(errorText(problem)); },
    );
    return () => { stale = true; };
  }, [days]);
  const usage = loaded?.usage;
  const tiles = usage && [
    ["Spent on models", total(usage.ai.cost), `Last ${loaded.days} days`],
    ["Requests", usage.ai.requests.toLocaleString("en"), usage.ai.failed ? `${usage.ai.failed.toLocaleString("en")} failed` : "None failed"],
    ["Tokens", short.format(usage.ai.input_tokens + usage.ai.output_tokens), `${short.format(usage.ai.input_tokens)} in · ${short.format(usage.ai.output_tokens)} out`],
  ];
  return <>
    <div role="group" aria-label="Period" className="flex gap-1">
      {PERIODS.map(([value, label]) => <Button key={value} type="button" size="sm" variant={days === value ? "secondary" : "ghost"} aria-pressed={days === value} onClick={() => setDays(value)}>{label}</Button>)}
    </div>
    {error ? <Problem text={error} /> : null}
    {!usage && !error ? <p role="status" className="text-sm text-muted-foreground">Loading…</p> : null}
    {usage && tiles ? <div className={`space-y-5 transition-opacity ${loaded.days === days ? "" : "opacity-60"}`}>
      <dl className="grid grid-cols-2 gap-2 @2xl:grid-cols-4">
        {tiles.map(([name, value, about]) => <div key={name} className="rounded-xl border border-border bg-card p-3"><dt className="text-xs text-muted-foreground">{name}</dt><dd className="mt-1 text-xl font-semibold">{value}</dd><dd className="text-xs text-muted-foreground">{about}</dd></div>)}
        <div className="rounded-xl border border-border bg-card p-3"><dt className="text-xs text-muted-foreground">Credit left</dt><dd className="mt-1 text-xl font-semibold">{total(loaded.balance.paid)}</dd><dd className="text-xs"><Link href="/settings/usage" className="relative text-muted-foreground underline underline-offset-2 after:absolute after:-inset-3 hover:text-foreground">Add credit</Link></dd></div>
      </dl>
      <DailyCost days={everyDay(usage.daily, loaded.days)} />
      {usage.models.length ? usageByGroup(usage.models).map((group) => <section key={group.title} aria-label={group.title} className="space-y-2">
        <h3 className="flex items-baseline justify-between gap-2 text-sm font-medium">{group.title}<span className="tabular-nums">{exact(group.cost)}</span></h3>
        <div className="overflow-hidden rounded-xl border border-border bg-card"><Table className="table-fixed">
          <TableHeader><TableRow className="hover:bg-transparent">
            <TableHead className={`pl-3 ${HEAD}`}>Model</TableHead><TableHead className={`w-20 text-right ${HEAD}`}>Requests</TableHead>
            {group.tokens ? <><TableHead className={`hidden w-24 text-right @lg:table-cell ${HEAD}`}>Tokens in</TableHead><TableHead className={`hidden w-24 text-right @lg:table-cell ${HEAD}`}>Tokens out</TableHead></> : null}
            <TableHead className={`w-22 pr-3 text-right ${HEAD}`}>Cost</TableHead>
          </TableRow></TableHeader>
          <TableBody>{group.rows.map((row) => <TableRow key={row.model}>
            <TableCell className="truncate py-2.5 pl-3 font-medium" title={row.model}>{row.model}</TableCell><TableCell className="text-right tabular-nums">{row.requests.toLocaleString("en")}</TableCell>
            {group.tokens ? <><TableCell className="hidden text-right tabular-nums @lg:table-cell">{short.format(row.input_tokens)}</TableCell><TableCell className="hidden text-right tabular-nums @lg:table-cell">{short.format(row.output_tokens)}</TableCell></> : null}
            <TableCell className="pr-3 text-right tabular-nums">{exact(row.cost)}</TableCell>
          </TableRow>)}</TableBody>
        </Table></div>
      </section>) : <p className="text-sm text-muted-foreground">Nothing used in these days.</p>}
    </div> : null}
  </>;
}

/** Cost each day. One day is read out above the bars: the one under the pointer or finger, or chosen with the arrow keys. */
function DailyCost({ days }: { days: Usage["daily"] }) {
  const [at, setAt] = useState<number>();
  const most = Math.max(...days.map((day) => day.cost));
  const shown = at === undefined ? undefined : days[at];
  const point = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    setAt(Math.min(days.length - 1, Math.max(0, Math.floor(((event.clientX - box.left) / box.width) * days.length))));
  };
  const key = (event: KeyboardEvent) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!step) return;
    event.preventDefault();
    setAt((now) => Math.min(days.length - 1, Math.max(0, (now ?? days.length) + step)));
  };
  return <section aria-label="Cost each day" className="space-y-2">
    <h3 className="flex items-baseline justify-between gap-2 text-sm font-medium">Cost each day
      <span aria-live="polite" className="text-xs font-normal text-muted-foreground">{shown ? `${dayName(shown.day)}: ${exact(shown.cost)}, ${shown.requests} request${shown.requests === 1 ? "" : "s"}` : `Highest ${exact(most)}`}</span>
    </h3>
    <div className="rounded-xl border border-border bg-card p-3">
      <div tabIndex={0} role="group" aria-label="Daily cost chart. Use the left and right arrow keys to read each day." onKeyDown={key} onPointerMove={point} onPointerDown={point} onPointerLeave={() => setAt(undefined)} onBlur={() => setAt(undefined)}
        className="flex h-28 touch-pan-y items-end border-b border-border outline-none focus-visible:ring-2 focus-visible:ring-ring">
        {days.map((day, index) => <div key={day.day} aria-hidden="true" className="flex h-full min-w-0 flex-1 items-end justify-center px-px">
          <div style={{ height: day.cost && most ? `max(2px, ${(day.cost / most) * 100}%)` : 0 }} className={`w-full max-w-6 rounded-t bg-accent transition-opacity ${at === undefined || at === index ? "" : "opacity-40"}`} />
        </div>)}
      </div>
      <div aria-hidden="true" className="mt-1.5 flex justify-between text-xs text-muted-foreground"><span>{dayName(days[0]!.day)}</span><span>{dayName(days.at(-1)!.day)}</span></div>
    </div>
  </section>;
}

const kindName = (kind: UsageRequest["kind"]) => {
  const title = KINDS.find((known) => known.kind === kind)?.title;
  return title ? `${title} · ` : "";
};
const clock = (at: string) => new Date(at).toLocaleString("en", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
const took = (ms: number) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);

export function RequestsView() {
  const [rows, setRows] = useState<UsageRequest[]>();
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  useEffect(() => {
    let stale = false;
    accountClient.requests().then(
      (page) => { if (!stale) { setRows(page.requests); setMore(page.more); } },
      (problem) => { if (!stale) setError(errorText(problem)); },
    );
    return () => { stale = true; };
  }, []);
  const older = () => {
    setBusy(true);
    setError(undefined);
    accountClient.requests(rows?.at(-1)?.id)
      .then((page) => { setRows((now) => [...(now ?? []), ...page.requests]); setMore(page.more); }, (problem) => setError(errorText(problem)))
      .finally(() => setBusy(false));
  };
  return <>
    <p className="text-xs text-muted-foreground">Every model call from chat, apps and your API keys, newest first. What was asked and answered is not shown here.</p>
    {!rows && !error ? <p role="status" className="text-sm text-muted-foreground">Loading…</p> : null}
    {rows && !rows.length ? <p className="text-sm text-muted-foreground">No requests yet.</p> : null}
    {rows?.length ? <div className="overflow-hidden rounded-xl border border-border bg-card"><Table className="table-fixed">
      <TableHeader><TableRow className="hover:bg-transparent">
        <TableHead className={`pl-3 ${HEAD}`}>Model</TableHead><TableHead className={`hidden w-28 @lg:table-cell ${HEAD}`}>Status</TableHead>
        <TableHead className={`hidden w-32 text-right @lg:table-cell ${HEAD}`}>Tokens in / out</TableHead><TableHead className={`w-20 text-right ${HEAD}`}>Took</TableHead><TableHead className={`w-20 pr-3 text-right ${HEAD}`}>Cost</TableHead>
      </TableRow></TableHeader>
      <TableBody>{rows.map((row) => {
        const failed = <span className="inline-flex items-center gap-1 text-destructive"><CircleAlert className="size-3.5" aria-hidden="true" />Failed{row.status >= 400 ? ` (${row.status})` : ""}</span>;
        return <TableRow key={row.id}>
          <TableCell className="py-2 pl-3"><span className="block truncate font-medium" title={row.model}>{row.model}</span><span className="flex flex-wrap gap-x-2 text-xs text-muted-foreground"><span>{kindName(row.kind)}{clock(row.at)}</span>{row.ok ? null : <span className="@lg:hidden">{failed}</span>}</span></TableCell>
          <TableCell className="hidden text-xs @lg:table-cell">{row.ok ? <span className="text-muted-foreground">Done</span> : failed}</TableCell>
          <TableCell className="hidden text-right text-xs tabular-nums @lg:table-cell">{row.input_tokens === null && row.output_tokens === null ? "–" : `${short.format(row.input_tokens ?? 0)} / ${short.format(row.output_tokens ?? 0)}`}</TableCell>
          <TableCell className="text-right text-xs tabular-nums">{took(row.latency_ms)}</TableCell>
          <TableCell className="pr-3 text-right tabular-nums">{row.cost === null ? "–" : exact(row.cost)}</TableCell>
        </TableRow>;
      })}</TableBody>
    </Table></div> : null}
    {error ? <Problem text={error} /> : null}
    {more ? <Button type="button" variant="outline" disabled={busy} onClick={older}>{busy ? "Loading…" : "Show older"}</Button> : null}
  </>;
}
