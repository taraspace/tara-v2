"use client";

import type { ArtifactSummary } from "@tara/sdk";
import Link from "next/link";
import { useEffect, useState } from "react";

import { SignedIn } from "@/components/account/signed-in";
import { Button } from "@tara/ui/ui/button";
import { Input } from "@tara/ui/ui/input";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { errorText } from "@/lib/api";
import { artifactsClient } from "@/lib/artifacts/client";
import { coreApi, dollars, type Balance, type PolarConfig, type Promotion } from "@/lib/core";
import { usePanelStore } from "@/stores/panel-store";

const days = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
const day = (iso: string) => days.format(new Date(iso));

/** What is yours: credit, offers to claim and saved artifacts. */
export function BagApp() {
  return <SignedIn>{() => <Contents />}</SignedIn>;
}

function Contents() {
  const changed = usePanelStore((state) => state.changed);
  const active = usePanelStore((state) => state.active);
  const showArtifact = usePanelStore((state) => state.showArtifact);
  const [balance, setBalance] = useState<Balance>();
  const [artifacts, setArtifacts] = useState<ArtifactSummary[]>();
  const [promotions, setPromotions] = useState<Promotion[]>([]);
  const [polar, setPolar] = useState<PolarConfig>();
  const [units, setUnits] = useState("10");
  const [buying, setBuying] = useState(false);
  const [claiming, setClaiming] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const looking = active === "bag";

  // Read again each time the Bag is looked at: chatting spends credit.
  useEffect(() => {
    if (!looking) return;
    let stale = false;
    Promise.all([coreApi().wallet(), artifactsClient.list(), coreApi().promotions().catch(() => []), coreApi().polarConfig().catch(() => undefined)]).then(
      ([wallet, list, offers, polarConfig]) => { if (!stale) { setBalance(wallet); setArtifacts(list); setPromotions(offers); setPolar(polarConfig); setProblem(null); } },
      (failure) => { if (!stale) setProblem(errorText(failure)); },
    );
    return () => { stale = true; };
  }, [looking, changed]);

  return <ScrollArea className="flex-1">
    <div className="space-y-5 p-4">
      {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
      <section aria-label="Credit" className="space-y-2">
        <h2 className="text-sm font-medium">Credit</h2>
        <dl className="grid gap-3">
          {([["Credit", balance?.paid]] as const).map(([name, units]) => <div key={name} className="rounded-xl border border-border bg-card p-3">
            <dt className="text-xs text-muted-foreground">{name}</dt>
            <dd className="mt-1 text-lg font-medium tabular-nums">{units === undefined ? "—" : dollars(units)}</dd>
          </div>)}
        </dl>
        <Button variant="link" size="xs" className="px-0" nativeButton={false} render={<Link href="/settings/usage" />}>Usage in Settings</Button>
      </section>
      {polar?.enabled ? <section aria-label="Buy credit" className="space-y-2">
        <h2 className="text-sm font-medium">Buy credit</h2>
        <div className="space-y-2 rounded-xl border border-border bg-card p-3">
          <label className="block space-y-1 text-xs text-muted-foreground" htmlFor="buy-credit-units">
            Amount in dollars (${polar.min_units} to ${polar.max_units})
            <Input
              id="buy-credit-units"
              type="number"
              min={polar.min_units}
              max={polar.max_units}
              step="1"
              value={units}
              onChange={(event) => setUnits(event.target.value)}
              className="mt-1"
            />
          </label>
          <p className="text-xs text-muted-foreground">$1 buys $1 of Tara credit, paid securely through Polar.</p>
          <Button variant="accent" size="sm" className="min-h-10" disabled={buying} onClick={async () => {
            const amount = Number(units);
            if (!Number.isInteger(amount) || amount < polar.min_units || amount > polar.max_units) {
              setProblem(`Choose a whole dollar amount from $${polar.min_units} to $${polar.max_units}.`);
              return;
            }
            setBuying(true);
            try {
              const checkout = await coreApi().buyCredit(amount);
              window.location.assign(checkout.url);
            } catch (failure) {
              setProblem(errorText(failure));
              setBuying(false);
            }
          }}>{buying ? "Opening checkout…" : `Buy ${dollars((Number.isInteger(Number(units)) ? Number(units) : 0) * polar.tara_units_per_unit)} credit`}</Button>
        </div>
      </section> : null}
      {promotions.length ? <section aria-label="Offers" className="space-y-2">
        <h2 className="text-sm font-medium">Offers</h2>
        <ul className="space-y-2">
          {promotions.map((offer) => <li key={offer.id} className="space-y-2 rounded-xl border border-border bg-card p-3">
            <div className="flex items-baseline justify-between gap-3">
              <p className="text-sm font-medium">{offer.name}</p>
              <p className="text-sm font-medium tabular-nums">{dollars(offer.amount)}</p>
            </div>
            {offer.message ? <p className="text-sm text-muted-foreground">{offer.message}</p> : null}
            <p className="text-xs text-muted-foreground">
              {offer.claimed_at ? "Added to your credit." : `Claim by ${day(offer.ends_at)}.`}
              {offer.credit_ends_at ? ` What is left of it ends ${day(offer.credit_ends_at)}; your own credit is never touched.` : ""}
            </p>
            {offer.claimed_at ? null : <Button variant="accent" size="sm" className="min-h-10" disabled={claiming !== null} onClick={async () => {
              setClaiming(offer.id);
              try {
                await coreApi().claim(offer.id);
                const [wallet, offers] = await Promise.all([coreApi().wallet(), coreApi().promotions()]);
                setBalance(wallet); setPromotions(offers); setProblem(null);
              } catch (failure) { setProblem(errorText(failure)); } finally { setClaiming(null); }
            }}>{claiming === offer.id ? "Adding…" : `Claim ${dollars(offer.amount)}`}</Button>}
          </li>)}
        </ul>
      </section> : null}
      <section aria-label="Saved artifacts" className="space-y-2">
        <h2 className="text-sm font-medium">Saved artifacts</h2>
        {artifacts?.length === 0 ? <p className="text-sm text-muted-foreground">Nothing saved yet.</p> : null}
        <ul className="space-y-2">
          {artifacts?.map((artifact) => <li key={artifact.id}>
            <button type="button" onClick={() => showArtifact(artifact.id)} className="w-full truncate rounded-xl border border-border bg-card p-3 text-left text-sm font-medium outline-none transition-colors hover:border-accent/60 focus-visible:ring-2 focus-visible:ring-ring">{artifact.title}</button>
          </li>)}
        </ul>
      </section>
    </div>
  </ScrollArea>;
}
