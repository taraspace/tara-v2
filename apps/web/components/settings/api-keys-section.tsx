"use client";

import { useEffect, useState, useSyncExternalStore, type FormEvent } from "react";

import { SectionHeading } from "@/components/settings/section-heading";
import { Button } from "@tara/ui/ui/button";
import { Input } from "@tara/ui/ui/input";
import { errorText } from "@/lib/api";
import { coreApi, type ApiKey } from "@/lib/core";

const subscribe = () => () => {};


const normalize = (kind?: string) => {
  if (kind === "platform") return "taraspace";
  if (kind === "models") return "gateway";
  return kind ?? "gateway";
};

const GATEWAY_SCOPES = [
  "gateway.models.list",
  "gateway.chat.create",
  "gateway.embeddings.create",
  "gateway.rerank.create",
  "gateway.images.create",
  "gateway.speech.create",
  "gateway.search.query",
] as const;

const ORBIT_SCOPES = [
  "orbits.notes.list",
  "orbits.notes.create",
  "orbits.notes.read",
  "orbits.notes.update",
  "orbits.calendar.events.list",
  "orbits.calendar.events.create",
  "orbits.calendar.events.update",
  "orbits.calendar.events.answer",
  "orbits.calendar.tasks.list",
  "orbits.calendar.tasks.create",
  "orbits.calendar.tasks.update",
  "orbits.reviews.search",
  "orbits.reviews.read",
  "orbits.reviews.mine",
  "orbits.reviews.create",
  "orbits.reviews.update",
  "orbits.reviews.report",
  "orbits.leaderboard.read",
  "orbits.messages.list",
  "orbits.messages.read",
  "orbits.messages.send",
  "orbits.messages.update",
  "orbits.messages.report",
  "orbits.artifacts.list",
  "orbits.artifacts.read",
  "orbits.artifacts.revert",
  "orbits.artifacts.update",
  "orbits.spaces",
  "orbits.live",
  "orbits.markets",
  "orbits.gather.queue",
  "orbits.gather.meetings",
  "orbits.gather.opens",
  "orbits.gather.join",
  "orbits.code.list",
  "orbits.code.read",
  "orbits.code.create",
  "orbits.code.open",
  "orbits.code.write",
  "orbits.code.close",
] as const;

/// Apps that spend credit: a Gateway key reaches them only when one of these is ticked, even with no other scopes.
const PAID_SCOPES = [
  "orbits.sandboxes",
  "orbits.apps.code",
  "orbits.apps.servers",
  "orbits.apps.storage",
  "orbits.apps.databases",
  "orbits.apps.runners",
  "orbits.apps.email",
  "orbits.apps.video",
] as const;

type Kind = "taraspace" | "gateway";

const KINDS: Array<{ id: Kind; title: string; note: string }> = [
  { id: "taraspace", title: "Everything", note: "The CLI, a server or another platform acting as you: chat with Tara, every Orbit app and the models." },
  { id: "gateway", title: "Models and apps only", note: "Your own code calling models and chosen Orbit apps. It cannot chat with Tara, make keys or reach your secrets." },
];

export function ApiKeysSection() {
  const [keys, setKeys] = useState<ApiKey[]>();
  const [kind, setKind] = useState<Kind>("taraspace");
  const [name, setName] = useState("");
  const [scopes, setScopes] = useState<string[]>([]);
  const [created, setCreated] = useState<{ name: string; key: string; kind: Kind }>();
  const [copied, setCopied] = useState<string>();
  const [revoking, setRevoking] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const origin = useSyncExternalStore(subscribe, () => window.location.origin, () => "");

  useEffect(() => {
    coreApi().keys().then(setKeys, (problem) => setError(errorText(problem)));
  }, []);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(undefined);
    try {
      await work();
      setKeys(await coreApi().keys());
    } catch (problem) {
      setError(errorText(problem));
    } finally {
      setBusy(false);
    }
  };

  const create = (event: FormEvent) => {
    event.preventDefault();
    const label = name.trim();
    void run(async () => {
      const made = await coreApi().addKey(label, kind, kind === "taraspace" ? scopes.filter((s) => s === "taraspace.keys.gateway") : scopes);
      setCreated({ name: label, key: made.key, kind });
      setName("");
      setScopes([]);
    });
  };

  const toggleScope = (scope: string) => setScopes((now) => (now.includes(scope) ? now.filter((s) => s !== scope) : [...now, scope]));
  const copy = (id: string, text: string) =>
    void navigator.clipboard.writeText(text).then(() => setCopied(id), () => setError("Could not copy. Select the text and copy it."));
  const visible = (keys ?? []).filter((key) => !key.locked);

  const url = created?.kind === "gateway" ? `${origin}/gateway/v1` : `${origin}/v1`;
  const snippet = created
    ? created.kind === "taraspace"
      ? `export TARA_API_URL=${origin}\nexport TARA_API_KEY=${created.key}`
      : `curl ${url}/chat/completions \\\n  -H "Authorization: Bearer ${created.key}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"model":"MODEL_ID","messages":[{"role":"user","content":"Hello"}]}'`
    : "";

  const scopeGroup = (title: string, list: readonly string[]) => <div className="space-y-1.5">
    <p className="text-xs font-medium text-muted-foreground">{title}</p>
    <div className="flex flex-wrap gap-1.5">
      {list.map((scope) => <label key={scope} className="flex items-center gap-1.5 rounded-md border border-border px-2 py-1 text-xs">
        <input type="checkbox" checked={scopes.includes(scope)} onChange={() => toggleScope(scope)} />{scope}
      </label>)}
    </div>
  </div>;

  return <section aria-label="API keys" className="space-y-6">
    <SectionHeading title="API keys" description="Use Tara from your own code, the command line or another platform. Everything a key does spends your credit." />

    {created ? <div role="status" className="space-y-3 rounded-xl border border-accent/50 bg-accent/5 p-4">
      <div>
        <p className="text-sm font-medium">Your key for {created.name} is ready</p>
        <p className="mt-1 text-sm text-muted-foreground">Copy it now. It is shown once and cannot be looked up again.</p>
      </div>
      <div className="flex items-center gap-2">
        <code className="min-w-0 flex-1 rounded-lg bg-background px-3 py-2 text-sm break-all">{created.key}</code>
        <Button variant="accent" onClick={() => copy("key", created.key)}>{copied === "key" ? "Copied" : "Copy"}</Button>
      </div>
      <div className="space-y-1.5">
        <p className="text-xs font-medium text-muted-foreground">{created.kind === "taraspace" ? "Use it from a terminal" : "Try it"}</p>
        <pre className="overflow-x-auto rounded-lg bg-background p-3 text-xs">{snippet}</pre>
        <Button size="sm" variant="outline" onClick={() => copy("snippet", snippet)}>{copied === "snippet" ? "Copied" : "Copy this"}</Button>
      </div>
      <Button variant="ghost" onClick={() => { setCreated(undefined); setCopied(undefined); }}>Done, I saved it</Button>
    </div> : <form onSubmit={create} className="space-y-4 rounded-xl border border-border p-4">
      <p className="text-sm font-medium">Make a key</p>
      <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="What the key may do">
        {KINDS.map((option) => <button key={option.id} type="button" role="radio" aria-checked={kind === option.id} onClick={() => { setKind(option.id); setScopes([]); }}
          className={`rounded-lg border p-3 text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none ${kind === option.id ? "border-accent bg-accent/10" : "border-border hover:bg-muted/40"}`}>
          <span className="block text-sm font-medium">{option.title}</span>
          <span className="mt-1 block text-xs text-muted-foreground">{option.note}</span>
        </button>)}
      </div>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input aria-label="Key name" placeholder="A name, such as my laptop" value={name} maxLength={100} onChange={(event) => setName(event.target.value)} />
        <Button type="submit" variant="accent" disabled={busy || !name.trim()}>Create key</Button>
      </div>
      <details className="text-sm">
        <summary className="cursor-pointer text-muted-foreground">{kind === "taraspace" ? "Options" : "Limit what it can reach"}</summary>
        <div className="mt-3 space-y-3">
          {kind === "taraspace" ? <label className="flex items-start gap-2 text-sm text-muted-foreground">
            <input type="checkbox" className="mt-1" checked={scopes.includes("taraspace.keys.gateway")} onChange={() => toggleScope("taraspace.keys.gateway")} />
            <span>May make Gateway keys. It sees and revokes only the keys it made, and they end with it.</span>
          </label> : <>
            <p className="text-xs text-muted-foreground">Nothing ticked: the models and the free apps. Tick any and the key reaches only what is ticked.</p>
            {scopeGroup("Models and tools", GATEWAY_SCOPES)}
            {scopeGroup("Orbit apps", ORBIT_SCOPES)}
            {scopeGroup("Paid apps (only when ticked)", PAID_SCOPES)}
          </>}
        </div>
      </details>
    </form>}

    {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}

    <div className="space-y-2">
      <h3 className="text-sm font-medium">Your keys</h3>
      {visible.length ? <ul className="divide-y divide-border rounded-xl border border-border">
        {visible.map((key) => <li key={key.id} className="flex items-center justify-between gap-4 p-4">
          <div className="min-w-0">
            <p className="flex items-center gap-2 truncate text-sm font-medium">{key.name}
              <span className="rounded-pill bg-muted px-2 py-0.5 text-[11px] font-normal text-muted-foreground">{normalize(key.kind) === "taraspace" ? "Everything" : "Models and apps"}</span>
            </p>
            <p className="mt-1 text-sm text-muted-foreground">{`${key.prefix}… · created ${key.created_at.slice(0, 10)}`}</p>
            {key.scopes?.length ? <p className="mt-1 text-xs break-words text-muted-foreground">{key.scopes.join(", ")}</p> : null}
          </div>
          {revoking === key.id ? <div className="flex shrink-0 gap-2">
            <Button variant="destructive" disabled={busy} onClick={() => void run(() => coreApi().revokeKey(key.id))}>Revoke now</Button>
            <Button variant="ghost" onClick={() => setRevoking(undefined)}>Keep</Button>
          </div> : <Button variant="outline" onClick={() => setRevoking(key.id)}>Revoke</Button>}
        </li>)}
      </ul> : keys ? <p className="text-sm text-muted-foreground">No keys yet.</p> : <p className="text-sm text-muted-foreground">Loading…</p>}
    </div>

    <details className="text-sm text-muted-foreground">
      <summary className="cursor-pointer">Addresses</summary>
      <p className="mt-2">Everything key: <code className="break-all text-foreground">{origin}/v1</code></p>
      <p className="mt-1">Models and apps key (OpenAI-compatible): <code className="break-all text-foreground">{origin}/gateway/v1</code></p>
      <p className="mt-2">Making keys, your vault of secrets and the chat gateway setting always need you signed in. Never share a key.</p>
    </details>
  </section>;
}
