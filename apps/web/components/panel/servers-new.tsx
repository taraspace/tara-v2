"use client";

/** Renting a server: what it is for, what it will cost, and who may sign in. Everything else has a good answer already. */
import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { KeyRound, Upload } from "lucide-react";
import { Button } from "@tara/ui/ui/button";
import { Input } from "@tara/ui/ui/input";
import { Textarea } from "@tara/ui/ui/textarea";

import { card, quiet } from "@/components/panel/servers-parts";
import { errorText } from "@/lib/api";
import { costFor, data, lasts, money, serversClient as client, type Plans, type Server, type SshKey } from "@/lib/servers/client";
import { makeKey } from "@/lib/servers/ssh-key";
import { cn } from "@/lib/utils";

/** What each size is good for, by its memory. */
const FOR: Record<number, string> = {
  1: "Trying things out, or one small website",
  2: "A website with its database",
  4: "Several apps, or a shop",
  8: "Busy apps and heavy work",
};
const KEEP = [[24, "A day"], [168, "A week"], [744, "A month"]] as const;

export function NewServer({ plans, creditUsd, others, taken, onMade }: { plans: Plans; creditUsd: number | null; /** What the servers they have cost in a month. */ others: number; taken: string[]; onMade: (server: Server) => void }) {
  const [name, setName] = useState(() => { let n = 1; while (taken.includes(n === 1 ? "My server" : `My server ${n}`)) n += 1; return n === 1 ? "My server" : `My server ${n}`; });
  const [planId, setPlanId] = useState(plans.plans[1]?.id ?? plans.plans[0].id);
  const [hours, setHours] = useState<number>(744);
  const [image, setImage] = useState(plans.images[0].id);
  const [tara, setTara] = useState(true);
  const [mine, setMine] = useState(false);
  const [sshKey, setSshKey] = useState<SshKey | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const purchase = useRef<{ what: string; key: string } | null>(null);
  const plan = plans.plans.find((each) => each.id === planId) ?? plans.plans[0];
  const needed = costFor(plan, plans.startHours);
  const short = creditUsd !== null && creditUsd < needed;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const input = { name: name.trim(), plan: plan.id, image, taraAccess: tara, priceUsd: plan.priceUsd, ...(mine && sshKey ? { sshKey: sshKey.publicKey } : {}) };
    const what = JSON.stringify(input);
    if (purchase.current?.what !== what) purchase.current = { what, key: crypto.randomUUID() };
    setBusy(true);
    setProblem(null);
    try { onMade(await client.create(input, purchase.current.key)); }
    // A refusal is an answer: the next press is a new try, not the same one.
    catch (failure) { if (!(failure instanceof TypeError)) purchase.current = null; setProblem(errorText(failure)); }
    finally { setBusy(false); }
  };

  return <form onSubmit={submit} className="grid grid-cols-1 items-start gap-6 @3xl:grid-cols-[minmax(0,1fr)_17rem]">
    <div className="space-y-6">
      <fieldset className="space-y-2"><legend className="text-base font-medium">What is it for?</legend>
        <p className="text-sm text-muted-foreground">Not sure? Keep the one that is chosen. You only pay for the hours you keep it.</p>
        <div className="space-y-2">
          {plans.plans.map((each, at) => <label key={each.id} className={cn(card, "flex cursor-pointer items-center gap-3 p-4 hover:bg-muted has-focus-visible:ring-2 has-focus-visible:ring-ring", each.id === plan.id && "border-accent")}>
            <input type="radio" name="plan" className="accent-accent" checked={each.id === plan.id} onChange={() => setPlanId(each.id)} />
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium">{FOR[each.ramGb] ?? `${each.ramGb} GB memory`}{at === 1 ? <span className="ml-2 text-xs font-normal text-muted-foreground">Recommended</span> : null}</span>
              <span className={quiet}>{each.ramGb} GB memory · {each.diskGb} GB disk · {each.vcpu} processors</span>
            </span>
            <span className="shrink-0 text-right text-sm tabular-nums">{money(costFor(each, hours))}<span className={cn(quiet, "block")}>{KEEP.find(([value]) => value === hours)?.[1].toLowerCase()}</span></span>
          </label>)}
        </div>
      </fieldset>
      <label className="block space-y-1.5"><span className="text-sm font-medium">Name</span>
        <Input value={name} maxLength={40} onChange={(event) => setName(event.target.value)} /></label>
      <fieldset className="space-y-3"><legend className="text-sm font-medium">Who can go inside</legend>
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1 accent-accent" checked={tara} onChange={(event) => setTara(event.target.checked)} />
          <span>Tara<span className={cn(quiet, "block")}>She sets things up, watches it and fixes problems. She asks before she changes anything, and you can take this back.</span></span></label>
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1 accent-accent" checked={mine} onChange={(event) => setMine(event.target.checked)} />
          <span>Me, from my own computer<span className={cn(quiet, "block")}>For people who use a terminal. You get an SSH key: a file that opens the server in place of a password.</span></span></label>
        {mine ? <PickKey chosen={sshKey} onChoose={setSshKey} /> : null}
      </fieldset>
      <details className="text-sm"><summary className="w-fit cursor-pointer rounded-md text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">Change the system</summary>
        <label className="mt-2 block space-y-1.5"><span className={quiet}>Ubuntu is the one most guides are written for.</span>
          <select aria-label="System" value={image} onChange={(event) => setImage(event.target.value)} className="h-10 w-full rounded-md border border-input bg-background px-2 text-sm">
            {plans.images.map((each) => <option key={each.id} value={each.id}>{each.name}</option>)}
          </select></label>
      </details>
    </div>
    <aside aria-label="What it costs" className={cn(card, "space-y-4 p-4 @3xl:sticky @3xl:top-4")}>
      <div className="space-y-2">
        <p className="text-sm font-medium">If you keep it for</p>
        <div role="group" aria-label="How long" className="flex gap-1">{KEEP.map(([value, label]) => <Button key={value} type="button" size="sm" className="flex-1" variant={hours === value ? "secondary" : "ghost"} aria-pressed={hours === value} onClick={() => setHours(value)}>{label}</Button>)}</div>
        <p aria-live="polite" className="text-3xl font-medium tabular-nums">{money(costFor(plan, hours))}</p>
      </div>
      <dl className="space-y-1.5 text-sm [&>div]:flex [&>div]:justify-between [&>div]:gap-3 [&_dt]:text-muted-foreground [&_dd]:text-right [&_dd]:tabular-nums">
        <div><dt>Each hour</dt><dd>${plan.hourlyUsd.toFixed(3)}</dd></div>
        <div><dt>Never more than</dt><dd>{money(plan.priceUsd)} a month</dd></div>
        <div><dt>Data included</dt><dd>{data(plan.transferGb)} a month</dd></div>
        <div><dt>Each GB sent after that</dt><dd>{money(plans.extraGbUsd)}</dd></div>
        {creditUsd !== null ? <div><dt>Your credit</dt><dd>{money(creditUsd)}<span className={cn(quiet, "block")}>{short ? null : `${lasts((creditUsd / (others + plan.priceUsd)) * 744)}${others ? " with all your servers" : ""}`}</span></dd></div> : null}
      </dl>
      {short ? <p className="text-sm">It needs {money(needed)} of credit to start, enough for {plans.startHours / 24} days. <AddCredit /></p> : null}
      {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
      <Button type="submit" variant="accent" className="w-full" disabled={busy || short || !plans.available || !name.trim() || !(tara || mine) || (mine && !sshKey)}>{busy ? "Creating…" : "Create server"}</Button>
      <p className={quiet}>Paid from your credit each hour, also while it is switched off. Delete it and the charges end.</p>
    </aside>
  </form>;
}

export function AddCredit() {
  return <Link href="/settings/usage" className="text-foreground underline underline-offset-2">Add credit</Link>;
}

/** The person's SSH key for a new server: one they keep, a new one made here, or their own public key file. */
function PickKey({ chosen, onChoose }: { chosen: SshKey | null; onChoose: (key: SshKey | null) => void }) {
  const [keys, setKeys] = useState<SshKey[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState("");
  const [fresh, setFresh] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const chooseFirst = useRef(onChoose);
  useEffect(() => { chooseFirst.current = onChoose; });
  useEffect(() => {
    let stale = false;
    client.keys().then((found) => { if (!stale) { setKeys(found); if (found[0]) chooseFirst.current(found[0]); } }, (failure) => { if (!stale) { setKeys([]); setProblem(errorText(failure)); } });
    return () => { stale = true; };
  }, []);

  const keep = async (work: () => Promise<SshKey>) => {
    setBusy(true);
    setProblem(null);
    try {
      const made = await work();
      setKeys((before) => [made, ...(before ?? []).filter((each) => each.id !== made.id)]);
      onChoose(made);
      setAdding(false);
      setText("");
    } catch (failure) { setProblem(errorText(failure)); }
    finally { setBusy(false); }
  };
  const make = () => keep(async () => {
    const pair = await makeKey("tara");
    const name = `Made ${new Date().toLocaleDateString()}`;
    const saved = await client.saveKey(name, pair.publicKey);
    const url = URL.createObjectURL(new Blob([pair.privateKey], { type: "application/octet-stream" }));
    const link = Object.assign(document.createElement("a"), { href: url, download: pair.fileName });
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    setFresh(pair.fileName);
    return saved;
  });
  const own = (key: string) => keep(() => {
    if (key.includes("PRIVATE KEY")) throw new Error("That is the private key. Choose the file that ends in .pub, and keep this one to yourself.");
    return client.saveKey(key.trim().split(/\s+/).slice(2).join(" ").slice(0, 60) || "My key", key);
  });

  if (!keys) return <p className="pl-6 text-sm text-muted-foreground">Loading…</p>;
  return <div className="space-y-3 pl-6">
    {keys.length ? <ul className="space-y-2">{keys.map((each) => <li key={each.id}>
      <label className={cn(card, "flex cursor-pointer items-center gap-3 p-3 has-focus-visible:ring-2 has-focus-visible:ring-ring", chosen?.id === each.id && "border-accent")}>
        <input type="radio" name="ssh-key" className="accent-accent" checked={chosen?.id === each.id} onChange={() => onChoose(each)} />
        <span className="min-w-0 flex-1"><span className="block truncate text-sm">{each.name}</span><span className={cn(quiet, "block truncate font-mono")}>{each.fingerprint}</span></span>
      </label>
    </li>)}</ul> : null}
    {fresh ? <p role="status" className="rounded-lg bg-muted p-3 text-sm">Your key was downloaded as <code>{fresh}</code>. Keep that file safe and never share it: we do not have a copy, and only it opens your server.</p> : null}
    <div className="flex flex-wrap gap-2">
      <Button type="button" size="sm" variant={keys.length ? "secondary" : "accent"} disabled={busy} onClick={() => void make()}><KeyRound aria-hidden="true" />Make a key for me</Button>
      <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => file.current?.click()}><Upload aria-hidden="true" />Upload my key (.pub)</Button>
      <Button type="button" size="sm" variant="ghost" aria-expanded={adding} onClick={() => setAdding(!adding)}>Paste it</Button>
      <input ref={file} type="file" accept=".pub,text/plain" className="hidden" aria-label="Your public key file" onChange={(event) => {
        const picked = event.target.files?.[0];
        event.target.value = "";
        if (!picked) return;
        if (picked.size > 16_384) setProblem("That file is too big to be a public key.");
        else void picked.text().then(own);
      }} />
    </div>
    {adding ? <div className="space-y-2"><Textarea aria-label="Your SSH public key" rows={3} spellCheck={false} placeholder="ssh-ed25519 AAAA…" value={text} onChange={(event) => setText(event.target.value)} /><Button type="button" size="sm" disabled={busy || !text.trim()} onClick={() => void own(text)}>Use this key</Button></div> : null}
    {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
  </div>;
}
