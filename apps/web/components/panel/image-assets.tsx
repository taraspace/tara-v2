"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Check, ImagePlus, LoaderCircle, Plus, Trash2 } from "lucide-react";

import { confirmAction } from "@/components/confirm-host";
import { Swatch } from "@/components/panel/image-look";
import { Button } from "@tara/ui/ui/button";
import { Input } from "@tara/ui/ui/input";
import { Textarea } from "@tara/ui/ui/textarea";
import { errorText } from "@/lib/api";
import { assetsClient, fontList, KINDS, type Asset, type AssetKind, type Kit } from "@/lib/images/assets";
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
 * The person's own brand: logos and pictures in kits (their company, a client, themselves), with colours, fonts and rules. Tara
 * uses the kit marked "every time" in whatever she makes, and the others when asked. With `onUse` a tap puts one on the
 * picture being edited; with `onTake` that picture itself can be kept here. `asked` goes up to open the adding form.
 */
export function AssetsPanel({ onUse, onTake, onKits, asked = 0 }: {
  onUse?: (canvas: HTMLCanvasElement, name: string) => void;
  onTake?: () => Promise<Blob>;
  onKits?: (kits: Kit[]) => void;
  asked?: number;
}) {
  const [kits, setKits] = useState<Kit[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [kit, setKit] = useState("");
  const [kind, setKind] = useState<AssetKind>("logo");
  const [adding, setAdding] = useState(asked > 0);
  const [seen, setSeen] = useState(asked);
  if (asked !== seen) { setSeen(asked); setAdding(true); }
  const [name, setName] = useState("");
  const [fonts, setFonts] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [notes, setNotes] = useState("");
  const chooser = useRef<HTMLInputElement>(null);

  const load = useCallback(() => assetsClient.list().then(({ kits: found }) => { setKits(found); onKits?.(found); }, (failure) => setProblem(errorText(failure))), [onKits]);
  useEffect(() => { void load(); }, [load]);

  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setProblem(null);
    try { await work(); await load(); } catch (failure) { setProblem(errorText(failure)); } finally { setBusy(false); }
  };
  const whose = kit.trim() || kits?.find((item) => item.everyTime)?.kit || kits?.[0]?.kit || "My brand";
  const keep = async (picture: Blob, called: string) => {
    const kept = await imagesClient.keep(picture, called, crypto.randomUUID());
    await assetsClient.add({ picture: `${kept.spaceSlug}/${kept.saved}`, kit: whose, name: called, kind });
  };
  const add = (files: File[]) => run(async () => {
    for (const file of files.slice(0, 10)) await keep(await pngBlob(await canvasFromFile(file)), (files.length === 1 && name.trim()) || file.name.replace(/\.[^.]+$/, "").slice(0, 60) || "Picture");
    setAdding(false);
    setName("");
  });
  const take = () => run(async () => {
    await keep(await onTake!(), name.trim() || KINDS.find(([value]) => value === kind)![1]);
    setAdding(false);
    setName("");
  });
  const use = (asset: Asset) => run(async () => { onUse?.(await canvasFromFile(await imagesClient.file(asset.picture)), asset.name); });
  const drop = async (asset: Asset) => {
    if (await confirmAction({ title: `Delete ${asset.name}?`, description: "Tara no longer finds it. Designs that show it keep it.", confirm: "Delete", destructive: true })) await run(() => assetsClient.drop(asset.id));
  };

  return <div className="flex flex-col gap-3">
    <div className="flex items-center justify-between gap-2">
      <h2 className="text-sm font-medium">Your brand</h2>
      <Button type="button" size="sm" variant="ghost" className="h-10" aria-expanded={adding} onClick={() => setAdding(!adding)}><Plus aria-hidden="true" />Add</Button>
    </div>
    {adding ? <div className="flex flex-col gap-2 rounded-md border p-2">
      <Input value={kit} maxLength={60} list="asset-kits" onChange={(event) => setKit(event.target.value)} placeholder={`Whose brand: ${whose}`} aria-label="Whose brand" className="h-10" />
      <datalist id="asset-kits">{kits?.map((item) => <option key={item.kit} value={item.kit} />)}</datalist>
      <div className="flex flex-wrap gap-1" role="group" aria-label="What it is">
        {KINDS.map(([value, label]) => <Button key={value} type="button" size="sm" variant={kind === value ? "accent" : "outline"} aria-pressed={kind === value} className="h-10" onClick={() => setKind(value)}>{label}</Button>)}
      </div>
      <input ref={chooser} type="file" accept={FILES} multiple hidden onChange={(event) => { const files = [...event.target.files ?? []]; event.target.value = ""; if (files.length) void add(files); }} />
      <Input value={name} maxLength={60} onChange={(event) => setName(event.target.value)} placeholder="Name (optional)" aria-label="Name" className="h-10" />
      <div className="flex flex-wrap gap-1">
        {onTake ? <Button type="button" variant="accent" className="h-10" disabled={busy} onClick={() => void take()}><Check aria-hidden="true" />{busy ? "Adding…" : "Add this picture"}</Button> : null}
        <Button type="button" variant={onTake ? "outline" : "accent"} className="h-10" disabled={busy} onClick={() => chooser.current?.click()}><ImagePlus aria-hidden="true" />{busy && !onTake ? "Adding…" : "Choose files"}</Button>
      </div>
    </div> : null}
    {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
    {kits === null && !problem ? <p role="status" className="text-xs text-muted-foreground">Loading…</p> : null}
    {kits?.length === 0 && !adding ? <p className="text-xs text-muted-foreground">Add your logo, products and colours once. Tara uses them every time she makes a picture, a design or a video for you.</p> : null}
    {kits?.map((item) => <section key={item.kit} aria-label={item.kit} className="flex flex-col gap-2">
      <div className="flex items-center gap-1">
        <h3 className="min-w-0 flex-1 truncate text-sm">{item.kit}</h3>
        {open !== item.kit ? item.colors.slice(0, 5).map((colour) => <span key={colour} aria-hidden="true" className="size-4 shrink-0 rounded-full border" style={{ backgroundColor: colour }} />) : null}
        <Button type="button" size="sm" variant="ghost" className="h-10" aria-expanded={open === item.kit} onClick={() => { setOpen(open === item.kit ? null : item.kit); setNotes(item.notes); setFonts(item.fonts.join(", ")); }}>Colours and rules</Button>
      </div>
      <Button type="button" size="sm" variant={item.everyTime ? "secondary" : "outline"} aria-pressed={Boolean(item.everyTime)} disabled={busy} className="h-10 w-fit" onClick={() => void run(() => assetsClient.setKit({ kit: item.kit, everyTime: !item.everyTime }))}>{item.everyTime ? <Check aria-hidden="true" /> : null}{item.everyTime ? "Tara uses this every time" : "Use this every time"}</Button>
      {open === item.kit ? <div className="flex flex-col gap-2 rounded-md border p-2">
        <div className="flex flex-wrap items-center gap-1">
          {item.colors.map((colour, at) => <span key={`${colour}-${at}`} className="flex items-center">
            <Swatch label={`Colour ${at + 1}`} value={colour} onChange={(value) => setKits((list) => list?.map((one) => (one.kit === item.kit ? { ...one, colors: one.colors.map((old, i) => (i === at ? value : old)) } : one)) ?? null)} />
            <Button type="button" size="icon" variant="ghost" className="size-10" aria-label={`Remove colour ${colour}`} onClick={() => setKits((list) => list?.map((one) => (one.kit === item.kit ? { ...one, colors: one.colors.filter((_, i) => i !== at) } : one)) ?? null)}><Trash2 aria-hidden="true" /></Button>
          </span>)}
          {item.colors.length < 12 ? <Button type="button" size="sm" variant="outline" className="h-10" onClick={() => setKits((list) => list?.map((one) => (one.kit === item.kit ? { ...one, colors: [...one.colors, one.assets.flatMap((asset) => asset.colors).find((colour) => !one.colors.includes(colour)) ?? "#111111"] } : one)) ?? null)}><Plus aria-hidden="true" />Colour</Button> : null}
        </div>
        <Input value={fonts} maxLength={400} onChange={(event) => setFonts(event.target.value)} placeholder="Fonts, such as Inter, Noto Sans" aria-label="Fonts" className="h-10" />
        <Textarea rows={3} maxLength={2000} value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="Rules for Tara: logo top left, never on red, our tone is calm" aria-label="Rules" />
        <Button type="button" variant="accent" className="h-10 w-fit" disabled={busy} onClick={() => void run(async () => { await assetsClient.setKit({ kit: item.kit, colors: item.colors, fonts: fontList(fonts), notes }); setOpen(null); })}>Save</Button>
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
