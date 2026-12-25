"use client";

import { useState } from "react";

import { ChangeDialog } from "@/components/change-dialog";
import { Loading } from "@/components/loading";
import { useMe } from "@/components/me";
import { PriceHistory } from "@/components/price-history";
import { Badge, Button, Field, Input, Panel, Table } from "@/components/ui";
import { hq, type ModelRoute, type ModelSettings } from "@/lib/api";
import { price as pays } from "@/lib/format";
import { useLoad } from "@/lib/use-load";

/** Chats, embeddings and speech are priced by size; the rest per request. */
const bySize = (kind: string) => kind === "chat" || kind === "embedding" || kind === "speech";

type Priced = { alias: string; kind: string; price?: ModelSettings["prices"][number] };

function EditRoute({ route, onClose, onSaved }: { route: ModelRoute; onClose: () => void; onSaved: () => void }) {
  const [enabled, setEnabled] = useState(route.enabled);
  const [priority, setPriority] = useState(String(route.priority));
  return (
    <ChangeDialog
      title={`${route.alias} on ${route.provider}`}
      action="Save route"
      danger={!enabled}
      ready={/^\d{1,4}$/.test(priority) && Number(priority) <= 1000}
      onClose={onClose}
      save={async (reason) => {
        const { alias, provider, upstream_model } = route;
        await hq("/models/route", { alias, provider, upstream_model, enabled, priority: Number(priority), reason });
        onSaved();
      }}
    >
      <label className="flex items-center gap-2 text-xs">
        <input type="checkbox" className="size-4 accent-accent" checked={enabled} onChange={() => setEnabled(!enabled)} />
        In use
      </label>
      <Field label="Priority" hint="Lower is tried first">
        <Input inputMode="numeric" value={priority} onChange={(event) => setPriority(event.target.value)} />
      </Field>
    </ChangeDialog>
  );
}

function EditPrice({ model, onClose, onSaved }: { model: Priced; onClose: () => void; onSaved: () => void }) {
  const size = bySize(model.kind);
  const [input, setInput] = useState(model.price?.input_usd_per_million ?? "");
  const [output, setOutput] = useState(model.price?.output_usd_per_million ?? (model.kind === "chat" ? "" : "0"));
  const [units, setUnits] = useState(String(model.price?.request_units ?? ""));
  return (
    <ChangeDialog
      title={`Price of ${model.alias}`}
      action="Save price"
      ready={size ? input.trim() !== "" && output.trim() !== "" : /^\d+$/.test(units) && Number(units) > 0}
      onClose={onClose}
      save={async (reason) => {
        const price = size ? { input_usd_per_million: input.trim(), output_usd_per_million: output.trim() } : { request_units: Number(units) };
        await hq("/models/price", { alias: model.alias, ...price, reason });
        onSaved();
      }}
    >
      {size ? (
        <>
          <Field label="Input, dollars per million">
            <Input inputMode="decimal" value={input} onChange={(event) => setInput(event.target.value)} />
          </Field>
          <Field label="Output, dollars per million">
            <Input inputMode="decimal" value={output} onChange={(event) => setOutput(event.target.value)} />
          </Field>
        </>
      ) : (
        <Field label="One request, in thousandths of a dollar" hint="5 is $0.005">
          <Input inputMode="numeric" value={units} onChange={(event) => setUnits(event.target.value)} />
        </Field>
      )}
    </ChangeDialog>
  );
}

export function Models() {
  const me = useMe();
  const { data, error, reload } = useLoad<ModelSettings>("/models");
  const [route, setRoute] = useState<ModelRoute>();
  const [price, setPrice] = useState<Priced>();
  const [history, setHistory] = useState<string>();
  const [changes, setChanges] = useState(0);
  if (!data) return <Loading error={error} retry={reload} />;

  const priced: Priced[] = [...new Map(data.routes.map((item) => [item.alias, item.kind]))].map(([alias, kind]) => ({
    alias,
    kind,
    price: data.prices.find((item) => item.alias === alias),
  }));
  const saved = () => {
    setRoute(undefined);
    setPrice(undefined);
    setChanges((n) => n + 1);
    reload();
  };

  return (
    <>
      <p className="text-xs text-muted-foreground">The core takes a change up within half a minute. A provider without a key serves nothing.</p>
      <Panel title="Prices">
        <Table head={["Model", "Kind", "People pay", ""]} rows={priced.length} empty="The core has not loaded its routes yet.">
          {priced.map((model) => (
            <tr key={model.alias}>
              <td className="font-mono">{model.alias}</td>
              <td>{model.kind}</td>
              <td>{model.price ? pays(model.price) : <Badge tone="warn">Not priced, not offered</Badge>}</td>
              <td className="space-x-2 text-right whitespace-nowrap">
                {me.can("audit.money") && (
                  <Button variant="outline" size="sm" onClick={() => setHistory(model.alias)}>
                    History
                  </Button>
                )}
                {me.owner && (
                  <Button variant="outline" size="sm" onClick={() => setPrice(model)}>
                    Change
                  </Button>
                )}
              </td>
            </tr>
          ))}
        </Table>
      </Panel>
      {me.can("audit.money") && <PriceHistory key={`${history ?? ""} ${changes}`} alias={history} onAll={() => setHistory(undefined)} />}
      <Panel title="Routes">
        <Table head={["Model", "Provider", "Upstream model", "Priority", "State", ""]} rows={data.routes.length} empty="No routes yet.">
          {data.routes.map((item) => (
            <tr key={`${item.alias} ${item.provider} ${item.upstream_model}`}>
              <td className="font-mono">{item.alias}</td>
              <td>{item.provider}</td>
              <td className="font-mono">{item.upstream_model}</td>
              <td>{item.priority}</td>
              <td>{item.enabled ? <Badge tone="good">In use</Badge> : <Badge tone="bad">Off</Badge>}</td>
              <td className="text-right">
                {me.owner && (
                  <Button variant="outline" size="sm" onClick={() => setRoute(item)}>
                    Change
                  </Button>
                )}
              </td>
            </tr>
          ))}
        </Table>
      </Panel>
      {route && <EditRoute route={route} onClose={() => setRoute(undefined)} onSaved={saved} />}
      {price && <EditPrice model={price} onClose={() => setPrice(undefined)} onSaved={saved} />}
    </>
  );
}
