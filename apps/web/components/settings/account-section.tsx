"use client";

import Link from "next/link";
import { useRef, useState, type ReactNode } from "react";
import { Camera, Trash2 } from "lucide-react";

import { TagSetting } from "@/components/settings/tag-setting";
import { SectionHeading } from "@/components/settings/section-heading";
import { Button } from "@tara/ui/ui/button";
import { UserAvatar } from "@tara/ui/ui/user-avatar";
import { PICTURE_TYPES, squareAvatar } from "@/lib/pictures";
import { api, errorText } from "@/lib/api";
import { forgetToken } from "@/lib/core";
import { useWorkspaceStore } from "@/stores/workspace-store";
import { usePanelStore } from "@/stores/panel-store";

export function AccountSection() {
  const viewer = useWorkspaceStore((state) => state.viewer);
  const [leaving, setLeaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  /** Keeps the rest of the workspace (chats, sessions) as it is and only swaps the picture. */
  const showImage = (image: string | null) => useWorkspaceStore.setState((state) => state.viewer.status === "user" ? { viewer: { ...state.viewer, user: { ...state.viewer.user, image } } } : state);
  const change = async (file: File | undefined) => {
    if (!file) return;
    setSaving(true);
    setError(null);
    try {
      showImage(await api.avatar.set(await squareAvatar(file)));
    } catch (problem) {
      setError(errorText(problem));
    } finally {
      setSaving(false);
      if (picker.current) picker.current.value = "";
    }
  };
  const remove = async () => {
    setSaving(true);
    setError(null);
    try {
      await api.avatar.remove();
      showImage(null);
    } catch (problem) {
      setError(errorText(problem));
    } finally {
      setSaving(false);
    }
  };
  const signOut = async () => {
    setLeaving(true);
    setError(null);
    try {
      await api.auth.signOut();
      forgetToken();
      usePanelStore.getState().reset();
      // A full load, not a router push, drops everything this tab remembers about the person.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign("/");
    } catch (problem) {
      setError(errorText(problem));
      setLeaving(false);
    }
  };

  if (viewer.status !== "user") return null;
  const { user } = viewer;

  return <section aria-label="Account settings" className="space-y-5">
    <SectionHeading title="Account" description="Your sign-in details." />
    <div className="flex items-center gap-3 max-sm:flex-col max-sm:text-center">
      <UserAvatar name={user.name || user.email} image={user.image} className="size-16 text-2xl max-sm:size-20 max-sm:text-3xl" />
      <div className="max-w-full min-w-0"><p className="truncate font-medium">{user.name}</p><p className="truncate text-sm text-muted-foreground">{user.email}</p></div>
    </div>
    <Row title="Profile picture" note="Other members see it next to your name. Cropped to a square.">
      <div className="flex shrink-0 gap-2 max-sm:flex-col">
        <input ref={picker} type="file" accept={PICTURE_TYPES} className="sr-only" aria-label="Choose a profile picture" onChange={(event) => void change(event.target.files?.[0])} />
        <Button variant="outline" disabled={saving} onClick={() => picker.current?.click()}><Camera aria-hidden="true" />{saving ? "Saving…" : user.image ? "Change" : "Upload"}</Button>
        {user.image ? <Button variant="ghost" disabled={saving} onClick={() => void remove()}><Trash2 aria-hidden="true" />Remove</Button> : null}
      </div>
    </Row>
    <TagSetting />
    <Row title="Sign in another device" note="Enter the code shown by the command line or desktop app.">
      <Button variant="outline" nativeButton={false} render={<Link href="/device" />}>Enter code</Button>
    </Row>
    <Row title="Sign out" note="End your Tara session on this device.">
      <Button variant="outline" disabled={leaving} onClick={() => void signOut()}>Sign out</Button>
    </Row>
    {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
    <p className="text-sm text-muted-foreground">Addresses and connectors are not moved to v2 yet.</p>
  </section>;
}

function Row({ title, note, children }: { title: string; note: string; children: ReactNode }) {
  return <div className="flex items-center justify-between gap-4 border-t border-border pt-5">
    <div className="min-w-0"><p className="text-sm font-medium">{title}</p><p className="mt-1 text-sm text-muted-foreground">{note}</p></div>
    {children}
  </div>;
}
