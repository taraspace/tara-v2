"use client";

import { useRef } from "react";
import { ImagePlus, Paperclip, Plug, Plus } from "lucide-react";

import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@tara/ui/ui/dropdown-menu";
import { FILE_TYPES } from "@/lib/chat/files";
import { PICTURE_TYPES } from "@/lib/pictures";
import { isWide, usePanelStore } from "@/stores/panel-store";

/** The composer's `+`: pictures, files, and the outside services Tara can reach (Connectors in Orbit). */
export function AttachMenu({ onFiles, signedIn }: { onFiles: (files: File[]) => void; signedIn: boolean }) {
  const photos = useRef<HTMLInputElement>(null);
  const files = useRef<HTMLInputElement>(null);
  const take = (event: React.ChangeEvent<HTMLInputElement>) => {
    const chosen = [...(event.target.files ?? [])];
    // Emptied so that choosing the same file again still counts.
    event.target.value = "";
    if (chosen.length) onFiles(chosen);
  };
  const connectors = () => {
    const panel = usePanelStore.getState();
    panel.launch("connectors");
    panel.setOpen(true, isWide());
  };

  return <>
    <DropdownMenu>
      <DropdownMenuTrigger render={<button type="button" aria-label="Add to message" title="Add to message" className="grid size-9 pointer-coarse:size-10 shrink-0 place-items-center rounded-full text-muted-foreground outline-none transition-[color,background-color,transform] duration-150 hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring active:scale-95 data-[popup-open]:bg-muted data-[popup-open]:text-foreground [&_svg]:size-5" />}>
        <Plus aria-hidden="true" className="transition-transform duration-200 [[data-popup-open]_&]:rotate-45 motion-reduce:transition-none" />
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" className="min-w-52 p-1.5">
        <DropdownMenuItem className="min-h-9" onClick={() => photos.current?.click()}><ImagePlus aria-hidden="true" />Photos</DropdownMenuItem>
        <DropdownMenuItem className="min-h-9" onClick={() => files.current?.click()}><Paperclip aria-hidden="true" />Attach files</DropdownMenuItem>
        {signedIn ? <>
          <DropdownMenuSeparator />
          <DropdownMenuItem className="min-h-9" onClick={connectors}><Plug aria-hidden="true" />Connectors</DropdownMenuItem>
        </> : null}
      </DropdownMenuContent>
    </DropdownMenu>
    <input ref={photos} type="file" accept={PICTURE_TYPES} multiple hidden onChange={take} />
    <input ref={files} type="file" accept={FILE_TYPES} multiple hidden onChange={take} />
  </>;
}
