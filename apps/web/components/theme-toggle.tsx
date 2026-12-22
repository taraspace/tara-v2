"use client";

import { Monitor, Moon, Sun } from "lucide-react";
import { useTheme } from "next-themes";
import { useSyncExternalStore } from "react";

import { Button } from "@tara/ui/ui/button";

const emptySubscribe = () => () => {};
const getClientSnapshot = () => true;
const getServerSnapshot = () => false;

// The same three choices as Settings, so a press never strands someone who follows their device.
const THEMES = {
  system: { next: "light", label: "Theme: system. Switch to light", Icon: Monitor },
  light: { next: "dark", label: "Theme: light. Switch to dark", Icon: Sun },
  dark: { next: "system", label: "Theme: dark. Switch to system", Icon: Moon },
} as const;

export function ThemeToggle() {
  const { theme, setTheme } = useTheme();
  const mounted = useSyncExternalStore(
    emptySubscribe,
    getClientSnapshot,
    getServerSnapshot,
  );
  // The server does not know the saved choice, so it draws the default.
  const { next, label, Icon } = THEMES[mounted && (theme === "light" || theme === "dark") ? theme : "system"];

  return (
    <Button
      aria-label={label}
      className="border-border bg-card text-foreground hover:bg-muted"
      onClick={() => setTheme(next)}
      size="icon"
      title={label}
      type="button"
      variant="outline"
    >
      <Icon className="size-4" />
    </Button>
  );
}
