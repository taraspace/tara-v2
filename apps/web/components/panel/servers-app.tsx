"use client";

/** Servers in Orbit: the person's own Linux machines, all of them at a glance. How each is doing, what is on it and what it
 * costs are said in plain words; the numbers are behind them. The rules, prices and the signing in are in the core
 * (`crates/cloud`); this shows them. */
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Box, Check, CircleHelp, Cpu, Database, ExternalLink, Globe, HardDrive, LayoutGrid, LoaderCircle, MemoryStick, MessageSquare, PackageOpen, Play, Plug, Plus, Power, RefreshCw, RotateCw, Server as ServerIcon, Trash2, X } from "lucide-react";
import { Button } from "@tara/ui/ui/button";
import { Input } from "@tara/ui/ui/input";
import { ScrollArea } from "@tara/ui/ui/scroll-area";

import { confirmAction } from "@/components/confirm-host";
import { AppBar } from "@/components/panel/app-bar";
import { Plot } from "@/components/panel/markets-charts";
import { AddCredit, NewServer } from "@/components/panel/servers-new";
import { ConnectServer, Disconnect, NotYet } from "@/components/panel/servers-own";
import { Bar, card, CopyText, Dot, quiet, Section, State } from "@/components/panel/servers-parts";
import { useAct } from "@/components/panel/use-act";
import { errorText } from "@/lib/api";
import { byMonthEnd, data, health, howLong, lasts, money, portRule, serversClient as client, size, stateOf, type Live, type Listed, type Metrics, type Plans, type Points, type Rule, type Server, type Site } from "@/lib/servers/client";
import { cn } from "@/lib/utils";
import { usePanelStore } from "@/stores/panel-store";
import { useWorkspaceStore } from "@/stores/workspace-store";

const SEEN = 60;
/** With less credit than this, in hours, the screen says so. */
const LOW = 72;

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
const TABS = [["overview", "Overview"], ["containers", "Running"], ["console", "Terminal"], ["settings", "Settings"]] as const;
type Ask = (text: string) => void;

function Servers({ bar, onText }: { bar: HTMLElement | null; onText: Ask }) {
  const looking = usePanelStore((state) => state.active === "servers");
  const changed = usePanelStore((state) => state.changed);
  const [listed, setListed] = useState<Listed | null>(null);
  const [plans, setPlans] = useState<Plans | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [making, setMaking] = useState<false | "rent" | "connect">(false);
  const [tab, setTab] = useState<Tab>("overview");
  const [problem, setProblem] = useState<string | null>(null);
  const [again, setAgain] = useState(0);
  const refresh = () => setAgain((n) => n + 1);

  useEffect(() => {
    if (!looking) return;
    let stale = false;
    client.list().then((found) => { if (!stale) { setListed(found); setProblem(null); } }, (failure) => { if (!stale) setProblem(errorText(failure)); });
    return () => { stale = true; };
  }, [looking, changed, again]);
  useEffect(() => { client.plans().then(setPlans, () => {}); }, []);

  const servers = listed?.servers ?? [];
  const busy = looking && servers.some((server) => stateOf(server).busy);
  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(() => setAgain((n) => n + 1), 3000);
    return () => clearInterval(timer);
  }, [busy]);

  const server = servers.find((each) => each.id === open);
  const inside = useInside(looking && !making ? (server ? [server] : servers) : [], server ? 10_000 : 20_000);
  const home = () => { setOpen(null); setMaking(false); };
  const go = (id: string, to: Tab = "overview") => { setMaking(false); setTab(to); setOpen(id); };
  const crumbs = server ? [{ label: "Servers", onSelect: home }, { label: server.name }]
    : making ? [{ label: "Servers", onSelect: home }, { label: making === "connect" ? "Connect a server" : "New server" }] : [{ label: "Servers" }];
  const menu = [
    { label: "Refresh", icon: RefreshCw, onSelect: refresh },
    { label: server ? `Ask Tara about ${server.name}` : "Ask Tara to set up a server", icon: MessageSquare, onSelect: () => onText(server ? `Look at my server "${server.name}" and tell me how it is doing.` : "Set up a server for me: ") },
  ];

  return <ScrollArea className="min-h-0 flex-1">
    <AppBar slot={bar} crumbs={crumbs} menu={menu} views={server?.status === "active" && !server.setup ? { value: tab, options: TABS, onChange: setTab } : undefined} />
    <div className="@container mx-auto w-full max-w-5xl space-y-5 p-4">
      {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
      {server && servers.length > 1 ? <nav aria-label="Your servers" className="flex flex-wrap gap-1">
        {servers.map((each) => <Button key={each.id} type="button" size="sm" variant={each.id === server.id ? "secondary" : "ghost"} aria-current={each.id === server.id ? "true" : undefined} onClick={() => go(each.id, each.status === "active" ? tab : "overview")}><Dot tone={stateOf(each).tone} /><span className="max-w-40 truncate">{each.name}</span></Button>)}
      </nav> : null}
      {listed === null ? (problem ? null : <p className="text-sm text-muted-foreground">Loading…</p>)
        : server ? <One key={server.id} server={server} inside={inside[server.id]} sites={listed.sites.filter((site) => site.serverId === server.id)} tab={tab} onTab={setTab} looking={looking} onChange={refresh} onGone={() => { home(); refresh(); }} onText={onText} />
          : making === "connect" ? <ConnectServer taken={servers.map((each) => each.name)} onMade={(made) => { setListed({ ...listed, servers: [made, ...servers.filter((each) => each.id !== made.id)] }); go(made.id); }} />
          : making && plans ? <NewServer plans={plans} creditUsd={listed.creditUsd} others={servers.reduce((sum, each) => sum + (each.status === "active" || each.status === "provisioning" ? each.priceUsd : 0), 0)} taken={servers.map((each) => each.name)} onMade={(made) => { setListed({ ...listed, servers: [made, ...servers] }); go(made.id); }} />
            : servers.length ? <Dashboard listed={listed} inside={inside} plans={plans} onOpen={go} onNew={() => setMaking("rent")} onConnect={() => setMaking("connect")} onText={onText} />
              : <Welcome plans={plans} onNew={() => setMaking("rent")} onConnect={() => setMaking("connect")} onText={onText} />}
    </div>
  </ScrollArea>;
}

/** What is known of one server from inside it: the last look, and the processor since this screen opened. */
type Inside = { live: Live | null; seen: Points; problem: string | null };
const canLook = (server: Server) => server.status === "active" && server.taraAccess && !server.setup && server.power !== "stopped";

/** Looks into each of these servers again and again while they are on screen. */
function useInside(servers: Server[], every: number): Record<string, Inside> {
  const [inside, setInside] = useState<Record<string, Inside>>({});
  const ids = servers.filter(canLook).map((server) => server.id).sort().join();
  useEffect(() => {
    if (!ids) return;
    let stale = false;
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const look = async (id: string) => {
      if (!document.hidden) {
        const put = (change: (before: Inside) => Inside) => { if (!stale) setInside((all) => ({ ...all, [id]: change(all[id] ?? { live: null, seen: [], problem: null }) })); };
        try {
          const live = await client.live(id);
          const { cpuPercent } = live;
          put((before) => ({ live, problem: null, seen: cpuPercent === undefined ? before.seen : [...before.seen, [Date.now() / 1000, cpuPercent] as [number, number]].slice(-SEEN) }));
        } catch (failure) { put((before) => ({ ...before, problem: errorText(failure) })); }
      }
      if (!stale) timers.add(setTimeout(() => void look(id), every));
    };
    ids.split(",").forEach((id) => void look(id));
    return () => { stale = true; timers.forEach(clearTimeout); };
  }, [ids, every]);
  return inside;
}

const part = (of?: { usedMb: number; totalMb: number }) => (of?.totalMb ? (of.usedMb / of.totalMb) * 100 : undefined);

/** The first time here: what a server is, and three things to do with one. */
function Welcome({ plans, onNew, onConnect, onText }: { plans: Plans | null; onNew: () => void; onConnect: () => void; onText: Ask }) {
  const cheapest = plans?.plans[0];
  const off = plans?.available === false;
  return <div className="space-y-8 py-6">
    <section className="mx-auto max-w-xl space-y-4 text-center">
      <ServerIcon aria-hidden="true" className="mx-auto size-8 text-accent" />
      <h3 className="text-2xl font-medium text-balance">Your own computer on the internet</h3>
      <p className="text-sm text-pretty text-muted-foreground">A server stays on day and night, so your website or app is always there for anyone to open. You do not need to know how one works: tell Tara what you want on it and she does the rest.</p>
      {off ? <p className="text-sm">New servers are not available right now.</p> : null}
      <div className="flex flex-wrap justify-center gap-2">
        {off ? null : <Button variant="accent" disabled={!plans} onClick={onNew}><Plus aria-hidden="true" />Get a server</Button>}
        <Button variant="secondary" onClick={onConnect}><Plug aria-hidden="true" />Connect one I have</Button>
      </div>
      {cheapest && !off ? <p className={quiet}>From ${cheapest.hourlyUsd.toFixed(3)} an hour, never more than {money(cheapest.priceUsd)} a month. Ready in about a minute.</p> : null}
    </section>
    <Ideas onText={onText} />
  </div>;
}

/** Things to do with a server, as the person would say them. With none yet, Tara offers to get one first. */
function Ideas({ server, onText }: { server?: Server; onText: Ask }) {
  const where = server ? ` on my server "${server.name}"` : " on a server of my own";
  return <ul className="grid grid-cols-1 gap-3 @xl:grid-cols-3">{[
    { icon: Globe, title: "Put my website online", note: "One you made with Tara, at its own web address", run: () => onText(`Put my website${where}. Show me my projects so I can pick one.`) },
    { icon: PackageOpen, title: "Install a ready-made app", note: "A blog, a form builder, automations and more", run: () => usePanelStore.getState().launch("deployments") },
    { icon: Database, title: "Something else", note: "A bot, a database, a game server: just say it", run: () => onText(`I want to run this${where}: `) },
  ].map(({ icon: Icon, title, note, run }) => <li key={title}>
    <button type="button" onClick={run} className={cn(card, "flex h-full w-full items-start gap-3 p-4 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring")}>
      <Icon aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-accent" /><span><span className="block text-sm font-medium">{title}</span><span className={quiet}>{note}</span></span>
    </button>
  </li>)}</ul>;
}

/** Every server at a glance: is all well, what it costs, and each one live. */
function Dashboard({ listed, inside, plans, onOpen, onNew, onConnect, onText }: { listed: Listed; inside: Record<string, Inside>; plans: Plans | null; onOpen: (id: string, tab?: Tab) => void; onNew: () => void; onConnect: () => void; onText: Ask }) {
  const { servers, sites, creditHours, creditUsd } = listed;
  const well = servers.map((server) => health(server, inside[server.id]?.live));
  const wrong = well.filter((each) => each.tone === "bad").length;
  const waiting = well.some((each) => each.tone === "wait");
  const sum = (of: (server: Server) => number) => servers.reduce((total, server) => total + of(server), 0);
  const rented = servers.filter((server) => !server.own);
  const full = !!plans && rented.filter((server) => server.status !== "failed").length >= plans.maxServers;
  return <>
    <header className="flex flex-wrap items-center gap-3">
      <h3 className="min-w-0 flex-1 basis-60 text-xl font-medium text-balance">{wrong ? `${wrong === 1 ? "One server needs" : `${wrong} servers need`} your attention` : creditHours !== null && creditHours < LOW ? "Your credit is running low" : waiting ? "Getting things ready" : servers.length === 1 ? "Your server is doing well" : "All your servers are doing well"}</h3>
      <Button variant="secondary" size="sm" onClick={onConnect}><Plug aria-hidden="true" />Connect one I have</Button>
      <Button variant="accent" size="sm" disabled={!plans || plans.available === false || full} title={full ? `You can have up to ${plans?.maxServers}` : undefined} onClick={onNew}><Plus aria-hidden="true" />New server</Button>
    </header>
    <LowCredit hours={creditHours} />
    {rented.length ? <dl className={cn(card, "grid grid-cols-2 gap-px overflow-hidden bg-border @2xl:grid-cols-4 [&>div]:bg-card [&>div]:p-4 [&_dt]:text-xs [&_dt]:text-muted-foreground [&_dd]:text-xl [&_dd]:font-medium [&_dd]:tabular-nums [&_p]:text-xs [&_p]:text-muted-foreground")}>
      <div><dt>Spent this month</dt><dd>{money(sum((server) => server.monthUsd))}</dd><p>{rented.length === 1 ? "1 server" : `${rented.length} servers`}</p></div>
      <div><dt>By the end of the month</dt><dd>{money(sum((server) => byMonthEnd(server)))}</dd><p>if you keep {rented.length === 1 ? "it" : "them"}</p></div>
      <div><dt>Your credit</dt><dd>{money(creditUsd)}</dd><p>{creditHours === null ? "nothing uses it" : lasts(creditHours)}</p></div>
      <div><dt>Data used</dt><dd>{data(sum((server) => server.trafficGb))}</dd><p>of {data(sum((server) => server.trafficLimitGb))} included</p></div>
    </dl> : null}
    <ul className="grid grid-cols-1 gap-3 @2xl:grid-cols-2">
      {servers.map((server, at) => <Tile key={server.id} server={server} live={inside[server.id]?.live ?? null} well={well[at]} sites={sites.filter((site) => site.serverId === server.id)} onOpen={onOpen} />)}
    </ul>
    <section aria-label="Ask Tara" className="space-y-2">
      <h4 className="text-sm font-medium">Ask Tara</h4>
      <div className="flex flex-wrap gap-2">{[
        "Check all my servers and tell me if anything needs fixing.",
        rented.length > 1 ? "Which of my servers costs the most for what it does, and can I save money?" : rented.length ? "Can I save money on my server?" : "Show me what is on my server and what it still has room for.",
        "Put one of my websites on my server.",
      ].map((text) => <Button key={text} type="button" size="sm" variant="secondary" className="h-auto min-h-9 text-left whitespace-normal" onClick={() => onText(text)}>{text}</Button>)}</div>
    </section>
  </>;
}

function LowCredit({ hours }: { hours: number | null }) {
  if (hours === null || hours >= LOW) return null;
  return <p role="status" className="rounded-xl border border-destructive/50 p-4 text-sm">Your credit {lasts(hours)}. After that your servers stop, and 3 days later they are deleted with everything on them. <AddCredit /></p>;
}

function Tile({ server, live, well, sites, onOpen }: { server: Server; live: Live | null; well: ReturnType<typeof health>; sites: Site[]; onOpen: (id: string, tab?: Tab) => void }) {
  const running = live?.containers.filter((each) => each.state === "running").length ?? 0;
  return <li className={cn(card, "relative flex flex-col gap-4 p-4 hover:bg-muted has-[h4_button:focus-visible]:ring-2 has-[h4_button:focus-visible]:ring-ring")}>
    <div className="space-y-1">
      <div className="flex items-center gap-2"><h4 className="min-w-0 flex-1 truncate text-base font-medium">
        {/* The whole card opens the server; what is over it stays its own. */}
        <button type="button" onClick={() => onOpen(server.id)} className="max-w-full truncate outline-none after:absolute after:inset-0 after:rounded-xl">{server.name}</button>
      </h4><State server={server} /></div>
      <p className={cn("text-sm", well.tone === "bad" ? "text-destructive" : "text-muted-foreground")}>{well.says}</p>
    </div>
    {canLook(server) ? <div className="grid grid-cols-3 gap-4">{([["Processor", live?.cpuPercent], ["Memory", part(live?.memory)], ["Disk", part(live?.disk)]] as const).map(([label, percent]) => <div key={label} className="space-y-1.5">
      <p className="flex justify-between gap-1 text-xs"><span className="text-muted-foreground">{label}</span><span className="tabular-nums">{percent === undefined ? "–" : `${Math.round(percent)}%`}</span></p><Bar label={`${label} of ${server.name}`} percent={percent} />
    </div>)}</div> : null}
    <div className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
      {sites.map((site) => <SiteLink key={site.projectId} site={site} className="relative z-10" />)}
      {!sites.length && live ? <span>{running ? `${running} running` : "Nothing on it yet"}</span> : null}
      <span className="ml-auto tabular-nums">{server.own ? "Your own" : `${money(server.monthUsd)} this month`}</span>
    </div>
  </li>;
}

function SiteLink({ site, className }: { site: Site; className?: string }) {
  return <a href={site.url} target="_blank" rel="noreferrer" className={cn("inline-flex min-h-6 min-w-0 items-center gap-1 rounded-sm text-foreground underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-ring", className)}><Globe aria-hidden="true" className="size-3.5 shrink-0" /><span className="truncate">{site.name}</span><ExternalLink aria-hidden="true" className="size-3 shrink-0" /></a>;
}

type Act = ReturnType<typeof useAct>["act"];

function One({ server, inside, sites, tab, onTab, looking, onChange, onGone, onText }: { server: Server; inside?: Inside; sites: Site[]; tab: Tab; onTab: (tab: Tab) => void; looking: boolean; onChange: () => void; onGone: () => void; onText: Ask }) {
  const { busy, problem, act } = useAct(onChange);
  const live = inside?.live ?? null;
  // Docker is set up in the first minutes. One without it later is as its owner wants it.
  const [isNew] = useState(() => Date.now() - Date.parse(server.createdAt) < 600_000);
  const ssh = `ssh ${server.sshPort === 22 ? "" : `-p ${server.sshPort} `}${server.sshUser}@${server.publicIp ?? ""}`;
  const well = health(server, live);
  const alert = problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null;

  if (server.status === "provisioning" || (server.status === "active" && !server.own && canLook(server) && !live?.docker && isNew)) return <>{alert}<GettingReady server={server} live={live} /></>;
  if (server.setup) return <>{alert}<NotYet server={server} onDone={onChange} /><Disconnect server={server} busy={busy} act={act} onGone={onGone} /></>;
  if (server.status !== "active") return <section className={cn(card, "space-y-3 p-4")}>
    <State server={server} />
    <p className="text-sm">{server.status === "suspended" ? <>Credit ran out, so it was stopped. Nothing on it is lost: <AddCredit /> and it starts again by itself within a few minutes.</> : server.error ?? "It is going away."}</p>
    {server.deleteAfter ? <p className="text-sm text-destructive">Without credit it is deleted with everything on it on {new Date(server.deleteAfter).toLocaleString()}.</p> : null}
    {server.status === "suspended" || server.status === "failed" ? <Remove server={server} busy={busy} act={act} onGone={onGone} /> : null}
    {alert}
  </section>;

  return <>
    {alert}
    {tab === "overview" ? <>
      <section className="space-y-2">
        <h3 className="flex items-center gap-2 text-xl font-medium"><Dot tone={well.tone} />{well.title}</h3>
        <p className="text-sm text-muted-foreground">{well.says}{live?.uptimeSeconds ? ` On for ${howLong(live.uptimeSeconds)}.` : ""}</p>
        <div className="flex flex-wrap items-center gap-2 pt-1">
          {well.fix ? <Button size="sm" variant="accent" onClick={() => onText(`My server "${server.name}" has a problem: ${well.says} Find out why and tell me how to fix it.`)}><MessageSquare aria-hidden="true" />Ask Tara to fix it</Button> : null}
          {server.power === "stopped" ? <Button size="sm" variant="accent" disabled={busy} onClick={() => void act(() => client.power(server.id, "start"))}><Play aria-hidden="true" />Switch it on</Button> : null}
          {server.publicIp ? <span className="inline-flex items-center gap-1 text-sm"><span className="text-muted-foreground">Address</span><span className="font-mono">{server.publicIp}</span><CopyText text={server.publicIp} label="Copy the address" /></span> : null}
        </div>
      </section>
      {server.power !== "stopped" && !server.taraAccess ? <LetIn server={server} busy={busy} act={act} /> : null}
      {live ? <>
        <section aria-label="On this server" className="space-y-2">
          <h4 className="text-sm font-medium">{live.containers.length ? "On this server" : "What do you want on it?"}</h4>
          {live.containers.length ? <div className={cn(card, "flex flex-wrap items-center gap-x-4 gap-y-2 p-4 text-sm")}>
            {sites.map((site) => <SiteLink key={site.projectId} site={site} />)}
            <span className="text-muted-foreground">{live.containers.filter((each) => each.state === "running").length} of {live.containers.length} programs running</span>
            <span className="ml-auto flex flex-wrap gap-2"><Button size="sm" variant="secondary" onClick={() => onTab("containers")}><LayoutGrid aria-hidden="true" />See them</Button><Button size="sm" variant="secondary" onClick={() => onText(`Put this on my server "${server.name}": `)}><Plus aria-hidden="true" />Add something</Button></span>
          </div> : <Ideas server={server} onText={onText} />}
        </section>
        <Meters live={live} problem={inside?.problem ?? null} />
      </> : null}
      {server.own ? null : <Cost server={server} />}
      <Graphs server={server} seen={inside?.seen ?? []} looking={looking && !server.own} />
    </> : null}
    {tab === "containers" ? (server.taraAccess ? <Containers server={server} live={live} problem={inside?.problem ?? null} onText={onText} /> : <LetIn server={server} busy={busy} act={act} />) : null}
    {tab === "console" ? (server.taraAccess ? <Console server={server} /> : <LetIn server={server} busy={busy} act={act} />) : null}
    {tab === "settings" && server.own ? <>
      <Section title="Sign in from your computer"><p className="flex items-center gap-1 overflow-x-auto rounded-lg bg-muted px-3 py-2 font-mono text-sm">{ssh}<CopyText text={ssh} label="Copy the command" /></p></Section>
      <Section title="Disconnect"><p className="text-sm text-muted-foreground">Tara&apos;s key comes off the server and it leaves this list. Everything on it stays as it is. Turning it off, its firewall and its bill are with the company you rent it from.</p><Disconnect server={server} busy={busy} act={act} onGone={onGone} /></Section>
    </> : null}
    {tab === "settings" && !server.own ? <>
      <Section title="On and off">
        <div className="flex flex-wrap gap-2">
          {server.power === "stopped" ? <Button size="sm" variant="secondary" disabled={busy} onClick={() => void act(() => client.power(server.id, "start"))}><Play aria-hidden="true" />Switch on</Button> : <>
            <Button size="sm" variant="secondary" disabled={busy} onClick={() => void confirmAction({ title: `Restart ${server.name}?`, description: "What runs on it is away for about a minute.", confirm: "Restart" }).then((yes) => { if (yes) void act(() => client.power(server.id, "reboot")); })}><RotateCw aria-hidden="true" />Restart</Button>
            <Button size="sm" variant="secondary" disabled={busy} onClick={() => void confirmAction({ title: `Switch off ${server.name}?`, description: "What runs on it goes offline. It still costs the same while it is off, and its address changes when it is on again.", confirm: "Switch off" }).then((yes) => { if (yes) void act(() => client.power(server.id, "stop")); })}><Power aria-hidden="true" />Switch off</Button>
          </>}
        </div>
      </Section>
      <Section title="Tara's access"><Access server={server} busy={busy} act={act} /></Section>
      <Section title="Sign in from your computer">
        {server.sshKeyFingerprint ? <><p className="text-sm text-muted-foreground">Paste this into a terminal on the computer that has your key.</p><p className="flex items-center gap-1 overflow-x-auto rounded-lg bg-muted px-3 py-2 font-mono text-sm">{ssh}<CopyText text={ssh} label="Copy the command" /></p></>
          : <p className="text-sm text-muted-foreground">You did not give an SSH key, so only Tara can sign in. Ask her to add yours, or use the Terminal here.</p>}
      </Section>
      <Section title="Doors open to the internet"><p className="text-sm text-muted-foreground">Each number is a port: a door that people and programs can reach. Keep closed what you do not use.</p><Ports server={server} /></Section>
      <Section title="Delete this server"><p className="text-sm text-muted-foreground">Everything on it is gone for good, and the charges end.</p><Remove server={server} busy={busy} act={act} onGone={onGone} /></Section>
    </> : null}
  </>;
}

/** A new server on its way: each step is ticked when it is really done. */
function GettingReady({ server, live }: { server: Server; live: Live | null }) {
  const made = server.status === "active";
  const steps = [
    { title: "Your server is made", done: made },
    { title: "It has its own address", done: made && !!server.publicIp, note: server.publicIp },
    ...(server.taraAccess ? [{ title: "Tara is inside", done: !!live }, { title: "Ready for websites and apps", done: !!live?.docker }] : []),
  ];
  const now = steps.findIndex((step) => !step.done);
  return <section aria-live="polite" className={cn(card, "mx-auto max-w-md space-y-5 p-6")}>
    <div className="space-y-1"><h3 className="text-xl font-medium">{made && live === null ? "Almost there" : "Getting your server ready"}</h3><p className="text-sm text-muted-foreground">This takes about a minute. You can leave this screen; it carries on.</p></div>
    <ol className="space-y-3">{steps.map((step, at) => <li key={step.title} className={cn("flex items-center gap-3 text-sm", !step.done && at !== now && "text-muted-foreground")}>
      {step.done ? <Check aria-label="Done" className="size-4 text-accent" /> : at === now ? <LoaderCircle aria-label="Working" className="size-4 animate-spin motion-reduce:animate-none" /> : <span aria-hidden="true" className="mx-1 size-2 rounded-full bg-muted" />}
      <span>{step.title}</span>{step.done && "note" in step && step.note ? <span className="ml-auto font-mono text-xs text-muted-foreground">{step.note}</span> : null}
    </li>)}</ol>
  </section>;
}

/** What it costs and the data it used, before either is a surprise. */
function Cost({ server }: { server: Server }) {
  const used = server.trafficLimitGb ? (server.trafficGb / server.trafficLimitGb) * 100 : 100;
  return <section aria-label="Cost and data" className="grid grid-cols-1 gap-3 @xl:grid-cols-2">
    <div className={cn(card, "space-y-2 p-4")}>
      <p className={quiet}>Cost this month</p>
      <p className="text-2xl font-medium tabular-nums">{money(server.monthUsd)}</p>
      <p className={quiet}>About {money(byMonthEnd(server))} by the end of the month if you keep it. ${server.hourlyUsd.toFixed(3)} an hour, never more than {money(server.priceUsd)} a month{server.extraUsd ? `, and ${money(server.extraUsd)} of extra data so far` : ""}.</p>
    </div>
    <div className={cn(card, "space-y-2 p-4")}>
      <p className={quiet}>Data this month</p>
      <p className="text-2xl font-medium tabular-nums">{data(server.trafficGb)}<span className="text-sm font-normal text-muted-foreground"> of {data(server.trafficLimitGb)}</span></p>
      <Bar label="Data used this month" percent={used} />
      <p className={quiet}>{used >= 100 ? "All that was included is used. Each GB sent now costs extra." : used >= 80 ? "Nearly all used. After that each GB sent costs extra." : "Visitors opening your sites use this. There is plenty left."}</p>
    </div>
  </section>;
}

function Remove({ server, busy, act, onGone }: { server: Server; busy: boolean; act: Act; onGone: () => void }) {
  return <Button size="sm" variant="destructive" disabled={busy} onClick={() => void confirmAction({ title: `Delete ${server.name}?`, description: "The server and everything on its disk are gone for good. The charges end.", confirm: "Delete for good", destructive: true })
    .then((yes) => { if (yes) void act(async () => { await client.remove(server.id); onGone(); }); })}><Trash2 aria-hidden="true" />Delete</Button>;
}

function LetIn({ server, busy, act }: { server: Server; busy: boolean; act: Act }) {
  return <Section title="Tara cannot see inside this server"><p className="text-sm text-muted-foreground">Let her in and she can show how it is doing, set things up and fix problems. She asks before she changes anything.</p><Access server={server} busy={busy} act={act} /></Section>;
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

function Meter({ icon: Icon, label, hint, percent, detail }: { icon: typeof Cpu; label: string; hint: string; percent?: number; detail: string }) {
  return <div className={cn(card, "space-y-2 p-4")}>
    <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><Icon aria-hidden="true" className="size-3.5" />{label}<span title={hint} className="ml-auto"><CircleHelp aria-hidden="true" className="size-3.5" /><span className="sr-only">{hint}</span></span></p>
    <p className={cn("text-2xl font-medium tabular-nums", percent !== undefined && percent >= 90 && "text-destructive")}>{percent === undefined ? "–" : `${Math.round(percent)}%`}</p>
    <Bar label={label} percent={percent} />
    <p className={quiet}>{detail}</p>
  </div>;
}

function Meters({ live, problem }: { live: Live; problem: string | null }) {
  const detail = (of?: { usedMb: number; totalMb: number }) => (of ? `${size(of.usedMb)} of ${size(of.totalMb)} used` : "Looking…");
  return <section aria-label="Right now" className="space-y-2">
    <div className="grid grid-cols-1 gap-3 @md:grid-cols-3">
      <Meter icon={Cpu} label="Processor" hint="How hard it is thinking. Short peaks are normal." percent={live.cpuPercent} detail={live.cpus ? `${live.cpus} processors` : "Looking…"} />
      <Meter icon={MemoryStick} label="Memory" hint="Room for programs that are running. When it is full, they can stop." percent={part(live.memory)} detail={detail(live.memory)} />
      <Meter icon={HardDrive} label="Disk" hint="Room for files, pictures and databases." percent={part(live.disk)} detail={detail(live.disk)} />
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
  if (!live.docker && server.own) return <section className="flex flex-col items-center gap-3 py-10 text-center"><p className="text-sm text-muted-foreground">This shows programs that run in Docker, which is not on this server. Tara can work there without it.</p><Button size="sm" variant="secondary" onClick={() => onText(`What runs on my server "${server.name}"? If Docker would help, install it.`)}><MessageSquare aria-hidden="true" />Ask Tara what runs on it</Button></section>;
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
