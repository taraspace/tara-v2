"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";

import { BuyCredit } from "@/components/buy-credit";
import { SectionHeading } from "@/components/settings/section-heading";
import { errorText } from "@/lib/api";
import { coreApi, dollars, type Balance } from "@/lib/core";

export function UsageSection() {
  const params = useSearchParams();
  const paid = params.get("polar") === "success";
  const [balance, setBalance] = useState<Balance>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    let cancelled = false;
    const load = () => coreApi().wallet().then(
      (next) => { if (!cancelled) { setBalance(next); setError(undefined); } },
      (problem) => { if (!cancelled) setError(errorText(problem)); },
    );
    void load();
    if (!paid) return () => { cancelled = true; };
    // Polar confirms the order by webhook, often a moment after the browser returns here.
    let tries = 0;
    const timer = window.setInterval(() => {
      tries += 1;
      void load();
      if (tries >= 10) window.clearInterval(timer);
    }, 2000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [paid]);

  const rows = [
    {
      name: "Credit",
      note: "From a distributor, voucher, payment or the Shop. Works for everything, including API keys.",
      value: balance && dollars(balance.paid),
    },
  ];

  return <section aria-label="Usage" className="space-y-5">
    <SectionHeading title="Usage" description="One credit across Tara." />
    {paid ? <p role="status" className="rounded-md border border-border bg-muted/50 px-3 py-2 text-xs text-muted-foreground">Payment received. Your credit is added as soon as Polar confirms the order.</p> : null}
    <ul className="divide-y divide-border rounded-xl border border-border">
      {rows.map((row) => <li key={row.name} className="flex items-start justify-between gap-4 p-4">
        <div><p className="text-sm font-medium">{row.name}</p><p className="mt-1 text-sm text-muted-foreground">{row.note}</p></div>
        <span className="text-sm font-medium whitespace-nowrap tabular-nums">{row.value ?? "-"}</span>
      </li>)}
    </ul>
    <BuyCredit />
    <p className="text-sm text-muted-foreground">Tara’s replies use your credit and keep running in the background, even after you leave the chat. <Link href="/usage-policy" className="underline underline-offset-2 hover:text-foreground">Usage policy</Link></p>
    {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
  </section>;
}
