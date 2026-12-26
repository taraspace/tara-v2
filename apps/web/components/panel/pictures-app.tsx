"use client";

import { useState } from "react";
import { Brush, Check, ImagePlus, MessageSquarePlus, Trash2 } from "lucide-react";

import { addPictureFiles } from "@/components/panel/add-pictures";
import { UploadButton } from "@/components/panel/upload-button";
import { Button } from "@tara/ui/ui/button";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import type { Picture } from "@/lib/pictures";
import { usePanelStore } from "@/stores/panel-store";

export function PicturesApp({ onAdd }: { onAdd: (picture: Picture) => string | null }) {
  const library = usePanelStore((state) => state.library);
  const attached = usePanelStore((state) => state.attached);
  const detach = usePanelStore((state) => state.detach);
  const drop = usePanelStore((state) => state.drop);
  const paintOn = usePanelStore((state) => state.paintOn);
  const [problem, setProblem] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const take = (files: File[]) => void addPictureFiles(files).then(setProblem);

  return <ScrollArea className="flex-1">
    <div className="space-y-4 p-4">
      <div
        onDragOver={(event) => { event.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(event) => { event.preventDefault(); setOver(false); take([...event.dataTransfer.files]); }}
        className={`flex flex-col items-center gap-2 rounded-xl border border-dashed px-4 py-8 text-center transition-colors ${over ? "border-accent bg-accent/10" : "border-border"}`}
      >
        <UploadButton onFiles={take} variant="accent" className="h-9 rounded-pill px-4"><ImagePlus aria-hidden="true" />Upload pictures</UploadButton>
        <p className="text-xs text-muted-foreground">Or drop them here. They go into the chat box.</p>
      </div>
      {problem ? <p role="status" className="text-sm text-muted-foreground">{problem}</p> : null}
      <ul className="grid grid-cols-2 gap-3">
        {library.map((picture) => {
          const inChat = attached.some((other) => other.id === picture.id);
          return <li key={picture.id} className="overflow-hidden rounded-xl border border-border bg-card">
            {/* eslint-disable-next-line @next/next/no-img-element -- a data URL held in the browser */}
            <img src={picture.url} alt={picture.name} className="aspect-4/3 w-full bg-muted object-contain" />
            <div className="flex items-center gap-1 p-1.5">
              <Button type="button" variant={inChat ? "secondary" : "outline"} size="xs" aria-pressed={inChat} onClick={() => (inChat ? detach(picture.id) : setProblem(onAdd(picture)))}>
                {inChat ? <Check aria-hidden="true" /> : <MessageSquarePlus aria-hidden="true" />}{inChat ? "In chat" : "Add to chat"}
              </Button>
              <Button type="button" variant="ghost" size="icon-xs" className="ml-auto" aria-label={`Draw on ${picture.name}`} title="Draw on it" onClick={() => paintOn(picture.url)}><Brush aria-hidden="true" /></Button>
              <Button type="button" variant="ghost" size="icon-xs" aria-label={`Remove ${picture.name}`} title="Remove" onClick={() => drop(picture.id)}><Trash2 aria-hidden="true" /></Button>
            </div>
          </li>;
        })}
      </ul>
    </div>
  </ScrollArea>;
}
