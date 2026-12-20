"use client";

import { SectionHeading } from "@/components/settings/section-heading";
import { useWorkspaceStore } from "@/stores/workspace-store";

/** Opt in to Genius Mode. Saved in this browser; off means every chat works as it always did. */
export function GeniusSection() {
  const genius = useWorkspaceStore((state) => state.genius);
  const setGenius = useWorkspaceStore((state) => state.setGenius);
  return <div>
    <SectionHeading title="Genius Mode" description="For long, many-part work. Tara plans first, uses its strongest thinking level, and hands parts to helpers that each have a deadline and a step limit. A helper that runs out of time is stopped and replaced." />
    <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-border p-3">
      <input type="checkbox" checked={genius} onChange={(event) => setGenius(event.target.checked)} className="size-4" />
      <span className="text-sm font-medium">Use Genius Mode for my messages</span>
    </label>
    <p className="mt-3 text-sm text-muted-foreground">It can use more credit, because helpers each make their own model calls. Saved in this browser only. Turn it off any time and chats go back to normal.</p>
  </div>;
}
