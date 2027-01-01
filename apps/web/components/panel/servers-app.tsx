"use client";

/** Servers in Orbit: the person's own Linux machines. What each is doing, how to get in, and renting one in a press.
 * The rules, prices and the signing in are in the core (`crates/cloud`); this shows them. */
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Box, Check, Copy, Cpu, HardDrive, KeyRound, MemoryStick, MessageSquare, Play, Plus, Power, RefreshCw, RotateCw, Server as ServerIcon, Trash2, Upload, X } from "lucide-react";
import { Button } from "@tara/ui/ui/button";
import { Input } from "@tara/ui/ui/input";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { Textarea } from "@tara/ui/ui/textarea";

import { confirmAction } from "@/components/confirm-host";
import { AppBar } from "@/components/panel/app-bar";
import { Plot } from "@/components/panel/markets-charts";
import { useAct } from "@/components/panel/use-act";
import { errorText } from "@/lib/api";
import { howLong, portRule, serversClient as client, size, stateOf, type Live, type Metrics, type Plans, type Points, type Rule, type Server, type SshKey } from "@/lib/servers/client";
import { makeKey } from "@/lib/servers/ssh-key";
import { cn } from "@/lib/utils";
import { usePanelStore } from "@/stores/panel-store";
import { useWorkspaceStore } from "@/stores/workspace-store";

const LOOK_EVERY = 10_000;
const SEEN = 60;
const card = "rounded-xl border border-border bg-card";
const quiet = "text-xs text-muted-foreground";
const money = (usd: number) => `$${usd.toFixed(usd < 1 ? 3 : 2)}`;

export function ServersApp({ bar, onText }: { bar: HTMLElement | null; onText: (text: string) => void }) {
  const viewer = useWorkspaceStore((state) => state.viewer.status);
  const pathname = usePathname();
  if (viewer === "loading") return <p className="p-4 text-sm text-muted-foreground">Loading…</p>;
  if (viewer !== "user") return <p className="p-4 text-sm text-muted-foreground">
    <Link href={`/login?next=${encodeURIComponent(pathname)}`} className="text-foreground underline underline-offset-2">Sign in</Link> to run a server of your own.
  </p>;
  return <Servers bar={bar} onText={onText} />;
}

type Tab = "overview" | "containers" | "console" | "settings";
const TABS = [["overview", "Overview"], ["containers", "Containers"], ["console", "Console"], ["settings", "Settings"]] as const;

function Servers({ bar, onText }: { bar: HTMLElement | null; onText: (text: string) => void }) {
  const looking = usePanelStore((state) => state.active === "servers");
  const changed = usePanelStore((state) => state.changed);
  const [servers, setServers] = useState<Server[] | null>(null);
  const [plans, setPlans] = useState<Plans | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [making, setMaking] = useState(false);
  const [tab, setTab] = useState<Tab>("overview");
  const [problem, setProblem] = useState<string | null>(null);
  const [again, setAgain] = useState(0);
  const refresh = () => setAgain((n) => n + 1);

  useEffect(() => {
    if (!looking) return;
    let stale = false;
    client.list().then((list) => { if (!stale) { setServers(list); setProblem(null); } }, (failure) => { if (!stale) setProblem(errorText(failure)); });
    return () => { stale = true; };
  }, [looking, changed, again]);
  useEffect(() => { client.plans().then(setPlans, () => {}); }, []);

  const busy = looking && !!servers?.some((server) => stateOf(server).busy);
  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(() => setAgain((n) => n + 1), 3000);
    return () => clearInterval(timer);
  }, [busy]);

  const server = servers?.find((each) => each.id === open);
  const home = () => { setOpen(null); setMaking(false); };
  const crumbs = server ? [{ label: "Servers", onSelect: home }, { label: server.name }]
    : making ? [{ label: "Servers", onSelect: home }, { label: "New server" }] : [{ label: "Servers" }];
  const menu = [
    { label: "Refresh", icon: RefreshCw, onSelect: refresh },
    { label: server ? `Ask Tara about ${server.name}` : "Ask Tara to set up a server", icon: MessageSquare, onSelect: () => onText(server ? `Look at my server "${server.name}" and tell me how it is doing.` : "Set up a server for me: ") },
  ];

  return <ScrollArea className="min-h-0 flex-1">
    <AppBar slot={bar} crumbs={crumbs} menu={menu} views={server?.status === "active" ? { value: tab, options: TABS, onChange: setTab } : undefined} />
    <div className="@container mx-auto w-full max-w-4xl space-y-4 p-4">
      {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
      {servers === null ? (problem ? null : <p className="text-sm text-muted-foreground">Loading…</p>)
        : server ? <One key={server.id} server={server} tab={tab} onTab={setTab} looking={looking} onChange={refresh} onGone={() => { home(); refresh(); }} onText={onText} />
          : making && plans ? <Make plans={plans} onMade={(made) => { setServers([made, ...servers]); setMaking(false); setTab("overview"); setOpen(made.id); }} />
            : <Home servers={servers} plans={plans} onOpen={(id) => { setTab("overview"); setOpen(id); }} onNew={() => setMaking(true)} />}
    </div>
  </ScrollArea>;
}

function State({ server }: { server: Server }) {
  const { label, tone } = stateOf(server);
  return <span className="inline-flex items-center gap-1.5 text-xs">
    <span aria-hidden="true" className={cn("size-2 rounded-full", { good: "bg-emerald-500", wait: "bg-amber-500", off: "bg-muted-foreground/50", bad: "bg-destructive" }[tone])} />{label}
  </span>;
}

function CopyText({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  return <Button type="button" size="icon-xs" variant="ghost" aria-label={done ? "Copied" : label} title={label}
    onClick={() => void navigator.clipboard?.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); }, () => {})}>
    {done ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
  </Button>;
}

function Home({ servers, plans, onOpen, onNew }: { servers: Server[]; plans: Plans | null; onOpen: (id: string) => void; onNew: () => void }) {
  const cheapest = plans?.plans[0];
  const off = plans?.available === false;
  if (!servers.length) return <section className="flex flex-col items-center gap-3 py-12 text-center">
    <ServerIcon aria-hidden="true" className="size-8 text-muted-foreground" />
    <h3 className="text-base font-medium">A server of your own, ready in under a minute</h3>
    <p className="max-w-md text-sm text-muted-foreground">It stays on, has its own address and comes with Docker. Tara can set it up, put your project on it and keep an eye on it.</p>
    {off ? <p className="text-sm">New servers are not available right now.</p> : <Button variant="accent" disabled={!plans} onClick={onNew}><Plus aria-hidden="true" />New server</Button>}
    {cheapest && !off ? <p className={quiet}>From {money(cheapest.hourlyUsd)} an hour, at most {money(cheapest.priceUsd)} a month. Delete it any time and the charges end.</p> : null}
  </section>;
  const full = !!plans && servers.filter((server) => server.status !== "failed").length >= plans.maxServers;
  return <>
    <div className="flex items-center gap-2">
      <p className="min-w-0 flex-1 text-sm text-muted-foreground">{money(servers.reduce((sum, server) => sum + server.monthUsd, 0))} so far this month</p>
      <Button variant="accent" size="sm" disabled={!plans || off || full} title={full ? `You can have up to ${plans?.maxServers}` : undefined} onClick={onNew}><Plus aria-hidden="true" />New server</Button>
    </div>
    <ul className="grid grid-cols-1 gap-3 @xl:grid-cols-2">
      {servers.map((server) => <li key={server.id}>
        <button type="button" onClick={() => onOpen(server.id)} className={cn(card, "flex w-full flex-col gap-2 p-4 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring")}>
          <span className="flex w-full items-center gap-2"><span className="min-w-0 flex-1 truncate text-sm font-medium">{server.name}</span><State server={server} /></span>
          <span className={quiet}>{server.publicIp ?? "Address on its way"}</span>
          <span className={quiet}>{plans?.plans.find((plan) => plan.id === server.plan)?.ramGb ?? "?"} GB memory · {money(server.monthUsd)} this month</span>
        </button>
      </li>)}
    </ul>
  </>;
}

function Make({ plans, onMade }: { plans: Plans; onMade: (server: Server) => void }) {
  const [name, setName] = useState("My server");
  const [planId, setPlanId] = useState(plans.plans[1]?.id ?? plans.plans[0].id);
  const [image, setImage] = useState(plans.images[0].id);
  const [tara, setTara] = useState(true);
  const [mine, setMine] = useState(false);
  const [sshKey, setSshKey] = useState<SshKey | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const purchase = useRef<{ what: string; key: string } | null>(null);
  const plan = plans.plans.find((each) => each.id === planId) ?? plans.plans[0];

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

  return <form onSubmit={submit} className="space-y-5">
    <label className="block space-y-1.5"><span className="text-sm font-medium">Name</span>
      <Input value={name} maxLength={40} onChange={(event) => setName(event.target.value)} /></label>
    <fieldset className="space-y-1.5"><legend className="text-sm font-medium">Size</legend>
      <div className="grid grid-cols-1 gap-2 @md:grid-cols-2">
        {plans.plans.map((each) => <label key={each.id} className={cn(card, "flex cursor-pointer items-start gap-3 p-3 has-focus-visible:ring-2 has-focus-visible:ring-ring", each.id === plan.id && "border-accent")}>
          <input type="radio" name="plan" className="mt-1 accent-accent" checked={each.id === plan.id} onChange={() => setPlanId(each.id)} />
          <span className="min-w-0 flex-1"><span className="block text-sm font-medium">{each.ramGb} GB memory</span><span className={quiet}>{each.vcpu} processors · {each.diskGb} GB disk</span></span>
          <span className="text-right"><span className="block text-sm">{`$${each.hourlyUsd.toFixed(3)}`}/hour</span><span className={quiet}>at most {money(each.priceUsd)}/month</span></span>
        </label>)}
      </div>
    </fieldset>
    <label className="block space-y-1.5"><span className="text-sm font-medium">System</span>
      <select value={image} onChange={(event) => setImage(event.target.value)} className="h-10 w-full rounded-md border border-input bg-background px-2 text-sm">
        {plans.images.map((each) => <option key={each.id} value={each.id}>{each.name}</option>)}
      </select></label>
    <fieldset className="space-y-2"><legend className="text-sm font-medium">Who can sign in</legend>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1 accent-accent" checked={tara} onChange={(event) => setTara(event.target.checked)} />
        <span>Tara, so she can set it up and show how it is doing<span className={cn(quiet, "block")}>She gets an SSH key of her own, kept in your Secrets. You can take it back any time.</span></span></label>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1 accent-accent" checked={mine} onChange={(event) => setMine(event.target.checked)} /><span>Me, from my own computer<span className={cn(quiet, "block")}>With an SSH key: a file that opens your server in place of a password.</span></span></label>
      {mine ? <PickKey chosen={sshKey} onChoose={setSshKey} /> : null}
    </fieldset>
    {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
    <div className="flex flex-wrap items-center gap-3">
      <Button type="submit" variant="accent" disabled={busy || !plans.available || !name.trim() || !(tara || (mine && sshKey)) || (mine && !sshKey)}>{busy ? "Creating…" : `Create for $${plan.hourlyUsd.toFixed(3)} an hour`}</Button>
      <p className={cn(quiet, "min-w-0 flex-1 basis-60")}>Paid from your credit by the hour while the server exists, stopped or not. Deleting it ends the charges.</p>
    </div>
  </form>;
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

/** What is happening inside, looked at again every few seconds while it is on screen. */
function useLive(server: Server, on: boolean) {
  const [live, setLive] = useState<Live | null>(null);
  const [seen, setSeen] = useState<Points>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const ready = on && server.taraAccess && !stateOf(server).busy && server.power === "running";
  useEffect(() => {
    if (!ready) return;
    let stale = false;
    let timer: ReturnType<typeof setTimeout>;
    const look = async () => {
      if (!document.hidden) {
        try {
          const found = await client.live(server.id);
          if (stale) return;
          setLive(found);
          setProblem(null);
          const { cpuPercent } = found;
          if (cpuPercent !== undefined) setSeen((before) => [...before, [Date.now() / 1000, cpuPercent] as [number, number]].slice(-SEEN));
        } catch (failure) { if (!stale) setProblem(errorText(failure)); }
      }
      if (!stale) timer = setTimeout(look, LOOK_EVERY);
    };
    void look();
    return () => { stale = true; clearTimeout(timer); };
  }, [ready, server.id]);
  return { live: ready ? live : null, seen, problem: ready ? problem : null, ready };
}

type Act = ReturnType<typeof useAct>["act"];

function One({ server, tab, onTab, looking, onChange, onGone, onText }: { server: Server; tab: Tab; onTab: (tab: Tab) => void; looking: boolean; onChange: () => void; onGone: () => void; onText: (text: string) => void }) {
  const { busy, problem, act } = useAct(onChange);
  const inside = useLive(server, looking && (tab === "overview" || tab === "containers"));
  const ssh = `ssh ${server.sshUser}@${server.publicIp ?? ""}`;

  if (server.status !== "active") return <section className={cn(card, "space-y-3 p-4")}>
    <State server={server} />
    <p className="text-sm">{server.status === "provisioning" ? "Your server is being made. This usually takes under a minute."
      : server.status === "suspended" ? "Credit ran out, so it was stopped. Add credit and it starts again by itself within a few minutes."
        : server.error ?? "It is going away."}</p>
    {server.deleteAfter ? <p className="text-sm text-destructive">Without credit it is deleted with everything on it on {new Date(server.deleteAfter).toLocaleString()}.</p> : null}
    {server.status === "suspended" || server.status === "failed" ? <Remove server={server} busy={busy} act={act} onGone={onGone} /> : null}
    {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
  </section>;

  return <>
    {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
    {tab === "overview" ? <>
      <section className={cn(card, "flex flex-wrap items-center gap-x-4 gap-y-2 p-4")}>
        <State server={server} />
        {server.publicIp ? <span className="inline-flex items-center gap-1 font-mono text-sm">{server.publicIp}<CopyText text={server.publicIp} label="Copy the address" /></span> : null}
        {inside.live?.uptimeSeconds ? <span className={quiet}>Up {howLong(inside.live.uptimeSeconds)}</span> : null}
        <span className={cn(quiet, "ml-auto")}>{money(server.monthUsd)} this month · ${server.hourlyUsd.toFixed(3)}/hour</span>
      </section>
      {server.power === "stopped" ? <p className="text-sm text-muted-foreground">It is stopped, and still costs the same. <button type="button" className="text-foreground underline underline-offset-2" onClick={() => onTab("settings")}>Start it</button>, or delete it to end the charges.</p>
        : !server.taraAccess ? <LetIn server={server} busy={busy} act={act} />
          : <Meters live={inside.live} problem={inside.problem} />}
      <Graphs server={server} seen={inside.seen} looking={looking} />
    </> : null}
    {tab === "containers" ? (server.taraAccess ? <Containers server={server} live={inside.live} problem={inside.problem} onText={onText} /> : <LetIn server={server} busy={busy} act={act} />) : null}
    {tab === "console" ? (server.taraAccess ? <Console server={server} /> : <LetIn server={server} busy={busy} act={act} />) : null}
    {tab === "settings" ? <>
      <Section title="Sign in yourself">
        {server.sshKeyFingerprint ? <p className="flex items-center gap-1 overflow-x-auto rounded-lg bg-muted px-3 py-2 font-mono text-sm">{ssh}<CopyText text={ssh} label="Copy the command" /></p>
          : <p className="text-sm text-muted-foreground">You did not give an SSH key, so only Tara can sign in. Ask her to add yours, or use the Console.</p>}
      </Section>
      <Section title="Tara's access"><Access server={server} busy={busy} act={act} /></Section>
      <Section title="Open ports"><Ports server={server} /></Section>
      <Section title="Power">
        <div className="flex flex-wrap gap-2">
          {server.power === "stopped" ? <Button size="sm" variant="secondary" disabled={busy} onClick={() => void act(() => client.power(server.id, "start"))}><Play aria-hidden="true" />Start</Button> : <>
            <Button size="sm" variant="secondary" disabled={busy} onClick={() => void confirmAction({ title: `Restart ${server.name}?`, description: "What runs on it is away for about a minute.", confirm: "Restart" }).then((yes) => { if (yes) void act(() => client.power(server.id, "reboot")); })}><RotateCw aria-hidden="true" />Restart</Button>
            <Button size="sm" variant="secondary" disabled={busy} onClick={() => void confirmAction({ title: `Stop ${server.name}?`, description: "What runs on it goes offline. A stopped server still costs the same.", confirm: "Stop" }).then((yes) => { if (yes) void act(() => client.power(server.id, "stop")); })}><Power aria-hidden="true" />Stop</Button>
          </>}
          <Remove server={server} busy={busy} act={act} onGone={onGone} />
        </div>
      </Section>
    </> : null}
  </>;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return <section aria-label={title} className={cn(card, "space-y-3 p-4")}><h3 className="text-sm font-medium">{title}</h3>{children}</section>;
}

function Remove({ server, busy, act, onGone }: { server: Server; busy: boolean; act: Act; onGone: () => void }) {
  return <Button size="sm" variant="destructive" disabled={busy} onClick={() => void confirmAction({ title: `Delete ${server.name}?`, description: "The server and everything on its disk are gone for good. The charges end.", confirm: "Delete for good", destructive: true })
    .then((yes) => { if (yes) void act(async () => { await client.remove(server.id); onGone(); }); })}><Trash2 aria-hidden="true" />Delete</Button>;
}

function LetIn({ server, busy, act }: { server: Server; busy: boolean; act: Act }) {
  return <Section title="Tara cannot see inside this server"><p className="text-sm text-muted-foreground">Let her in to see memory, disk and containers, and to have her set things up.</p><Access server={server} busy={busy} act={act} /></Section>;
}

function Access({ server, busy, act }: { server: Server; busy: boolean; act: Act }) {
  const [byHand, setByHand] = useState<string | null>(null);
  return <div className="space-y-2">
    <p className="text-sm text-muted-foreground">{server.taraAccess ? "Tara signs in with a key of her own, kept in your Secrets. Commands she wants to run still ask you first." : "She gets an SSH key of her own, kept in your Secrets. You can take it back any time."}</p>
    {server.taraAccess
      ? <Button size="sm" variant="secondary" disabled={busy} onClick={() => void confirmAction({ title: "Take away Tara's access?", description: "Her key is removed from the server. She can no longer set things up or show what is inside.", confirm: "Take it away" }).then((yes) => { if (yes) void act(() => client.access(server.id, false)); })}>Take it away</Button>
      : <Button size="sm" variant="accent" disabled={busy} onClick={() => void act(async () => { const answer = await client.access(server.id, true); setByHand(answer.installed === false ? answer.publicKey ?? null : null); })}>Let Tara in</Button>}
    {byHand ? <div className="space-y-1 text-sm"><p>One more step: add this line to <code>~/.ssh/authorized_keys</code> on the server.</p><p className="flex items-center gap-1 rounded-lg bg-muted px-3 py-2 font-mono text-xs break-all">{byHand}<CopyText text={byHand} label="Copy the line" /></p></div> : null}
  </div>;
}

function Meter({ icon: Icon, label, percent, detail }: { icon: typeof Cpu; label: string; percent?: number; detail: string }) {
  const high = percent !== undefined && percent >= 90;
  return <div className={cn(card, "space-y-2 p-4")}>
    <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><Icon aria-hidden="true" className="size-3.5" />{label}</p>
    <p className={cn("text-2xl font-medium tabular-nums", high && "text-destructive")}>{percent === undefined ? "–" : `${Math.round(percent)}%`}</p>
    <div role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent === undefined ? undefined : Math.round(percent)} className="h-1.5 overflow-hidden rounded-sm bg-muted">
      <div className={cn("h-full transition-[width] duration-500", high ? "bg-destructive" : "bg-accent")} style={{ width: `${Math.min(100, percent ?? 0)}%` }} />
    </div>
    <p className={quiet}>{detail}</p>
  </div>;
}

function Meters({ live, problem }: { live: Live | null; problem: string | null }) {
  const part = (of?: { usedMb: number; totalMb: number }) => (of?.totalMb ? (of.usedMb / of.totalMb) * 100 : undefined);
  const detail = (of?: { usedMb: number; totalMb: number }) => (of ? `${size(of.usedMb)} of ${size(of.totalMb)}` : "Looking…");
  return <section aria-label="Right now" className="space-y-2">
    <div className="grid grid-cols-1 gap-3 @md:grid-cols-3">
      <Meter icon={Cpu} label="Processor" percent={live?.cpuPercent} detail={live?.cpus ? `${live.cpus} processors` : "Looking…"} />
      <Meter icon={MemoryStick} label="Memory" percent={part(live?.memory)} detail={detail(live?.memory)} />
      <Meter icon={HardDrive} label="Disk" percent={part(live?.disk)} detail={detail(live?.disk)} />
    </div>
    {problem ? <p role="status" className={quiet}>{problem}</p> : null}
  </section>;
}

const RANGES = [[1, "1 hour"], [24, "1 day"], [168, "1 week"]] as const;

/** The provider's graphs. Where it gives none, what was seen since this screen opened. */
function Graphs({ server, seen, looking }: { server: Server; seen: Points; looking: boolean }) {
  const [hours, setHours] = useState(24);
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  useEffect(() => {
    if (!looking) return;
    let stale = false;
    const load = () => client.metrics(server.id, hours).then((found) => { if (!stale) setMetrics(found); }, () => { if (!stale) setMetrics(null); });
    void load();
    const timer = setInterval(load, 300_000);
    return () => { stale = true; clearInterval(timer); };
  }, [server.id, hours, looking]);
  const mb = (points: Points) => points.map(([at, bytes]) => [at, bytes / 1_048_576] as [number, number]);
  const cpu = metrics && metrics.cpuPercent.length > 1 ? metrics.cpuPercent : null;
  const now = cpu ?? seen;
  const total = (points: Points) => size(points.reduce((sum, [, bytes]) => sum + bytes, 0) / 1_048_576);
  return <section aria-label="Graphs" className="space-y-3">
    {cpu ? <div role="group" aria-label="How far back" className="flex gap-1">
      {RANGES.map(([value, label]) => <Button key={value} type="button" size="xs" variant={hours === value ? "secondary" : "ghost"} aria-pressed={hours === value} onClick={() => setHours(value)}>{label}</Button>)}
    </div> : null}
    <div className="grid grid-cols-1 gap-3 @xl:grid-cols-2">
      {now.length > 1 ? <div className={cn(card, "space-y-2 p-4")}>
        <p className="flex justify-between text-xs text-muted-foreground"><span>Processor{cpu ? "" : ", since you opened this"}</span><span>highest {Math.round(Math.max(...now.map(([, value]) => value)))}%</span></p>
        <Plot label="Processor use" lines={[{ points: now, className: "text-accent" }]} guides={[0, 100]} height={96} />
      </div> : null}
      {metrics && metrics.networkOutBytes.length > 1 ? <div className={cn(card, "space-y-2 p-4")}>
        <p className="flex justify-between text-xs text-muted-foreground"><span>Traffic</span><span>{total(metrics.networkInBytes)} in · {total(metrics.networkOutBytes)} out (dashed)</span></p>
        <Plot label="Traffic in and out" lines={[{ points: mb(metrics.networkInBytes), className: "text-accent" }, { points: mb(metrics.networkOutBytes), className: "text-muted-foreground", dashed: true }]} guides={[0]} height={96} />
      </div> : null}
    </div>
    {metrics?.healthy === false ? <p role="alert" className="text-sm text-destructive">The provider&apos;s own check of this machine is failing. Restarting it usually helps.</p> : null}
  </section>;
}

function Containers({ server, live, problem, onText }: { server: Server; live: Live | null; problem: string | null; onText: (text: string) => void }) {
  const [open, setOpen] = useState<string | null>(null);
  const [log, setLog] = useState<string | null>(null);
  const [again, setAgain] = useState(0);
  useEffect(() => {
    if (!open) return;
    let stale = false;
    client.logs(server.id, open).then((text) => { if (!stale) setLog(text); }, (failure) => { if (!stale) setLog(errorText(failure)); });
    return () => { stale = true; };
  }, [server.id, open, again]);
  if (!live) return <p className="text-sm text-muted-foreground">{problem ?? "Looking…"}</p>;
  if (!live.docker) return <p className="text-sm text-muted-foreground">Docker is still being set up. This takes about a minute on a new server.</p>;
  if (!live.containers.length) return <section className="flex flex-col items-center gap-3 py-10 text-center">
    <Box aria-hidden="true" className="size-7 text-muted-foreground" /><p className="text-sm text-muted-foreground">Nothing runs here yet.</p>
    <Button size="sm" variant="accent" onClick={() => onText(`Put this on my server "${server.name}": `)}><MessageSquare aria-hidden="true" />Ask Tara to deploy something</Button>
  </section>;
  return <ul className="space-y-2">{live.containers.map((each) => <li key={each.name} className={card}>
    <button type="button" aria-expanded={open === each.name} onClick={() => { setLog(null); setOpen(open === each.name ? null : each.name); }} className="flex min-h-12 w-full items-center gap-3 rounded-xl px-4 py-2 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring">
      <span aria-hidden="true" className={cn("size-2 shrink-0 rounded-full", each.state !== "running" ? "bg-destructive" : each.status.includes("unhealthy") ? "bg-amber-500" : "bg-emerald-500")} />
      <span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{each.name}</span><span className={cn(quiet, "block truncate")}>{each.image}</span></span>
      <span className={quiet}>{each.status}</span>
    </button>
    {open === each.name ? <div className="border-t border-border p-3">
      <div className="mb-2 flex items-center justify-between"><p className={quiet}>Last 200 lines</p><Button size="xs" variant="ghost" onClick={() => setAgain((n) => n + 1)}><RefreshCw aria-hidden="true" />Refresh</Button></div>
      <pre className="max-h-80 overflow-auto rounded-lg bg-muted p-3 text-xs whitespace-pre-wrap">{log === null ? "Reading…" : log || "It has printed nothing."}</pre>
    </div> : null}
  </li>)}</ul>;
}

function Console({ server }: { server: Server }) {
  const [command, setCommand] = useState("");
  const [done, setDone] = useState<{ id: number; command: string; out: string; code: number | null }[]>([]);
  const [busy, setBusy] = useState(false);
  const count = useRef(0);
  const run = async (event: FormEvent) => {
    event.preventDefault();
    const asked = command.trim();
    if (!asked || busy) return;
    setBusy(true);
    setCommand("");
    const id = (count.current += 1);
    try {
      const answer = await client.command(server.id, asked);
      setDone((before) => [...before, { id, command: asked, out: [answer.stdout, answer.stderr].filter(Boolean).join("\n"), code: answer.exitCode }].slice(-30));
    } catch (failure) { setDone((before) => [...before, { id, command: asked, out: errorText(failure), code: 1 }].slice(-30)); }
    finally { setBusy(false); }
  };
  return <section aria-label="Console" className={cn(card, "space-y-3 p-4 font-mono text-xs")}>
    {!done.length && !busy ? <p className="font-sans text-sm text-muted-foreground">Each line runs on the server by itself, as {server.sshUser}. Programs that ask questions, such as editors, do not work here.</p> : null}
    <div aria-live="polite" className="space-y-3">{done.map((each) => <div key={each.id}>
      <p><span className="text-muted-foreground">$</span> {each.command}{each.code ? <span className="text-destructive"> (exit {each.code})</span> : null}</p>
      {each.out ? <pre className="mt-1 whitespace-pre-wrap text-muted-foreground">{each.out}</pre> : null}
    </div>)}</div>
    <form onSubmit={run} className="flex items-center gap-2">
      <span aria-hidden="true" className="text-muted-foreground">$</span>
      <Input aria-label="Command" autoComplete="off" autoCapitalize="off" spellCheck={false} placeholder={busy ? "Running…" : "docker ps"} value={command} onChange={(event) => setCommand(event.target.value)} className="font-mono" />
      <Button type="submit" size="sm" disabled={busy || !command.trim()}>Run</Button>
    </form>
  </section>;
}

function Ports({ server }: { server: Server }) {
  const [rules, setRules] = useState<Rule[] | null>(null);
  const [again, setAgain] = useState(0);
  const [port, setPort] = useState("");
  const { busy, problem, act } = useAct(() => setAgain((n) => n + 1));
  const [unread, setUnread] = useState<string | null>(null);
  useEffect(() => {
    let stale = false;
    client.firewall(server.id).then((found) => { if (!stale) { setRules(found); setUnread(null); } }, (failure) => { if (!stale) setUnread(errorText(failure)); });
    return () => { stale = true; };
  }, [server.id, again]);
  const wanted = portRule(port);
  const name = (rule: Rule) => `${rule.fromPort}${rule.toPort !== rule.fromPort ? `-${rule.toPort}` : ""}${rule.protocol === "udp" ? " udp" : ""}`;
  if (!rules) return <p className="text-sm text-muted-foreground">{unread ?? "Reading…"}</p>;
  return <div className="space-y-3">
    <ul className="flex flex-wrap gap-2">{rules.map((rule, at) => <li key={`${at}:${name(rule)}`} className="inline-flex min-h-9 items-center gap-1 rounded-md border border-border pl-3 text-sm">
      {name(rule)}<span className={quiet}>{{ 22: "sign in", 80: "web", 443: "secure web" }[rule.fromPort] ?? ""}</span>
      {rule.fromPort <= 22 && rule.toPort >= 22 ? <span className="pr-3" /> : <Button size="icon-xs" variant="ghost" disabled={busy} aria-label={`Close port ${name(rule)}`} onClick={() => void act(() => client.setFirewall(server.id, rules.filter((_, index) => index !== at)))}><X aria-hidden="true" /></Button>}
    </li>)}</ul>
    <form className="flex items-center gap-2" onSubmit={(event) => { event.preventDefault(); if (wanted) void act(async () => { await client.setFirewall(server.id, [...rules, wanted]); setPort(""); }); }}>
      <Input aria-label="Port to open" inputMode="numeric" placeholder="443" value={port} onChange={(event) => setPort(event.target.value)} className="w-32" />
      <Button type="submit" size="sm" variant="secondary" disabled={busy || !wanted}>Open to everyone</Button>
    </form>
    {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
  </div>;
}
