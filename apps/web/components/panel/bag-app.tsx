"use client";

import type { ArtifactSummary } from "@tara/sdk";
import Link from "next/link";
import { useEffect, useState } from "react";

import { SignedIn } from "@/components/account/signed-in";
import { BuyCredit } from "@/components/buy-credit";
import { Button } from "@tara/ui/ui/button";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { errorText } from "@/lib/api";
import { artifactsClient } from "@/lib/artifacts/client";
import { coreApi, dollars, type Balance, type Promotion } from "@/lib/core";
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
  const [claiming, setClaiming] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const looking = active === "bag";

  // Read again each time the Bag is looked at: chatting spends credit.
  useEffect(() => {
    if (!looking) return;
    let stale = false;
    Promise.all([coreApi().wallet(), artifactsClient.list(), coreApi().promotions().catch(() => [])]).then(
      ([wallet, list, offers]) => { if (!stale) { setBalance(wallet); setArtifacts(list); setPromotions(offers); setProblem(null); } },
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
        <Button variant="link" size="xs" className="px-0 pointer-coarse:min-h-10" nativeButton={false} render={<Link href="/settings/usage" />}>Usage in Settings</Button>
      </section>
      <BuyCredit />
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
