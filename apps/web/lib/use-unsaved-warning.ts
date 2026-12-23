"use client";

import { useEffect } from "react";

/**
 * While `unsaved` is true, a reload or closing the browser tab asks the person to confirm first (the browser shows
 * its own words). The listener is removed as soon as nothing is unsaved. In-app actions use `confirmAction` instead.
 */
export function useUnsavedWarning(unsaved: boolean) {
  useEffect(() => {
    if (!unsaved) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);
}
