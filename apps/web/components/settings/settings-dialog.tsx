"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Cpu, Gauge, KeyRound, Mic, Sparkles, Volume2, MessagesSquare, Plug, SlidersHorizontal, UserRound } from "lucide-react";

import { AccountSection } from "@/components/settings/account-section";
import { ApiKeysSection } from "@/components/settings/api-keys-section";
import { AppearanceSection } from "@/components/settings/appearance-section";
import { ChatStyleSection } from "@/components/settings/chat-style-section";
import { GeniusSection } from "@/components/settings/genius-section";
import { McpSection } from "@/components/settings/mcp-section";
import { ModelsSection } from "@/components/settings/models-section";
import { ReadAloudSection } from "@/components/settings/read-aloud-section";
import { UsageSection } from "@/components/settings/usage-section";
import { VoiceSettings } from "@/components/settings/voice-section";
import { Button } from "@tara/ui/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@tara/ui/ui/dialog";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { UserAvatar } from "@tara/ui/ui/user-avatar";
import { useViewer } from "@/hooks/use-viewer";

export type SettingsSectionId =
  | "account"
  | "usage"
  | "api-keys"
  | "mcp"
  | "appearance"
  | "models"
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
  { id: "models", label: "Models", icon: Cpu },
  { id: "chat", label: "Chat thread", icon: MessagesSquare },
  { id: "voice", label: "Voice", icon: Mic },
  { id: "read-aloud", label: "Read aloud", icon: Volume2 },
  { id: "genius", label: "Genius Mode", icon: Sparkles },
];

/** The list a phone opens on: the person first, then these cards. Wider screens show one plain column. */
const GROUPS: SettingsSectionId[][] = [["account"], ["usage", "api-keys", "mcp"], ["appearance", "models", "chat", "voice", "read-aloud", "genius"]];

/**
 * Account settings: a dialog with its sections beside it. On phones it fills the screen and is a list first; a section
 * opens over the list, with a way back.
 */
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
  // Phones only: the list is shown. A link to one section goes straight there; Account is where the list starts.
  const [listed, setListed] = useState(defaultSection === "account");
  const back = useRef<HTMLButtonElement>(null);
  const nav = useRef<HTMLElement>(null);
  const user = viewer.status === "user" ? viewer.user : null;

  const show = (id: SettingsSectionId) => {
    setSection(id);
    setListed(false);
    // On phones the row that was pressed is gone, so the keyboard goes on from the way back.
    requestAnimationFrame(() => { if (back.current?.offsetParent) back.current.focus(); });
  };
  const toList = () => {
    setListed(true);
    requestAnimationFrame(() => nav.current?.querySelector<HTMLElement>(`[data-section="${section}"]`)?.focus());
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="grid h-dvh w-full max-w-none grid-rows-[auto_minmax(0,1fr)] gap-0 overflow-hidden rounded-none p-0 max-sm:left-0 max-sm:top-0 max-sm:translate-x-0 max-sm:translate-y-0 max-sm:pb-[env(safe-area-inset-bottom)] sm:h-[min(85dvh,42rem)] sm:w-[calc(100%-2rem)] sm:max-w-4xl sm:rounded-xl">
        <header className="flex min-h-14 items-center border-b border-border px-4 pr-14 sm:px-6 sm:py-4">
          <DialogTitle className={`text-lg ${listed ? "" : "max-sm:sr-only"}`}>Settings</DialogTitle>
          {listed ? null : <button ref={back} type="button" onClick={toList} aria-label="Back to all settings" className="-ml-2 flex h-10 items-center gap-1 rounded-lg pr-3 pl-1 text-base font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring sm:hidden">
            <ChevronLeft className="size-5" aria-hidden="true" />Settings
          </button>}
        </header>
        <div className="grid min-h-0 grid-rows-1 sm:grid-cols-[13rem_minmax(0,1fr)]">
          <nav ref={nav} aria-label="Settings sections" className={`min-h-0 flex-col gap-5 overflow-y-auto overscroll-contain p-4 sm:flex sm:gap-1 sm:border-r sm:border-border sm:bg-muted/20 ${listed ? "flex" : "hidden"}`}>
            {GROUPS.map((ids) => (
              <div key={ids[0]} className="max-sm:shrink-0 max-sm:divide-y max-sm:divide-border max-sm:overflow-hidden max-sm:rounded-2xl max-sm:border max-sm:border-border max-sm:bg-card sm:contents">
                {SETTINGS_SECTIONS.filter(({ id }) => ids.includes(id)).map(({ id, label, icon: Icon }) => {
                  const person = id === "account" ? user : null;
                  return <button
                    key={id}
                    type="button"
                    data-section={id}
                    aria-current={section === id ? "page" : undefined}
                    onClick={() => show(id)}
                    className={`flex w-full items-center gap-3 px-4 text-left text-[15px] outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset motion-safe:transition-colors max-sm:active:bg-muted sm:h-11 sm:gap-2.5 sm:rounded-lg sm:px-3 ${person ? "max-sm:py-4" : "max-sm:min-h-13"} ${section === id ? "sm:bg-background sm:font-medium sm:text-foreground sm:shadow-sm" : "sm:text-muted-foreground sm:hover:bg-background/70 sm:hover:text-foreground"}`}
                  >
                    {person ? <>
                      <UserAvatar name={person.name || person.email} image={person.image} className="size-14 text-xl sm:hidden" />
                      <span className="min-w-0 flex-1 sm:hidden">
                        <span className="block truncate text-base font-semibold">{person.name || "Account"}</span>
                        <span className="block truncate text-sm text-muted-foreground">{person.email}</span>
                      </span>
                    </> : null}
                    <Icon className={`size-5 shrink-0 text-muted-foreground sm:size-4 sm:text-current ${person ? "max-sm:hidden" : ""}`} aria-hidden="true" />
                    <span className={`min-w-0 flex-1 truncate ${person ? "max-sm:hidden" : ""}`}>{label}</span>
                    <ChevronRight className="size-4 shrink-0 text-muted-foreground sm:hidden" aria-hidden="true" />
                  </button>;
                })}
              </div>
            ))}
          </nav>
          {/* Chat thread keeps its preview in sight, so it does its own scrolling. */}
          {section === "chat" && viewer.status === "user" ? <div className={`min-h-0 min-w-0 ${listed ? "max-sm:hidden" : ""}`}><ChatStyleSection /></div> : <ScrollArea className={`min-h-0 ${listed ? "max-sm:hidden" : ""}`}>
            {/* Keyed so that each section opens at its top. */}
            <div key={section} className="min-w-0 p-4 sm:p-8">
              {viewer.status === "user" ? (
                <>
                  {section === "account" ? <AccountSection /> : null}
                  {section === "usage" ? <UsageSection /> : null}
                  {section === "api-keys" ? <ApiKeysSection /> : null}
                  {section === "mcp" ? <McpSection /> : null}
                  {section === "appearance" ? <AppearanceSection /> : null}
                  {section === "models" ? <ModelsSection /> : null}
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
          </ScrollArea>}
        </div>
      </DialogContent>
    </Dialog>
  );
}
