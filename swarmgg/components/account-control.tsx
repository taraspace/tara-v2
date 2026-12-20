"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { createClient } from "@/lib/supabase/client";
import type { FeedUser } from "@/lib/feed";
import { signInWithGoogle as startGoogleSignIn } from "@/lib/orbit-auth";

function getInitials(name: string) {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .map((part) => part[0])
      .join("")
      .slice(0, 2)
      .toUpperCase() || "S"
  );
}

export function AccountControl({
  user,
  onNotify,
}: {
  user: FeedUser;
  onNotify?: (message: string) => void;
}) {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) {
      return;
    }

    function handlePointerDown(event: PointerEvent) {
      if (!wrapperRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    }

    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [open]);

  async function signIn() {
    setBusy(true);
    const result = await startGoogleSignIn();
    if (result.error) {
      onNotify?.(result.error);
      setBusy(false);
    } else if (result.opened) {
      onNotify?.("Sign-in opened in a new tab. Come back when you are done.");
      setBusy(false);
    } else {
      // The popup signs in and the bridge refreshes this page; if it is closed without finishing, unlock the button.
      setTimeout(() => setBusy(false), 90_000);
    }
  }

  async function signOut() {
    setBusy(true);
    const { error } = await supabase.auth.signOut();
    setBusy(false);

    if (error) {
      onNotify?.(error.message);
      return;
    }

    setOpen(false);
    router.refresh();
  }

  if (!user) {
    return (
    <Button
        className="h-9 rounded-full bg-[#f4f4f1] px-3.5 text-[11px] font-extrabold text-[#0a0a0a] hover:bg-white"
        type="button"
        onClick={signIn}
        disabled={busy}
      >
        {busy ? "Signing in..." : "Sign in"}
      </Button>
    );
  }

  const label = user.name ?? user.email ?? "You";

  return (
    <div className="relative" ref={wrapperRef}>
      <Button
        className="size-9 rounded-full bg-[#f4f4f1] text-[11px] font-extrabold text-[#0a0a0a] hover:bg-white"
        type="button"
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label="Open account menu"
        onClick={() => setOpen((value) => !value)}
      >
        {getInitials(label)}
      </Button>

      {open ? (
        <div className="absolute top-[calc(100%+10px)] right-0 z-50 w-56 rounded-2xl border border-white/12 bg-[#121212] p-3 shadow-[0_22px_70px_rgb(0_0_0_/_52%)]" role="menu">
          <div className="min-w-0 pb-2">
            <span className="block truncate text-xs font-bold">{user.name ?? "Signed in"}</span>
            <small className="block truncate text-[10px] text-white/50">{user.email}</small>
          </div>
          <Button variant="ghost" className="h-9 w-full justify-start text-xs font-semibold" type="button" role="menuitem" onClick={signOut} disabled={busy}>
            {busy ? "Signing out..." : "Sign out"}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
