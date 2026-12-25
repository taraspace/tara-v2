"use client";

import { useEffect, useRef, useState } from "react";

import { Loading } from "@/components/loading";
import { Button, Panel, Table } from "@/components/ui";
import type { PriceEntry } from "@/lib/api";
import { price, when } from "@/lib/format";
import { useLoad } from "@/lib/use-load";

const PAGE = 100;

/** Every price a model has had, or all models' when none is chosen. Remount it (by key) for another model. */
export function PriceHistory({ alias, onAll }: { alias?: string; onAll: () => void }) {
  const [before, setBefore] = useState<number>();
  const query = new URLSearchParams();
  if (alias) query.set("alias", alias);
  if (before !== undefined) query.set("before", String(before));
  const { data, error, reload } = useLoad<{ entries: PriceEntry[] }>(`/models/history?${query}`);
  const top = useRef<HTMLDivElement>(null);
  // The panel sits below a long list of prices, so choosing a model there brings it into view.
  useEffect(() => {
    if (alias) top.current?.scrollIntoView({ block: "start" });
  }, [alias]);
  const last = data?.entries.at(-1);
  return (
    <div ref={top} className="space-y-2">
      <Panel
        title={alias ? `Price history of ${alias}` : "Price history"}
        action={
          alias && (
            <Button variant="outline" size="sm" onClick={onAll}>
              All models
            </Button>
          )
        }
      >
        {data ? (
          <Table head={["When", "Model", "Before", "After", "Who", "Reason"]} rows={data.entries.length} empty="No price has been recorded.">
            {data.entries.map((entry) => (
              <tr key={entry.id} className="align-top">
                <td className="whitespace-nowrap">{when(entry.at)}</td>
                <td className="font-mono">{entry.alias}</td>
                <td>{entry.before ? price(entry.before) : "None"}</td>
                <td>{entry.after ? price(entry.after) : "Removed"}</td>
                <td>{entry.actor ?? (entry.change === "start" ? "Record began" : "Not from HQ")}</td>
                <td className="max-w-64">{entry.reason}</td>
              </tr>
            ))}
          </Table>
        ) : (
          <Loading error={error} retry={reload} />
        )}
      </Panel>
      <div className="flex gap-2">
        {before !== undefined && (
          <Button variant="outline" size="sm" onClick={() => setBefore(undefined)}>
            Newest
          </Button>
        )}
        {data?.entries.length === PAGE && last && (
          <Button variant="outline" size="sm" onClick={() => setBefore(last.id)}>
            Older
          </Button>
        )}
      </div>
    </div>
  );
}
