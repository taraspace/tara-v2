"use client";

import { useEffect, useRef } from "react";

import { getAppearanceSnapshot, setStoredAppearance, subscribeAppearance } from "@/lib/appearance";
import { lookOf, sameChoice, withLook } from "@/lib/buddy";
import { live } from "@/lib/live";
import { useBuddyStore, buddyClient } from "@/stores/buddy-store";
import { useViewer } from "@/hooks/use-viewer";

const SAVE_MS = 800;
/** Timers longer than this wake up once in between; nothing is put off for longer. */
const LONGEST_MS = 60 * 60 * 1000;

/** Keeps the buddy up to date: asks when something changed, when the tab is looked at and when a Later is over, and keeps the choice of buddy with the account. Draws nothing. */
export function BuddyHost({ chat }: { chat?: string }) {
  const viewer = useViewer();
  const user = viewer.status === "user" ? viewer.user.id : null;
  const open = useBuddyStore((state) => state.open);
  const againIn = useBuddyStore((state) => state.now?.againIn ?? null);
  const now = useBuddyStore((state) => state.now);
  const lost = useBuddyStore((state) => state.lost);

  useEffect(() => {
    if (!user) return;
    void useBuddyStore.getState().refresh();
    return () => useBuddyStore.getState().reset();
  }, [user]);

  // A question asked in the chat that is open is already in front of them.
  useEffect(() => {
    if (user && useBuddyStore.getState().open) void useBuddyStore.getState().refresh(chat ?? "");
  }, [user, chat]);

  useEffect(() => {
    if (!open) return;
    return live.subscribe(() => { if (document.visibilityState === "visible") void useBuddyStore.getState().refresh(chat ?? ""); });
  }, [open, chat]);

  useEffect(() => {
    if (open === false || (againIn === null && !lost)) return;
    // Not known yet whether it is open to them: no hurry.
    const wait = lost ? (open ? 10_000 : 30_000) : Math.min((againIn ?? 0) * 1000 + 500, LONGEST_MS);
    const timer = setTimeout(() => void useBuddyStore.getState().refresh(), wait);
    return () => clearTimeout(timer);
  }, [open, againIn, lost, now]);

  // Leaving the page sends what was waiting for Undo.
  useEffect(() => {
    const leave = () => { if (document.visibilityState === "hidden") void useBuddyStore.getState().flush(); };
    document.addEventListener("visibilitychange", leave);
    return () => document.removeEventListener("visibilitychange", leave);
  }, []);

  // The account's choice comes to this browser; a change made here goes to the account.
  const known = useRef<string | null>(null);
  const look = now?.look ?? null;
  useEffect(() => {
    if (!look) return;
    const text = JSON.stringify(look);
    if (known.current === text) return;
    known.current = text;
    const appearance = getAppearanceSnapshot();
    if (!sameChoice(appearance, look)) setStoredAppearance(withLook(appearance, look));
  }, [look]);
  useEffect(() => {
    if (!open) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const save = () => {
      clearTimeout(timer);
      const saved = useBuddyStore.getState().now?.look;
      if (saved && sameChoice(getAppearanceSnapshot(), saved)) return;
      timer = setTimeout(() => {
        const mine = lookOf(getAppearanceSnapshot(), useBuddyStore.getState().now?.look?.quiet ?? []);
        known.current = JSON.stringify(mine);
        buddyClient.choose(mine).then(() => useBuddyStore.getState().refresh(), () => {});
      }, SAVE_MS);
    };
    const stop = subscribeAppearance(save);
    // Chosen in this browser before buddies were kept with the account.
    if (!useBuddyStore.getState().now?.look && getAppearanceSnapshot().buddy !== "look") save();
    return () => { clearTimeout(timer); stop(); };
  }, [open]);
  return null;
}
