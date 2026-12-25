"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ImagePlus, LoaderCircle, Plus, Trash2 } from "lucide-react";

import { confirmAction } from "@/components/confirm-host";
import { Swatch } from "@/components/panel/image-look";
import { Button } from "@tara/ui/ui/button";
import { Input } from "@tara/ui/ui/input";
import { Textarea } from "@tara/ui/ui/textarea";
import { errorText } from "@/lib/api";
import { assetsClient, KINDS, type Asset, type AssetKind, type Kit } from "@/lib/images/assets";
import { canvasFromFile, pngBlob } from "@/lib/images/editor";
import { imagesClient } from "@/lib/images/client";

const FILES = "image/png,image/jpeg,image/webp,image/svg+xml";

/** A small picture of an asset, read with the person's sign-in. */
function Thumb({ asset }: { asset: Asset }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let made: string | null = null, gone = false;
    imagesClient.file(asset.picture).then((blob) => { if (!gone) { made = URL.createObjectURL(blob); setUrl(made); } }, () => undefined);
    return () => { gone = true; if (made) URL.revokeObjectURL(made); };
  }, [asset.picture]);
  return <span className="grid aspect-square w-full place-items-center overflow-hidden rounded-md border bg-muted/60 p-1">
    {/* eslint-disable-next-line @next/next/no-img-element */}
    {url ? <img src={url} alt="" className="max-h-full max-w-full object-contain" /> : <LoaderCircle aria-hidden="true" className="size-4 animate-spin text-muted-foreground motion-reduce:animate-none" />}
  </span>;
}

/**
 * The person's own logos and pictures, in kits (their company, a client, themselves), with brand colours and rules. Tara reads
 * the same kits before she designs (`list_assets`). With `onUse` a tap puts one on the picture being edited.
 */
export function AssetsPanel({ onUse }: { onUse?: (canvas: HTMLCanvasElement, name: string) => void }) {
  const [kits, setKits] = useState<Kit[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [kit, setKit] = useState("");
  const [kind, setKind] = useState<AssetKind>("logo");
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [notes, setNotes] = useState("");
  const chooser = useRef<HTMLInputElement>(null);

  const load = useCallback(() => assetsClient.list().then(({ kits: found }) => setKits(found), (failure) => setProblem(errorText(failure))), []);
  useEffect(() => { void load(); }, [load]);

  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setProblem(null);
    try { await work(); await load(); } catch (failure) { setProblem(errorText(failure)); } finally { setBusy(false); }
  };
  const add = (files: File[]) => run(async () => {
    for (const file of files.slice(0, 10)) {
      const name = file.name.replace(/\.[^.]+$/, "").slice(0, 60) || "Picture";
      const kept = await imagesClient.keep(await pngBlob(await canvasFromFile(file)), name, crypto.randomUUID());
      await assetsClient.add({ picture: `${kept.spaceSlug}/${kept.saved}`, kit: kit.trim() || "My company", name, kind });
    }
    setAdding(false);
  });
  const use = (asset: Asset) => run(async () => { onUse?.(await canvasFromFile(await imagesClient.file(asset.picture)), asset.name); });
  const drop = async (asset: Asset) => {
    if (await confirmAction({ title: `Delete ${asset.name}?`, description: "Tara no longer finds it. Designs that show it keep it.", confirm: "Delete", destructive: true })) await run(() => assetsClient.drop(asset.id));
  };

  return <div className="flex flex-col gap-3">
    <div className="flex items-center justify-between gap-2">
      <h2 className="text-sm font-medium">Your assets</h2>
      <Button type="button" size="sm" variant="ghost" className="h-10" aria-expanded={adding} onClick={() => setAdding(!adding)}><Plus aria-hidden="true" />Add</Button>
    </div>
    {adding ? <div className="flex flex-col gap-2 rounded-md border p-2">
      <Input value={kit} maxLength={60} list="asset-kits" onChange={(event) => setKit(event.target.value)} placeholder="Whose: My company, a client, Personal" aria-label="Kit" className="h-10" />
      <datalist id="asset-kits">{kits?.map((item) => <option key={item.kit} value={item.kit} />)}</datalist>
      <div className="flex flex-wrap gap-1" role="group" aria-label="What it is">
        {KINDS.map(([value, label]) => <Button key={value} type="button" size="sm" variant={kind === value ? "accent" : "outline"} aria-pressed={kind === value} className="h-10" onClick={() => setKind(value)}>{label}</Button>)}
      </div>
      <input ref={chooser} type="file" accept={FILES} multiple hidden onChange={(event) => { const files = [...event.target.files ?? []]; event.target.value = ""; if (files.length) void add(files); }} />
      <Button type="button" variant="accent" className="h-10 w-fit" disabled={busy} onClick={() => chooser.current?.click()}><ImagePlus aria-hidden="true" />{busy ? "Adding…" : "Choose pictures"}</Button>
    </div> : null}
    {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
    {kits === null && !problem ? <p role="status" className="text-xs text-muted-foreground">Loading…</p> : null}
    {kits?.length === 0 && !adding ? <p className="text-xs text-muted-foreground">Add your logo, products or photos once. Tara uses them when she designs for you.</p> : null}
    {kits?.map((item) => <section key={item.kit} aria-label={item.kit} className="flex flex-col gap-2">
      <div className="flex items-center gap-1">
        <h3 className="min-w-0 flex-1 truncate text-sm">{item.kit}</h3>
        <Button type="button" size="sm" variant="ghost" className="h-10" aria-expanded={open === item.kit} onClick={() => { setOpen(open === item.kit ? null : item.kit); setNotes(item.notes); }}>Colours and rules</Button>
      </div>
      {open === item.kit ? <div className="flex flex-col gap-2 rounded-md border p-2">
        <div className="flex flex-wrap items-center gap-1">
          {item.colors.map((colour, at) => <span key={`${colour}-${at}`} className="flex items-center">
            <Swatch label={`Colour ${at + 1}`} value={colour} onChange={(value) => setKits((list) => list?.map((one) => (one.kit === item.kit ? { ...one, colors: one.colors.map((old, i) => (i === at ? value : old)) } : one)) ?? null)} />
            <Button type="button" size="icon" variant="ghost" className="size-10" aria-label={`Remove colour ${colour}`} onClick={() => setKits((list) => list?.map((one) => (one.kit === item.kit ? { ...one, colors: one.colors.filter((_, i) => i !== at) } : one)) ?? null)}><Trash2 aria-hidden="true" /></Button>
          </span>)}
          {item.colors.length < 12 ? <Button type="button" size="sm" variant="outline" className="h-10" onClick={() => setKits((list) => list?.map((one) => (one.kit === item.kit ? { ...one, colors: [...one.colors, one.assets.flatMap((asset) => asset.colors).find((colour) => !one.colors.includes(colour)) ?? "#111111"] } : one)) ?? null)}><Plus aria-hidden="true" />Colour</Button> : null}
        </div>
        <Textarea rows={3} maxLength={2000} value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="Rules for Tara: logo top left, never on red, our tone is calm" aria-label="Rules" />
        <Button type="button" variant="accent" className="h-10 w-fit" disabled={busy} onClick={() => void run(async () => { await assetsClient.setKit({ kit: item.kit, colors: item.colors, notes }); setOpen(null); })}>Save</Button>
      </div> : null}
      <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4 @2xl:grid-cols-2">
        {item.assets.map((asset) => <li key={asset.id} className="group/asset relative flex min-w-0 flex-col gap-1">
          {onUse ? <button type="button" disabled={busy} className="rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={`Put ${asset.name} on the picture`} onClick={() => void use(asset)}><Thumb asset={asset} /></button> : <Thumb asset={asset} />}
          <span className="flex items-center"><span className="min-w-0 flex-1 truncate text-xs">{asset.name}</span>
            <Button type="button" size="icon" variant="ghost" className="size-10" disabled={busy} aria-label={`Delete ${asset.name}`} onClick={() => void drop(asset)}><Trash2 aria-hidden="true" /></Button></span>
        </li>)}
      </ul>
    </section>)}
  </div>;
}
