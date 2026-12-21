"use client";

import { useState } from "react";
import { MessageSquare, RefreshCw } from "lucide-react";

import { AppBar } from "@/components/panel/app-bar";
import { useAct } from "@/components/panel/use-act";
import { Button } from "@tara/ui/ui/button";
import { Input } from "@tara/ui/ui/input";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { appsClient } from "@/lib/orbit/apps-client";

type Item = { id: string; title: string };

/** The Example app in Orbit: list the person's items and add one. Screens show; the core decides. */
export function ExampleApp({ bar, onText }: { bar: HTMLElement | null; onText: (text: string) => void }) {
  const [items, setItems] = useState<Item[]>([]);
  const [title, setTitle] = useState("");
  const { busy, problem, act } = useAct(() => {});
  const load = () => act(async () => {
    const answer = await appsClient.run("example", "list", {});
    setItems((answer.result as { items?: Item[] }).items ?? []);
  });
  const save = () => act(async () => {
    const clean = title.trim();
    if (!clean) return;
    await appsClient.run("example", "save", { title: clean }, { yes: true });
    setTitle("");
    const answer = await appsClient.run("example", "list", {});
    setItems((answer.result as { items?: Item[] }).items ?? []);
  });
  const menu = [
    { label: "Reload", icon: RefreshCw, onSelect: () => void load() },
    { label: "Ask Tara about it", icon: MessageSquare, onSelect: () => onText("Show me my example items.") },
  ];
  return <ScrollArea className="flex-1">
    <AppBar slot={bar} crumbs={[{ label: "Example" }]} menu={menu} />
    <div className="@container mx-auto w-full max-w-2xl space-y-3 p-4">
      {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
      <div className="flex flex-wrap items-end gap-2">
        <Input aria-label="Item title" placeholder="Add an item" maxLength={80} value={title} onChange={(change) => setTitle(change.target.value)} />
        <Button type="button" variant="accent" disabled={busy || !title.trim()} onClick={() => void save()}>Save</Button>
      </div>
      {items.length === 0
        ? <p className="text-sm text-muted-foreground">Nothing saved yet.</p>
        : <ul className="space-y-1">{items.map((item) => <li key={item.id} className="rounded-lg border border-border px-3 py-2 text-sm">{item.title}</li>)}</ul>}
    </div>
  </ScrollArea>;
}
