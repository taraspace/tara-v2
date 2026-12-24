"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Gauge, KeyRound, Mic, Sparkles, Volume2, MessagesSquare, Plug, SlidersHorizontal, UserRound } from "lucide-react";

import { AccountSection } from "@/components/settings/account-section";
import { ApiKeysSection } from "@/components/settings/api-keys-section";
import { AppearanceSection } from "@/components/settings/appearance-section";
import { ChatStyleSection } from "@/components/settings/chat-style-section";
import { GeniusSection } from "@/components/settings/genius-section";
import { McpSection } from "@/components/settings/mcp-section";
import { ReadAloudSection } from "@/components/settings/read-aloud-section";
import { UsageSection } from "@/components/settings/usage-section";
import { VoiceSettings } from "@/components/settings/voice-section";
import { Button } from "@tara/ui/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@tara/ui/ui/dialog";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { useViewer } from "@/hooks/use-viewer";

export type SettingsSectionId =
  | "account"
  | "usage"
  | "api-keys"
  | "mcp"
  | "appearance"
  | "chat"
  | "voice"
  | "read-aloud"
  | "genius";

export const SETTINGS_SECTIONS: Array<{ id: SettingsSectionId; label: string; icon: typeof UserRound }> = [
  { id: "account", label: "Account", icon: UserRound },
  { id: "usage", label: "Usage", icon: Gauge },
  { id: "api-keys", label: "API keys", icon: KeyRound },
  { id: "mcp", label: "Tara MCP", icon: Plug },
  { id: "appearance", label: "Appearance", icon: SlidersHorizontal },
  { id: "chat", label: "Chat thread", icon: MessagesSquare },
  { id: "voice", label: "Voice", icon: Mic },
  { id: "read-aloud", label: "Read aloud", icon: Volume2 },
  { id: "genius", label: "Genius Mode", icon: Sparkles },
];

/** Account settings, carried over from v1: a dialog everywhere, fullscreen on phones. */
export function SettingsDialog({
  defaultSection = "account",
  open,
  onOpenChange,
}: {
  defaultSection?: SettingsSectionId;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [section, setSection] = useState<SettingsSectionId>(defaultSection);
  const viewer = useViewer();
  const nav = useRef<HTMLElement>(null);

  // On phones the sections are one swipeable row; keep the chosen one in view.
  useEffect(() => {
    nav.current?.querySelector<HTMLElement>('[aria-current="page"]')?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [section, open]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="grid h-dvh w-full max-w-none grid-rows-[auto_minmax(0,1fr)] gap-0 overflow-hidden rounded-none p-0 max-sm:left-0 max-sm:top-0 max-sm:translate-x-0 max-sm:translate-y-0 max-sm:pb-[env(safe-area-inset-bottom)] sm:h-[min(85dvh,42rem)] sm:w-[calc(100%-2rem)] sm:max-w-4xl sm:rounded-xl">
        <header className="border-b border-border px-4 py-3 pr-14 sm:px-6 sm:py-4">
          <DialogTitle className="text-lg">Settings</DialogTitle>
        </header>
        <div className="grid min-h-0 grid-rows-[auto_minmax(0,1fr)] sm:grid-cols-[13rem_minmax(0,1fr)] sm:grid-rows-1">
          <nav ref={nav} aria-label="Settings sections" className="flex gap-1.5 overflow-x-auto overscroll-x-contain border-b border-border bg-muted/20 px-3 py-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:flex-col sm:gap-1 sm:overflow-x-visible sm:border-b-0 sm:p-4">
            {SETTINGS_SECTIONS.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                aria-current={section === id ? "page" : undefined}
                onClick={() => setSection(id)}
                className={`flex h-10 shrink-0 items-center gap-2 whitespace-nowrap rounded-full px-3.5 text-left text-sm sm:h-11 sm:gap-2.5 sm:rounded-lg sm:px-3 sm:text-[15px] motion-safe:transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none ${section === id ? "bg-background font-medium text-foreground shadow-sm" : "text-muted-foreground hover:bg-background/70 hover:text-foreground"}`}
              >
                <Icon className="size-4" aria-hidden="true" />{label}
              </button>
            ))}
          </nav>
          <ScrollArea className="min-h-0">
            {/* Keyed so that each section opens at its top. */}
            <div key={section} className="min-w-0 p-4 sm:p-8">
              {viewer.status === "user" ? (
                <>
                  {section === "account" ? <AccountSection /> : null}
                  {section === "usage" ? <UsageSection /> : null}
                  {section === "api-keys" ? <ApiKeysSection /> : null}
                  {section === "mcp" ? <McpSection /> : null}
                  {section === "appearance" ? <AppearanceSection /> : null}
                  {section === "chat" ? <ChatStyleSection /> : null}
                  {section === "voice" ? <VoiceSettings /> : null}
                  {section === "read-aloud" ? <ReadAloudSection /> : null}
                  {section === "genius" ? <GeniusSection /> : null}
                </>
              ) : null}
              {viewer.status === "guest" ? (
                <div className="space-y-3">
                  <p className="text-sm text-muted-foreground">Sign in to see your settings.</p>
                  <Button variant="accent" nativeButton={false} render={<Link href="/login" />}>Sign in</Button>
                </div>
              ) : null}
              {viewer.status === "error" ? <p role="alert" className="text-sm text-destructive">{viewer.message}</p> : null}
            </div>
          </ScrollArea>
        </div>
      </DialogContent>
    </Dialog>
  );
}
