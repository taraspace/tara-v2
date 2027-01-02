"use client";

import { useSyncExternalStore } from "react";
import { useSearchParams } from "next/navigation";

import { SETTINGS_SECTIONS, SettingsDialog, type SettingsSectionId } from "@/components/settings/settings-dialog";
import { closeSettings, settingsNow, watchSettings } from "@/lib/settings-address";

const IDS = new Set<string>(SETTINGS_SECTIONS.map(({ id }) => id));

/** Opens the settings dialog whenever the address carries `?settings=<section>`, from any workspace page. */
export function SettingsDialogHost() {
  // Links and redirects that bring `?settings=` come through the router, which this follows.
  useSearchParams();
  const raw = useSyncExternalStore(watchSettings, settingsNow, () => null);
  const section = raw !== null && IDS.has(raw) ? (raw as SettingsSectionId) : null;

  if (!section) return null;
  // Keyed so that a deep link to another section starts there.
  return <SettingsDialog key={section} defaultSection={section} open onOpenChange={(open) => { if (!open) closeSettings(); }} />;
}
