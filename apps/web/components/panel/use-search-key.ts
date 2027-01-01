import { useEffect, type RefObject } from "react";

/** Typing this anywhere but a text box opens search. ⌘K is the workspace's own search. */
export const SEARCH_KEY = "/";

const typingSomewhere = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));

export const isSearchKey = (event: KeyboardEvent) =>
  event.key === SEARCH_KEY && !event.metaKey && !event.ctrlKey && !event.altKey && !typingSomewhere(event.target);

/** Puts the keyboard in a search field that is on the screen. */
export function useSearchKey(input: RefObject<HTMLInputElement | null>) {
  useEffect(() => {
    const focus = (event: KeyboardEvent) => {
      // Out of sight: the other place's Orbit (Personal or the team) is the one shown.
      if (!isSearchKey(event) || !input.current?.offsetParent) return;
      event.preventDefault();
      input.current.focus();
    };
    window.addEventListener("keydown", focus);
    return () => window.removeEventListener("keydown", focus);
  }, [input]);
}
