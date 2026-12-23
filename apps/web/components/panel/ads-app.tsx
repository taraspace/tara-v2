"use client";

import { confirmAction } from "@/components/confirm-host";
import { useCallback, useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";

import { AppBar } from "@/components/panel/app-bar";
import { useAct } from "@/components/panel/use-act";
import { Button } from "@tara/ui/ui/button";
import { Input } from "@tara/ui/ui/input";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { errorText } from "@/lib/api";
import { adsClient, type AdModel, type Campaign, type Creator, type ShownAd } from "@/lib/ads/client";

type Bar = { bar: HTMLElement | null };
type View = "advertise" | "earn";
const VIEWS = [["advertise", "Advertise"], ["earn", "Earn"]] as const;

const dollars = (units: number) => `$${(units / 1000).toFixed(units % 10 ? 3 : 2)}`;
const MODELS: Record<AdModel, { label: string; bid: string; help: string }> = {
  cpc: { label: "Per click (CPC)", bid: "Most you pay for one click", help: "You pay only when someone clicks. The usual choice for sending people to a page." },
  cpm: { label: "Per 1,000 views (CPM)", bid: "Price of 1,000 views", help: "You pay for being seen, whether or not anyone clicks. Good for being known." },
  cpa: { label: "Per action (CPA)", bid: "Pay for one action", help: "You pay only when you report an action (a sign-up, a sale) on someone who clicked. You report it here or through Tara." },
};

/**
 * Tara Ads: businesses run campaigns from their credit; creators earn a share when ads are shown or clicked on
 * their placement and ask for payouts that staff pay by hand. The screen only shows what the core sends.
 */
export function AdsApp({ bar }: Bar) {
  const [view, setView] = useState<View>("advertise");
  return <section aria-label="Tara Ads" className="flex min-h-0 flex-1 flex-col">
    <AppBar slot={bar} crumbs={[{ label: "Tara Ads" }]} views={{ value: view, options: VIEWS, onChange: setView }} menu={[]} />
    {view === "advertise" ? <Advertise /> : <Earn />}
  </section>;
}

function Advertise() {
  const [list, setList] = useState<Campaign[]>();
  const [problem, setProblem] = useState<string | null>(null);
  const [again, setAgain] = useState(0);
  const [making, setMaking] = useState(false);
  useEffect(() => {
    let live = true;
    adsClient.campaigns().then((next) => { if (live) { setList(next); setProblem(null); } }, (failure) => { if (live) setProblem(errorText(failure)); });
    return () => { live = false; };
  }, [again]);
  const reload = () => setAgain((count) => count + 1);

  if (making) return <NewCampaignForm onDone={() => { setMaking(false); reload(); }} onCancel={() => setMaking(false)} />;
  return <ScrollArea className="min-h-0 flex-1"><div className="flex flex-col gap-3 p-4">
    <div className="flex items-center gap-2">
      <Button size="sm" onClick={() => setMaking(true)}>New campaign</Button>
      <Button size="sm" variant="ghost" aria-label="Reload" onClick={reload}><RefreshCw className="size-4" /></Button>
    </div>
    <p className="text-xs text-muted-foreground">The budget is taken from your added credit when you start, and what is not spent comes back when you end it. Ads are shown to other members only, and always marked Ad.</p>
    {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p>
      : !list ? <p className="text-sm text-muted-foreground">Loading…</p>
      : list.length === 0 ? <p className="text-sm text-muted-foreground">No campaigns yet.</p>
      : list.map((campaign) => <CampaignCard key={campaign.id} campaign={campaign} onChange={reload} />)}
  </div></ScrollArea>;
}

function CampaignCard({ campaign, onChange }: { campaign: Campaign; onChange: () => void }) {
  const { busy, problem, act } = useAct(onChange);
  const open = campaign.status === "active" || campaign.status === "paused";
  return <article className="rounded-lg border p-3 text-sm">
    <div className="flex items-start justify-between gap-2">
      <div className="min-w-0">
        <div className="truncate font-medium">{campaign.name}</div>
        <div className="truncate text-xs text-muted-foreground">{MODELS[campaign.model].label} · bid {dollars(campaign.bid)} · {campaign.status}</div>
      </div>
      {open && <div className="flex shrink-0 gap-1">
        {campaign.status === "active"
          ? <Button size="sm" variant="outline" disabled={busy} onClick={() => act(() => adsClient.pause(campaign.id))}>Pause</Button>
          : <Button size="sm" variant="outline" disabled={busy} onClick={() => act(() => adsClient.resume(campaign.id))}>Resume</Button>}
        <Button size="sm" variant="outline" disabled={busy} onClick={async () => { if (await confirmAction({ title: "End this campaign?", description: `The unspent ${dollars(campaign.remaining)} is given back to you.`, confirm: "End campaign", destructive: true })) void act(() => adsClient.end(campaign.id)); }}>End</Button>
      </div>}
    </div>
    <div className="mt-2 text-xs">{campaign.title} — {campaign.body}</div>
    <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-xs sm:grid-cols-4">
      <div><dt className="text-muted-foreground">Spent</dt><dd>{dollars(campaign.spent)} of {dollars(campaign.budget)}</dd></div>
      <div><dt className="text-muted-foreground">Views</dt><dd>{campaign.impressions}</dd></div>
      <div><dt className="text-muted-foreground">Clicks</dt><dd>{campaign.clicks} ({(campaign.ctrBps / 100).toFixed(2)}%)</dd></div>
      <div><dt className="text-muted-foreground">Actions</dt><dd>{campaign.actions}</dd></div>
    </dl>
    {campaign.refunded > 0 && <p className="mt-1 text-xs text-muted-foreground">Given back: {dollars(campaign.refunded)}</p>}
    {problem && <p role="alert" className="mt-2 text-xs text-destructive">{problem}</p>}
  </article>;
}

function NewCampaignForm({ onDone, onCancel }: { onDone: () => void; onCancel: () => void }) {
  const [form, setForm] = useState({ name: "", title: "", body: "", url: "https://", model: "cpc" as AdModel, bid: "20", budget: "10000" });
  const [key] = useState(() => crypto.randomUUID());
  const { busy, problem, act } = useAct(onDone);
  const set = (field: keyof typeof form) => (value: string) => setForm((current) => ({ ...current, [field]: value }));
  const bid = Number(form.bid), budget = Number(form.budget);
  const ready = form.name.trim() && form.title.trim() && form.body.trim() && /^https:\/\/.+/.test(form.url) && bid > 0 && budget > 0;
  return <ScrollArea className="min-h-0 flex-1"><form className="flex flex-col gap-3 p-4 text-sm" onSubmit={(event) => {
    event.preventDefault();
    void act(() => adsClient.create({ name: form.name.trim(), title: form.title.trim(), body: form.body.trim(), url: form.url.trim(), model: form.model, bid, budget }, key));
  }}>
    <label className="flex flex-col gap-1">Campaign name (only you see it)<Input value={form.name} maxLength={80} onChange={(event) => set("name")(event.target.value)} /></label>
    <label className="flex flex-col gap-1">Headline<Input value={form.title} maxLength={60} onChange={(event) => set("title")(event.target.value)} /></label>
    <label className="flex flex-col gap-1">Text<Input value={form.body} maxLength={140} onChange={(event) => set("body")(event.target.value)} /></label>
    <label className="flex flex-col gap-1">Where a click goes (https)<Input value={form.url} inputMode="url" onChange={(event) => set("url")(event.target.value)} /></label>
    <fieldset className="flex flex-col gap-1">
      <legend className="mb-1">How you pay</legend>
      {(Object.keys(MODELS) as AdModel[]).map((model) => <label key={model} className="flex items-start gap-2">
        <input type="radio" name="model" checked={form.model === model} onChange={() => set("model")(model)} className="mt-1" />
        <span>{MODELS[model].label}<span className="block text-xs text-muted-foreground">{MODELS[model].help}</span></span>
      </label>)}
    </fieldset>
    <label className="flex flex-col gap-1">{MODELS[form.model].bid} (units; 1,000 = $1)<Input inputMode="numeric" value={form.bid} onChange={(event) => set("bid")(event.target.value)} /></label>
    <label className="flex flex-col gap-1">Budget to spend (units; 1,000 = $1)<Input inputMode="numeric" value={form.budget} onChange={(event) => set("budget")(event.target.value)} /></label>
    <p className="text-xs text-muted-foreground">Pressing Start takes {Number.isFinite(budget) ? dollars(budget) : "the budget"} from your added credit now (free credit cannot be used). Ads from outside Tara, adult, gambling, or misleading ones are not allowed.</p>
    {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}
    <div className="flex gap-2">
      <Button type="submit" disabled={busy || !ready}>Start</Button>
      <Button type="button" variant="ghost" onClick={onCancel}>Cancel</Button>
    </div>
  </form></ScrollArea>;
}

function Earn() {
  const [creator, setCreator] = useState<Creator>();
  const [problem, setProblem] = useState<string | null>(null);
  const [again, setAgain] = useState(0);
  useEffect(() => {
    let live = true;
    adsClient.creator().then((next) => { if (live) { setCreator(next); setProblem(null); } }, (failure) => { if (live) setProblem(errorText(failure)); });
    return () => { live = false; };
  }, [again]);
  const reload = useCallback(() => setAgain((count) => count + 1), []);
  if (problem) return <p role="alert" className="p-4 text-sm text-destructive">{problem}</p>;
  if (!creator) return <p className="p-4 text-sm text-muted-foreground">Loading…</p>;
  return <ScrollArea className="min-h-0 flex-1"><div className="flex flex-col gap-4 p-4 text-sm">
    <p className="text-xs text-muted-foreground">You earn {creator.creatorBps / 100}% of what an advertiser pays when an ad is shown or clicked on your placement. Payouts are paid by hand by Tara staff after they check your payment details.</p>
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      <div><dt className="text-xs text-muted-foreground">Earned</dt><dd className="text-base font-medium">{dollars(creator.earned)}</dd></div>
      <div><dt className="text-xs text-muted-foreground">Ready to pay out</dt><dd className="text-base font-medium">{dollars(creator.available)}</dd></div>
      <div><dt className="text-xs text-muted-foreground">Waiting</dt><dd className="text-base font-medium">{dollars(creator.held)}</dd></div>
      <div><dt className="text-xs text-muted-foreground">Paid</dt><dd className="text-base font-medium">{dollars(creator.paid)}</dd></div>
    </dl>
    <Profile creator={creator} onChange={reload} />
    <Payouts creator={creator} onChange={reload} />
    <Placement creator={creator} />
  </div></ScrollArea>;
}

const STATE: Record<Creator["profile"], string> = {
  none: "Not added yet", pending: "Waiting for staff to check it", approved: "Approved", rejected: "Not approved",
};

function Profile({ creator, onChange }: { creator: Creator; onChange: () => void }) {
  const [editing, setEditing] = useState(creator.profile === "none");
  const [method, setMethod] = useState(creator.method ?? "");
  const [holder, setHolder] = useState(creator.holder ?? "");
  const [details, setDetails] = useState("");
  const { busy, problem, act } = useAct(() => { setEditing(false); setDetails(""); onChange(); });
  return <section className="rounded-lg border p-3">
    <h3 className="font-medium">Payment profile</h3>
    <p className="text-xs text-muted-foreground">{STATE[creator.profile]}{creator.note ? ` — ${creator.note}` : ""}</p>
    {!editing && creator.profile !== "none" && <p className="mt-1 text-xs">{creator.method} · {creator.holder} · ends {creator.detailsEnd}</p>}
    {!editing ? <Button size="sm" variant="outline" className="mt-2" onClick={() => setEditing(true)}>{creator.profile === "none" ? "Add" : "Change"}</Button>
      : <form className="mt-2 flex flex-col gap-2" onSubmit={(event) => { event.preventDefault(); void act(() => adsClient.saveProfile(method, holder, details)); }}>
        <label className="flex flex-col gap-1">How to pay you (bank, PromptPay, Wise…)<Input value={method} maxLength={50} onChange={(event) => setMethod(event.target.value)} /></label>
        <label className="flex flex-col gap-1">Account holder name<Input value={holder} maxLength={100} onChange={(event) => setHolder(event.target.value)} /></label>
        <label className="flex flex-col gap-1">Account number or address<Input value={details} maxLength={300} autoComplete="off" onChange={(event) => setDetails(event.target.value)} /></label>
        <p className="text-xs text-muted-foreground">Only Tara staff who pay you can read this. Tara the assistant never sees it. Changing it sends it back for checking.</p>
        {problem && <p role="alert" className="text-xs text-destructive">{problem}</p>}
        <div className="flex gap-2">
          <Button type="submit" size="sm" disabled={busy || !method.trim() || !holder.trim() || details.trim().length < 4}>Save</Button>
          {creator.profile !== "none" && <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(false)}>Cancel</Button>}
        </div>
      </form>}
  </section>;
}

function Payouts({ creator, onChange }: { creator: Creator; onChange: () => void }) {
  const [amount, setAmount] = useState(String(creator.available));
  const [key, setKey] = useState(() => crypto.randomUUID());
  const { busy, problem, act } = useAct(() => { setKey(crypto.randomUUID()); onChange(); });
  const value = Number(amount);
  const can = creator.profile === "approved" && value >= creator.minPayout && value <= creator.available;
  return <section className="rounded-lg border p-3">
    <h3 className="font-medium">Payouts</h3>
    <p className="text-xs text-muted-foreground">At least {dollars(creator.minPayout)}. Needs an approved payment profile.</p>
    <div className="mt-2 flex items-center gap-2">
      <Input className="w-32" inputMode="numeric" aria-label="Amount in units" value={amount} onChange={(event) => setAmount(event.target.value)} />
      <Button size="sm" disabled={busy || !can} onClick={async () => { if (await confirmAction({ title: "Ask for a payout?", description: `${dollars(value)} will be requested and held until staff decide.`, confirm: "Ask for payout" })) void act(() => adsClient.payout(value, key)); }}>Ask for payout</Button>
    </div>
    {problem && <p role="alert" className="mt-2 text-xs text-destructive">{problem}</p>}
    <ul className="mt-2 flex flex-col gap-1 text-xs">
      {creator.payouts.length === 0 && <li className="text-muted-foreground">None yet.</li>}
      {creator.payouts.map((payout) => <li key={payout.id}>{dollars(payout.amount)} · {payout.status}{payout.reference ? ` · ${payout.reference}` : ""}{payout.note ? ` — ${payout.note}` : ""}</li>)}
    </ul>
  </section>;
}

function Placement({ creator }: { creator: Creator }) {
  const [ad, setAd] = useState<ShownAd | null | undefined>();
  const [problem, setProblem] = useState<string | null>(null);
  return <section className="rounded-lg border p-3">
    <h3 className="font-medium">Your placement</h3>
    <p className="text-xs text-muted-foreground">Ads served with this id earn for you: <code className="break-all">{creator.placement}</code>. Your own views never earn.</p>
    <Button size="sm" variant="outline" className="mt-2" onClick={() => { setProblem(null); adsClient.serve(creator.placement).then((result) => setAd(result.ad), (failure) => setProblem(errorText(failure))); }}>Preview an ad</Button>
    {problem && <p role="alert" className="mt-2 text-xs text-destructive">{problem}</p>}
    {ad === null && <p className="mt-2 text-xs text-muted-foreground">No ad to show right now.</p>}
    {ad && <a className="mt-2 block rounded border p-2 text-xs" href={ad.click} target="_blank" rel="noopener noreferrer">
      <span className="rounded bg-muted px-1">{ad.label}</span> <strong>{ad.title}</strong>
      <span className="block">{ad.body}</span><span className="text-muted-foreground">{ad.host}</span>
    </a>}
  </section>;
}
