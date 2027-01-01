/** Moves between chats without asking the web server for a page: both chat pages are the same screen (`ChatScreen`). */
import type { MouseEvent } from "react";

type Router = { push: (to: string) => void };

/** The chat an address shows, or null for the new-chat screen. */
export const chatInPath = (pathname: string) => /^\/chat\/([^/]+)/.exec(pathname)?.[1] ?? null;
const onChat = (pathname: string) => pathname === "/chat" || chatInPath(pathname) !== null;

/** `to` is `/chat` or `/chat/{id}`. From another part of the app the router has to bring the chat screen first. */
export function goToChat(to: string, router: Router) {
  if (!onChat(window.location.pathname)) return router.push(to);
  if (window.location.pathname === to) return;
  // Next's own pushState: what reads the address with `usePathname` follows, and Back works. It copies what it needs
  // into the state only when given none of ours.
  window.history.pushState(null, "", to);
}

/** For a link: a plain click goes the quick way; a new tab, a new window and a download stay the browser's. */
export function chatLinkClick(event: MouseEvent<HTMLAnchorElement>, router: Router) {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  goToChat(new URL(event.currentTarget.href).pathname, router);
}
