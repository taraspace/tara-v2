"use client";

import { useEffect } from "react";

import type { AppId } from "@/lib/orbit/apps";

const unsavedApps = new Set<AppId>();
/** Whether closing this app would lose work. */
export const hasUnsaved = (app: AppId) => unsavedApps.has(app);

/**
 * While `unsaved` is true, a reload or closing the browser tab asks the person to confirm first (the browser shows
 * its own words). The listener is removed as soon as nothing is unsaved. In-app actions use `confirmAction` instead;
 * closing the app itself is asked about by Orbit, which reads `hasUnsaved`.
 */
export function useUnsavedWarning(unsaved: boolean, app: AppId) {
  useEffect(() => {
    if (!unsaved) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    unsavedApps.add(app);
    return () => {
      window.removeEventListener("beforeunload", warn);
      unsavedApps.delete(app);
    };
  }, [unsaved, app]);
}
