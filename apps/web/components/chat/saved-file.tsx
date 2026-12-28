"use client";

import type { ChatFile } from "@tara/sdk";
import { Box, ChevronRight, File as AnyFile, FileText, Film, Image as Picture, Music, type LucideIcon } from "lucide-react";

import { preloadApp } from "@/components/panel/orbit-app-view";
import { isWide, usePanelStore } from "@/stores/panel-store";

/** Only the name is known here; the Space reads what the file really is when it opens. */
const KINDS: readonly (readonly [RegExp, LucideIcon, string])[] = [
  [/\.glb$/i, Box, "3D model"],
  [/\.(mp4|webm|mov)$/i, Film, "Video"],
  [/\.(mp3|wav|ogg|m4a)$/i, Music, "Sound"],
  [/\.(png|jpe?g|webp|gif)$/i, Picture, "Picture"],
  [/\.pdf$/i, FileText, "PDF"],
];

/** A file Tara kept, at the end of the reply that made it: a tap opens it in Spaces, beside the chat or over it. */
export function SavedFile({ file }: { file: ChatFile }) {
  const [, Icon, kind] = KINDS.find(([ending]) => ending.test(file.name)) ?? [null, AnyFile, "File"];
  const open = () => {
    const panel = usePanelStore.getState();
    panel.showSpaceFile(file);
    panel.setOpen(true, isWide());
  };
  return <button type="button" onPointerDown={() => preloadApp("spaces")} onClick={open} className="flex min-h-14 w-full max-w-sm items-center gap-3 rounded-xl border border-border bg-card px-4 py-2.5 text-left outline-none transition-[border-color,scale] hover:border-accent/60 focus-visible:ring-2 focus-visible:ring-ring motion-safe:active:scale-[0.98]">
    <Icon className="size-5 shrink-0 text-accent" aria-hidden="true" />
    <span className="min-w-0 flex-1">
      <span className="block truncate text-sm font-medium" title={file.name}>{file.name}</span>
      <span className="block text-xs text-muted-foreground">{kind} · Tap to open</span>
    </span>
    <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
  </button>;
}
