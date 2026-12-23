"use client";

import { useEffect, useState } from "react";
import { Button } from "@tara/ui/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@tara/ui/ui/dialog";

export type ConfirmOptions = {
  title: string;
  description?: string;
  /** The label of the button that goes ahead. */
  confirm?: string;
  /** Red button, for something that cannot be undone. */
  destructive?: boolean;
};

type Open = ConfirmOptions & { resolve: (yes: boolean) => void };

let show: ((open: Open) => void) | null = null;

/**
 * Asks the person in a dialog of our own (never the browser's `window.confirm`). Resolves true only on the
 * confirm button; Cancel, Escape, a click outside, or no dialog mounted all answer false, so nothing destructive
 * runs by accident. Needs `<ConfirmHost />` once in the layout.
 */
export function confirmAction(options: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => {
    if (!show) return resolve(false);
    show({ ...options, resolve });
  });
}

export function ConfirmHost() {
  const [open, setOpen] = useState<Open | null>(null);
  useEffect(() => {
    show = (next) => setOpen((current) => { current?.resolve(false); return next; });
    return () => { show = null; };
  }, []);
  const close = (yes: boolean) => { open?.resolve(yes); setOpen(null); };
  return (
    <Dialog open={open !== null} onOpenChange={(next) => { if (!next) close(false); }}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>{open?.title}</DialogTitle>
          {open?.description && <DialogDescription>{open.description}</DialogDescription>}
        </DialogHeader>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => close(false)}>Cancel</Button>
          <Button type="button" variant={open?.destructive ? "destructive" : "accent"} autoFocus onClick={() => close(true)}>
            {open?.confirm ?? "Continue"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
