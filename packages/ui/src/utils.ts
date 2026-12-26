import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

/** rounded-pill is ours (tokens.css), so it must be told that it replaces another corner class. */
const twMerge = extendTailwindMerge({ extend: { theme: { radius: ["pill"] } } });

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
