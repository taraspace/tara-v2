"use client";

import { useState } from "react";

const KEY = "tara:v2:sidebar-folded";

function read(): string[] {
  try {
    const kept: unknown = JSON.parse(window.localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(kept) ? kept.filter((name): name is string => typeof name === "string") : [];
  } catch {
    return [];
  }
}

/** Whether a part of the sidebar is folded away, kept in this browser. */
export function useFolded(name: string): [boolean, () => void] {
  const [folded, setFolded] = useState(() => typeof window !== "undefined" && read().includes(name));
  const toggle = () => {
    setFolded(!folded);
    try {
      const others = read().filter((other) => other !== name);
      window.localStorage.setItem(KEY, JSON.stringify(folded ? others : [...others, name]));
    } catch { /* private mode or full: only until the page is closed */ }
  };
  return [folded, toggle];
}
