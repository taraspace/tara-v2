"use client";

import { ThemeProvider as NextThemesProvider } from "next-themes";

// next-themes injects its own blocking <script> to avoid a theme flash. React 19
// logs "Encountered a script tag while rendering React component" for it in dev
// only (react-dom production builds don't warn, and Fumadocs' ThemeSwitch needs
// this provider). Filter that single known warning so the dev overlay stays clean.
const NEXT_THEMES_SCRIPT_WARNING = "Encountered a script tag while rendering React component.";
const taraGlobal = globalThis as typeof globalThis & { __taraNextThemesWarningFiltered?: boolean };

if (process.env.NODE_ENV === "development" && !taraGlobal.__taraNextThemesWarningFiltered) {
  taraGlobal.__taraNextThemesWarningFiltered = true;
  const originalConsoleError = console.error;
  console.error = (...args: unknown[]) => {
    if (args.some((arg) => typeof arg === "string" && arg.includes(NEXT_THEMES_SCRIPT_WARNING))) return;
    originalConsoleError(...args);
  };
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  return (
    <NextThemesProvider
      attribute="class"
      defaultTheme="dark"
      disableTransitionOnChange
      enableSystem
    >
      {children}
    </NextThemesProvider>
  );
}
