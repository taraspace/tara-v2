"use client";

import Link from "next/link";

import { Loading } from "@/components/loading";
import { Badge, Panel, Stat, Table } from "@/components/ui";
import type { PolarBoard, PolarOrder } from "@/lib/api";
import { count, dollars, when } from "@/lib/format";
import { useLoad } from "@/lib/use-load";

const money = (cents: number, currency: string) => `${currency.toUpperCase()} ${(cents / 100).toFixed(2)}`;

function Who({ order }: { order: PolarOrder }) {
  if (order.email === undefined) return <span className="font-mono text-muted-foreground">{order.account.slice(0, 8)}</span>;
  return (
    <Link className="underline-offset-4 hover:underline" href={`/accounts/${order.account}`}>
      {order.name || order.email || order.account.slice(0, 8)}
      {order.name && order.email ? <span className="ml-2 text-muted-foreground">{order.email}</span> : null}
    </Link>
  );
}

/** Polar credit purchases: whether buying is configured, totals and every paid order. Read only. */
export function Polar() {
  const { data, error, reload } = useLoad<PolarBoard>("/polar");
  if (!data) return <Loading error={error} retry={reload} />;
  return (
    <>
      <Panel title="Setup">
        <div className="flex flex-wrap gap-2 p-4 text-xs">
          <Badge tone={data.configured.checkout ? "good" : "warn"}>Checkout {data.configured.checkout ? "on" : "off"}</Badge>
          <Badge tone={data.configured.webhook ? "good" : "warn"}>Webhook {data.configured.webhook ? "on" : "off"}</Badge>
          <Badge tone={data.configured.product_id ? "plain" : "bad"}>Product {data.configured.product_id ?? "not set"}</Badge>
        </div>
      </Panel>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Paid orders" value={count(data.totals.orders)} note={`${count(data.totals.orders_30d)} in the last 30 days`} />
        <Stat label="Credit granted" value={dollars(data.totals.tara_units)} note={`${dollars(data.totals.tara_units_30d)} in the last 30 days`} />
        <Stat label="Paid, USD" value={money(data.totals.usd_cents, "usd")} note="Recorded order totals" />
        <Stat label="Webhook" value={data.configured.webhook ? "Ready" : "Off"} note="Signed Polar deliveries" />
      </div>
      <Panel title="Polar orders">
        <Table head={["When", "Member", "Order", "Units", "Credit", "Amount", "Status"]} rows={data.orders.length} empty="No Polar orders yet.">
          {data.orders.map((order) => (
            <tr key={order.order_id}>
              <td className="whitespace-nowrap text-muted-foreground">{when(order.paid_at)}</td>
              <td>
                <Who order={order} />
              </td>
              <td className="font-mono text-[11px] text-muted-foreground">{order.order_id.slice(0, 8)}</td>
              <td className="tabular-nums">{count(order.units)}</td>
              <td className="tabular-nums">{dollars(order.tara_units)}</td>
              <td className="tabular-nums">{money(order.amount_cents, order.currency)}</td>
              <td>
                <Badge tone={order.status === "paid" ? "good" : "warn"}>{order.status}</Badge>
              </td>
            </tr>
          ))}
        </Table>
      </Panel>
    </>
  );
}
