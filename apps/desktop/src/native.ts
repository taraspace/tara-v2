/** What only the desktop shell can do. Each is a command in `src-tauri/src/main.rs` or a Tauri plugin. */
import { invoke } from "@tauri-apps/api/core";
import { fetch as shellFetch } from "@tauri-apps/plugin-http";
import { isPermissionGranted, requestPermission, sendNotification } from "@tauri-apps/plugin-notification";
import { openUrl } from "@tauri-apps/plugin-opener";

/** The sign-in token, kept in the system's own store (Credential Manager, Keychain, Secret Service), never in the page. */
export const keychain = {
  get: () => invoke<string | null>("token_get"),
  set: (value: string) => invoke<void>("token_set", { value }),
  clear: () => invoke<void>("token_clear"),
};

/** Calls leave through the shell, not the page, so the browser's cross-origin rules never stand between the app and Tara. */
export const send = (input: string, init?: RequestInit) => shellFetch(input, init);

/** Tells the person a reply is ready, only when they are not looking at Tara. */
export async function notifyReady(title: string, body: string) {
  if (document.hasFocus()) return;
  try {
    if (!(await isPermissionGranted()) && (await requestPermission()) !== "granted") return;
    sendNotification({ title, body });
  } catch {
    /* no notice is not an error */
  }
}

/** A link in a reply opens in the person's browser; the app itself never leaves Tara. */
export function openLinksOutside() {
  document.addEventListener("click", (event) => {
    const link = (event.target as Element | null)?.closest?.("a[href]");
    const href = link?.getAttribute("href");
    if (!href || !/^https?:\/\//i.test(href)) return;
    event.preventDefault();
    void openUrl(href).catch(() => {});
  });
}

/** Taralab runs inside this app (Rust, `src-tauri/src/main.rs`); these are Tara's `lab_` tools, answered here. */
export const lab = {
  describe: () => invoke<string>("lab_describe"),
  run: (input: { script: string; ticks?: number; seed?: number; expect?: string[] }) => invoke<string>("lab_run", input),
};
