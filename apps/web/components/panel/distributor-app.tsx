"use client";

import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Boxes, Clock, Gift, Percent, Ticket } from "lucide-react";

import { SignedIn } from "@/components/account/signed-in";
import { AppBar } from "@/components/panel/app-bar";
import { Button } from "@tara/ui/ui/button";
import { Input } from "@tara/ui/ui/input";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { Textarea } from "@tara/ui/ui/textarea";
import { errorText } from "@/lib/api";
import { appsClient } from "@/lib/orbit/apps-client";

type Status = {
  distributor: { name: string; discountBps: number; active: boolean; stock: number; pendingPurchases: number; inActiveVouchers: number } | null;
  application: { id: string; status: string; note: string; created: string } | null;
  maxDiscountBps: number;
};
type Purchase = { id: string; amount: number; price: number; discountBps: number; method: string; reference: string; status: string; note: string; created: string };
type VoucherRow = { id: string; prefix: string; amount: number; status: string; note: string; redeemedBy: string | null; created: string };
type Send = { id: string; amount: number; note: string; to: string; created: string };
type Customer = { who: string; times: number; total: number };
type History = { purchases: Purchase[]; vouchers: VoucherRow[]; sends: Send[]; customers: Customer[] };

const VIEWS = [["overview", "Overview"], ["stock", "Stock"], ["vouchers", "Vouchers"], ["customers", "Customers"]] as const;
type View = (typeof VIEWS)[number][0];

/** Units are 1,000 to the dollar. */
const money = (units: number) => `$${(units / 1000).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const toUnits = (dollars: string) => Math.round(Number(dollars) * 1000);
const percent = (bps: number) => `${(bps / 100).toFixed(bps % 100 ? 1 : 0)}%`;
const when = (text: string) => { const date = new Date(text.replace(" ", "T") + (/Z|[+-]\d\d:?\d\d$/.test(text) ? "" : "Z")); return Number.isNaN(date.getTime()) ? text : date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }); };

const TONE: Record<string, string> = {
  pending: "bg-amber-500/15 text-amber-600 dark:text-amber-400",
  approved: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
  active: "bg-sky-500/15 text-sky-600 dark:text-sky-400",
  redeemed: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
};
const LABEL: Record<string, string> = { pending: "Waiting for Tara's team", approved: "Added", active: "Not used yet", redeemed: "Used", rejected: "Declined", cancelled: "Cancelled", withdrawn: "Withdrawn" };
function Pill({ status }: { status: string }) {
  return <span className={`shrink-0 rounded-pill px-2 py-0.5 text-xs font-medium ${TONE[status] ?? "bg-muted text-muted-foreground"}`}>{LABEL[status] ?? status}</span>;
}

function Card({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return <section className="space-y-3 rounded-2xl border border-border bg-card p-4">
    <div>
      <h3 className="text-sm font-semibold">{title}</h3>
      {hint ? <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p> : null}
    </div>
    {children}
  </section>;
}

function Stat({ icon: Icon, label, value, note }: { icon: typeof Boxes; label: string; value: string; note?: string }) {
  return <div className="rounded-2xl border border-border bg-card p-3.5">
    <div className="flex items-center gap-2 text-xs text-muted-foreground"><Icon className="size-3.5" aria-hidden="true" />{label}</div>
    <p className="mt-1.5 text-xl font-semibold tracking-tight">{value}</p>
    {note ? <p className="mt-0.5 text-xs text-muted-foreground">{note}</p> : null}
  </div>;
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return <label className="block space-y-1"><span className="text-sm font-medium">{label}</span>{children}{hint ? <span className="block text-xs text-muted-foreground">{hint}</span> : null}</label>;
}

export function DistributorApp({ bar }: { bar: HTMLElement | null }) {
  return <SignedIn>{() => <Inside bar={bar} />}</SignedIn>;
}

function Inside({ bar }: { bar: HTMLElement | null }) {
  const [status, setStatus] = useState<Status>();
  const [history, setHistory] = useState<History>();
  const [error, setError] = useState<string>();
  const [view, setView] = useState<View>("overview");
  const [notice, setNotice] = useState<string>();

  const reload = useCallback(async () => {
    try {
      const next = (await appsClient.run("distributor", "status", {})).result as Status;
      setStatus(next);
      setError(undefined);
      if (next.distributor) setHistory((await appsClient.run("distributor", "history", {})).result as History);
    } catch (problem) { setError(errorText(problem)); }
  }, []);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- loads on mount
  useEffect(() => { void reload(); }, [reload]);

  /** Runs one action. A form the person filled in and sent is their yes. */
  const act = useCallback(async (action: string, args: Record<string, unknown>, done?: string) => {
    setError(undefined);
    setNotice(undefined);
    try {
      const answer = (await appsClient.run("distributor", action, args, { yes: true, key: crypto.randomUUID() })).result;
      setNotice(done);
      await reload();
      return answer;
    } catch (problem) { setError(errorText(problem)); return undefined; }
  }, [reload]);

  const member = status && !status.distributor;
  const isDistributor = !!status?.distributor;

  return <div className="flex min-h-0 flex-1 flex-col">
    <AppBar slot={bar} crumbs={[{ label: "Distributor" }]} views={isDistributor ? { value: view, options: VIEWS, onChange: setView } : undefined} menu={[]} />
    <ScrollArea className="min-h-0 flex-1">
      <div className="@container mx-auto max-w-3xl space-y-4 p-4">
        {error ? <p role="alert" className="rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">{error}</p> : null}
        {notice ? <p role="status" className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3 text-sm">{notice}</p> : null}
        {!status && !error ? <div className="h-32 animate-pulse rounded-2xl bg-muted" aria-busy="true" aria-label="Loading" /> : null}
        {member && status.application?.status === "pending" ? <Waiting application={status.application} onWithdraw={() => act("withdraw", {}, "Application withdrawn.")} /> : null}
        {member && status.application?.status !== "pending" ? <Apply status={status} onApply={(args) => act("apply", args, "Application sent. Tara's team will read it.")} /> : null}
        {status?.distributor && !status.distributor.active ? <p className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm">Your distributor account is paused. You can look, but not move stock. Contact Tara.</p> : null}
        {status?.distributor && history ? <>
          {view === "overview" ? <Overview d={status.distributor} history={history} act={act} go={setView} /> : null}
          {view === "stock" ? <Stock d={status.distributor} history={history} act={act} /> : null}
          {view === "vouchers" ? <Vouchers history={history} act={act} /> : null}
          {view === "customers" ? <Customers history={history} /> : null}
        </> : null}
        {status ? <Redeem act={act} /> : null}
      </div>
    </ScrollArea>
  </div>;
}

function Waiting({ application, onWithdraw }: { application: NonNullable<Status["application"]>; onWithdraw: () => void }) {
  const [sure, setSure] = useState(false);
  return <section className="space-y-4 rounded-2xl border border-amber-500/40 bg-amber-500/5 p-5">
    <div className="flex items-start gap-3">
      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400"><Clock className="size-5" aria-hidden="true" /></span>
      <div>
        <h2 className="text-base font-semibold">Waiting for approval</h2>
        <p className="mt-0.5 text-sm text-muted-foreground">You applied on {when(application.created)}. Tara&apos;s team reads each application and decides. Nothing else is needed from you.</p>
      </div>
    </div>
    <ol className="space-y-2 text-sm">
      <li className="flex items-center gap-2"><span className="size-2 rounded-full bg-emerald-500" />Application sent</li>
      <li className="flex items-center gap-2"><span className="size-2 animate-pulse rounded-full bg-amber-500 motion-reduce:animate-none" />Tara&apos;s team is reviewing it</li>
      <li className="flex items-center gap-2 text-muted-foreground"><span className="size-2 rounded-full bg-muted-foreground/40" />Stock, vouchers and sending open up here</li>
    </ol>
    {sure
      ? <div className="flex flex-wrap items-center gap-2"><span className="text-sm">Take your application back?</span><Button size="sm" variant="outline" onClick={onWithdraw}>Yes, withdraw</Button><Button size="sm" variant="ghost" onClick={() => setSure(false)}>Keep it</Button></div>
      : <Button size="sm" variant="ghost" onClick={() => setSure(true)}>Withdraw application</Button>}
  </section>;
}

function Apply({ status, onApply }: { status: Status; onApply: (args: Record<string, unknown>) => Promise<unknown> }) {
  const [form, setForm] = useState({ name: "", contact: "", business: "", volume: "" });
  const set = (key: keyof typeof form) => (event: { target: { value: string } }) => setForm({ ...form, [key]: event.target.value });
  const last = status.application;
  const submit = (event: FormEvent) => { event.preventDefault(); void onApply(form); };
  return <section className="space-y-4 rounded-2xl border border-border bg-card p-5">
    <div>
      <h2 className="text-base font-semibold">Sell Tara credit</h2>
      <p className="mt-1 text-sm text-muted-foreground">Distributors buy credit at up to {percent(status.maxDiscountBps)} off and hand it to customers by handle or voucher code. Tara&apos;s team approves each application first.</p>
    </div>
    {last && last.status !== "withdrawn" ? <p className="rounded-xl bg-muted p-3 text-sm">Your last application ({when(last.created)}) was {(LABEL[last.status] ?? last.status).toLowerCase()}.{last.note ? ` Note: ${last.note}` : ""} You can apply again.</p> : null}
    <form onSubmit={submit} className="space-y-3">
      <div className="grid gap-3 @md:grid-cols-2">
        <Field label="Your or your business's name"><Input required maxLength={100} value={form.name} onChange={set("name")} /></Field>
        <Field label="How can we reach you?" hint="Phone, Telegram or similar. Only Tara's team sees it."><Input required maxLength={200} value={form.contact} onChange={set("contact")} /></Field>
      </div>
      <Field label="Who do you sell to, and how?"><Textarea required rows={3} maxLength={1000} value={form.business} onChange={set("business")} /></Field>
      <Field label="Expected sales a month (optional)"><Input maxLength={200} value={form.volume} onChange={set("volume")} /></Field>
      <Button type="submit" variant="accent">Send application</Button>
    </form>
  </section>;
}

type Act = (action: string, args: Record<string, unknown>, done?: string) => Promise<unknown>;

function Overview({ d, history, act, go }: { d: NonNullable<Status["distributor"]>; history: History; act: Act; go: (view: View) => void }) {
  const sold = history.sends.filter((s) => s.to !== "You").reduce((sum, s) => sum + s.amount, 0) + history.vouchers.filter((v) => v.status === "redeemed").reduce((sum, v) => sum + v.amount, 0);
  const recent = [
    ...history.purchases.map((p) => ({ key: p.id, when: p.created, text: `Bought ${money(p.amount)} of stock for ${money(p.price)}`, status: p.status })),
    ...history.sends.map((s) => ({ key: s.id, when: s.created, text: s.to === "You" ? `Moved ${money(s.amount)} to your balance` : `Sent ${money(s.amount)} to ${s.to}`, status: "approved" })),
  ].sort((a, b) => b.when.localeCompare(a.when)).slice(0, 6);
  const [amount, setAmount] = useState("");
  return <>
    <div className="grid grid-cols-2 gap-3 @2xl:grid-cols-4">
      <Stat icon={Boxes} label="Stock" value={money(d.stock)} note="ready to give out" />
      <Stat icon={Percent} label="Your discount" value={percent(d.discountBps)} />
      <Stat icon={Gift} label="Given to customers" value={money(sold)} note={`${history.customers.length} ${history.customers.length === 1 ? "customer" : "customers"}`} />
      <Stat icon={Ticket} label="In unused vouchers" value={money(d.inActiveVouchers)} />
    </div>
    {d.pendingPurchases > 0 ? <button type="button" onClick={() => go("stock")} className="flex w-full items-center gap-3 rounded-2xl border border-amber-500/40 bg-amber-500/5 p-3.5 text-left text-sm">
      <Clock className="size-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
      <span><strong>{d.pendingPurchases}</strong> stock {d.pendingPurchases === 1 ? "purchase is" : "purchases are"} waiting for Tara&apos;s team to see the payment.</span>
    </button> : null}
    <Card title="Move stock to your own balance" hint="Credit you want to spend yourself.">
      <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); const units = toUnits(amount); if (units >= 1) void act("use_stock", { amount: units }, `${money(units)} added to your balance.`).then(() => setAmount("")); }}>
        <Input type="number" min="0.001" step="0.01" required placeholder="Amount in $" value={amount} onChange={(event) => setAmount(event.target.value)} aria-label="Amount in dollars" />
        <Button type="submit" variant="outline" disabled={!d.active}>Move</Button>
      </form>
    </Card>
    <Card title="Recent activity">
      {recent.length === 0 ? <p className="text-sm text-muted-foreground">Nothing yet. Buy stock to begin.</p> : <ul className="divide-y divide-border">
        {recent.map((row) => <li key={row.key} className="flex items-center justify-between gap-3 py-2 text-sm"><span className="min-w-0"><span className="block truncate">{row.text}</span><span className="text-xs text-muted-foreground">{when(row.when)}</span></span>{row.status === "pending" ? <Pill status="pending" /> : null}</li>)}
      </ul>}
    </Card>
  </>;
}

function Stock({ d, history, act }: { d: NonNullable<Status["distributor"]>; history: History; act: Act }) {
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState("");
  const [reference, setReference] = useState("");
  const [handle, setHandle] = useState("");
  const [give, setGive] = useState("");
  const [note, setNote] = useState("");
  const units = toUnits(amount);
  const cost = units >= 1 ? Math.ceil((units * (10_000 - d.discountBps)) / 10_000) : 0;
  return <>
    <Card title="Buy stock" hint="Pay Tara off-site first, then tell us how. Stock is added once Tara's team sees the payment.">
      <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); void act("buy", { amount: units, method, reference }, "Purchase sent. Stock is added once Tara's team approves it.").then((done) => { if (done) { setAmount(""); setReference(""); } }); }}>
        <div className="grid gap-3 @md:grid-cols-2">
          <Field label="Stock you want ($1 to $100,000)"><Input type="number" required min="1" max="100000" step="0.01" value={amount} onChange={(event) => setAmount(event.target.value)} /></Field>
          <Field label="You pay"><p className="flex h-9 items-center text-lg font-semibold">{cost ? money(cost) : "—"}{cost ? <span className="ml-2 text-xs font-normal text-muted-foreground">after {percent(d.discountBps)} off</span> : null}</p></Field>
          <Field label="How you paid" hint="A bank or wallet name."><Input required maxLength={50} value={method} onChange={(event) => setMethod(event.target.value)} /></Field>
          <Field label="Payment reference" hint="The transaction number. One reference pays once."><Input required maxLength={200} value={reference} onChange={(event) => setReference(event.target.value)} /></Field>
        </div>
        <Button type="submit" variant="accent" disabled={!d.active}>Request stock</Button>
      </form>
    </Card>
    <Card title="Send credit to a member" hint="By their profile handle. It comes out of your stock.">
      <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); void act("send", { handle: handle.replace(/^@/, ""), amount: toUnits(give), note }, `Sent ${money(toUnits(give))} to @${handle.replace(/^@/, "")}.`).then((done) => { if (done) { setGive(""); setNote(""); } }); }}>
        <div className="grid gap-3 @md:grid-cols-2">
          <Field label="Handle"><Input required maxLength={32} placeholder="@handle" value={handle} onChange={(event) => setHandle(event.target.value)} /></Field>
          <Field label="Amount in $"><Input type="number" required min="0.001" step="0.01" value={give} onChange={(event) => setGive(event.target.value)} /></Field>
        </div>
        <Field label="Note (optional)"><Input maxLength={100} value={note} onChange={(event) => setNote(event.target.value)} /></Field>
        <Button type="submit" variant="outline" disabled={!d.active}>Send</Button>
      </form>
    </Card>
    <Card title="Your purchases">
      {history.purchases.length === 0 ? <p className="text-sm text-muted-foreground">No purchases yet.</p> : <ul className="divide-y divide-border">
        {history.purchases.map((p) => <li key={p.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
          <div className="min-w-0"><p className="font-medium">{money(p.amount)} <span className="font-normal text-muted-foreground">for {money(p.price)}</span></p><p className="truncate text-xs text-muted-foreground">{when(p.created)} · {p.method} · {p.reference}{p.note ? ` · ${p.note}` : ""}</p></div>
          <div className="flex shrink-0 items-center gap-2"><Pill status={p.status} />{p.status === "pending" ? <Button size="xs" variant="ghost" onClick={() => void act("cancel_purchase", { purchaseId: p.id }, "Purchase cancelled.")}>Cancel</Button> : null}</div>
        </li>)}
      </ul>}
    </Card>
  </>;
}

function Vouchers({ history, act }: { history: History; act: Act }) {
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [code, setCode] = useState<string>();
  return <>
    <Card title="Make a voucher" hint="Puts stock in a one-time code any member can redeem. The code is shown once, so copy it.">
      <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); void act("make_voucher", { amount: toUnits(amount), note }).then((done) => { const made = done as { code?: string } | undefined; if (made?.code) { setCode(made.code); setAmount(""); setNote(""); } }); }}>
        <div className="grid gap-3 @md:grid-cols-2">
          <Field label="Amount in $"><Input type="number" required min="0.001" step="0.01" value={amount} onChange={(event) => setAmount(event.target.value)} /></Field>
          <Field label="Note (optional)"><Input maxLength={100} value={note} onChange={(event) => setNote(event.target.value)} /></Field>
        </div>
        <Button type="submit" variant="accent">Make voucher</Button>
      </form>
      {code ? <div className="space-y-2 rounded-xl border border-accent/50 bg-accent/5 p-3">
        <p className="text-xs text-muted-foreground">Give this to your customer. It will not be shown again.</p>
        <div className="flex items-center gap-2"><code className="min-w-0 flex-1 break-all rounded-lg bg-background p-2 font-mono text-sm">{code}</code><Button size="sm" variant="outline" onClick={() => void navigator.clipboard.writeText(code)}>Copy</Button></div>
      </div> : null}
    </Card>
    <Card title="Your vouchers">
      {history.vouchers.length === 0 ? <p className="text-sm text-muted-foreground">No vouchers yet.</p> : <ul className="divide-y divide-border">
        {history.vouchers.map((v) => <li key={v.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
          <div className="min-w-0"><p className="font-medium">{money(v.amount)} <span className="font-mono text-xs font-normal text-muted-foreground">{v.prefix}…</span></p><p className="truncate text-xs text-muted-foreground">{when(v.created)}{v.redeemedBy ? ` · used by ${v.redeemedBy}` : ""}{v.note ? ` · ${v.note}` : ""}</p></div>
          <div className="flex shrink-0 items-center gap-2"><Pill status={v.status} />{v.status === "active" ? <Button size="xs" variant="ghost" onClick={() => void act("cancel_voucher", { voucherId: v.id }, "Voucher cancelled. Its amount is back in stock.")}>Cancel</Button> : null}</div>
        </li>)}
      </ul>}
    </Card>
  </>;
}

function Customers({ history }: { history: History }) {
  const top = Math.max(1, ...history.customers.map((c) => c.total));
  return <Card title="Your customers" hint="Members you gave credit to, by handle or voucher. Members without a listed profile show as Member.">
    {history.customers.length === 0 ? <p className="text-sm text-muted-foreground">No customers yet. Send credit or share a voucher.</p> : <ul className="space-y-3">
      {history.customers.map((c, at) => <li key={`${c.who}-${at}`} className="space-y-1">
        <div className="flex items-baseline justify-between gap-3 text-sm"><span className="truncate font-medium">{c.who}</span><span className="shrink-0">{money(c.total)} <span className="text-xs text-muted-foreground">· {c.times} {c.times === 1 ? "time" : "times"}</span></span></div>
        <div className="h-1.5 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-accent" style={{ width: `${Math.max(3, (c.total / top) * 100)}%` }} /></div>
      </li>)}
    </ul>}
  </Card>;
}

function Redeem({ act }: { act: Act }) {
  const [code, setCode] = useState("");
  return <Card title="Have a voucher code?" hint="Redeeming adds its credit to your balance.">
    <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); void act("redeem", { code: code.trim() }, "Voucher redeemed. The credit is on your balance.").then((done) => { if (done) setCode(""); }); }}>
      <Input required maxLength={40} placeholder="Paste the code" value={code} onChange={(event) => setCode(event.target.value)} aria-label="Voucher code" />
      <Button type="submit" variant="outline">Redeem</Button>
    </form>
  </Card>;
}
