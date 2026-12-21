"use client";

import { useEffect, useId, useState } from "react";

import { Button } from "@tara/ui/ui/button";
import { Input } from "@tara/ui/ui/input";
import { errorText } from "@/lib/api";
import { coreApi, dollars, type PolarConfig } from "@/lib/core";

/** Buy Tara credit through Polar. Hidden when Polar is not configured on the core. */
export function BuyCredit() {
  const inputId = useId();
  const [polar, setPolar] = useState<PolarConfig>();
  const [units, setUnits] = useState("10");
  const [buying, setBuying] = useState(false);
  const [problem, setProblem] = useState<string>();

  useEffect(() => {
    let stale = false;
    coreApi().polarConfig().then(
      (config) => { if (!stale) setPolar(config); },
      () => { /* Polar is optional: hide the form when the core has no config. */ },
    );
    return () => { stale = true; };
  }, []);

  if (!polar?.enabled) return null;

  return <section aria-label="Buy credit" className="space-y-2">
    <h2 className="text-sm font-medium">Buy credit</h2>
    <div className="space-y-2 rounded-xl border border-border bg-card p-3">
      <label className="block space-y-1 text-xs text-muted-foreground" htmlFor={inputId}>
        Amount in dollars (${polar.min_units} to ${polar.max_units})
        <Input
          id={inputId}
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
        setProblem(undefined);
        try {
          const checkout = await coreApi().buyCredit(amount);
          window.location.assign(checkout.url);
        } catch (failure) {
          setProblem(errorText(failure));
          setBuying(false);
        }
      }}>{buying ? "Opening checkout…" : `Buy ${dollars((Number.isInteger(Number(units)) ? Number(units) : 0) * polar.tara_units_per_unit)} credit`}</Button>
      {problem ? <p role="alert" className="text-xs text-destructive">{problem}</p> : null}
    </div>
  </section>;
}
