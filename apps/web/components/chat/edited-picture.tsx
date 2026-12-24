"use client";

import { useEffect, useState } from "react";
import { Download, ImageIcon } from "lucide-react";
import type { ChatPicture } from "@tara/sdk";
import { Button } from "@tara/ui/ui/button";

import { errorText } from "@/lib/api";
import { downloadBlob } from "@/lib/images/editor";
import { sniff, spacesClient } from "@/lib/spaces/client";
import type { ChatPictureSource } from "@/stores/panel-store";

/**
 * A picture Tara finished, in the reply that made it, like an artifact's card: tap to open it in Images, or download it.
 * It is already in the person's Spaces, so nothing has to be saved.
 */
export function EditedPicture({ picture, onOpen }: { picture: ChatPicture; onOpen: (picture: ChatPictureSource) => void }) {
  const [shown, setShown] = useState<{ blob: Blob; url: string } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  const { space, id, name } = picture;
  useEffect(() => {
    let stale = false;
    let url = "";
    spacesClient.read(space, id).then(
      (body) => {
        if (stale) return;
        const blob = new Blob([body], { type: sniff(new Uint8Array(body)) });
        url = URL.createObjectURL(blob);
        setProblem(null);
        setShown({ blob, url });
      },
      (failure) => { if (!stale) setProblem(errorText(failure)); },
    );
    return () => { stale = true; if (url) URL.revokeObjectURL(url); };
  }, [space, id, tries]);

  return <div className="w-full max-w-sm overflow-hidden rounded-xl border border-border bg-card transition-colors hover:border-accent/60">
    <button type="button" onClick={() => onOpen(shown ? { blob: shown.blob } : { space, id })} className="block w-full text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
      {shown
        // Bytes already in the page, which `next/image` cannot load.
        // eslint-disable-next-line @next/next/no-img-element
        ? <img src={shown.url} alt={name} className="max-h-96 w-full bg-muted object-contain" />
        : problem ? null : <span className="block h-48 w-full animate-pulse bg-muted" aria-hidden="true" />}
      <span className="flex items-center gap-3 px-4 pt-3">
        <ImageIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{name}</span>
          <span className="block text-xs text-muted-foreground">Saved in Spaces · Tap to open</span>
        </span>
      </span>
    </button>
    <div className="flex flex-wrap items-center gap-2 px-4 pt-2 pb-3">
      {problem
        ? <><p role="alert" className="min-w-0 flex-1 text-sm text-destructive">{problem}</p><Button type="button" variant="outline" className="h-11" onClick={() => { setProblem(null); setTries((n) => n + 1); }}>Try again</Button></>
        : <Button type="button" variant="outline" className="h-11 w-full" disabled={!shown} onClick={() => { if (shown) downloadBlob(shown.blob, name); }}><Download aria-hidden="true" />Download</Button>}
    </div>
  </div>;
}
