import type { ActionShow, ChatMessage } from "@tara/sdk";

import { ORBIT_APPS, isApp, type AppId } from "@/lib/orbit/apps";

/** `team-notes` is the team's note screen, not an Orbit app. */
export type OpenLink = { app: AppId | "team-notes"; id: string; title: string };

/** Asks the Images app carries out when it opens (draw this, place that). A link never sends one again: it would be made, and paid for, twice. */
const link = ({ app, id }: ActionShow & { app: OpenLink["app"] }): OpenLink => {
  if (app === "team-notes") return { app, id, title: "Team notes" };
  const design = app === "images" && id.startsWith("design:");
  return { app, id: app === "images" && !design ? "" : id, title: design ? id.slice(7) : ORBIT_APPS[app].name };
};

/**
 * What to link to under one message of a reply. Each thing once, at the last message of the reply that touched it.
 * Artifacts have a card of their own.
 */
export function linksOf(message: ChatMessage, siblings: readonly ChatMessage[]): OpenLink[] {
  const of = (one: ChatMessage) => (one.opens ?? [])
    .filter((show): show is ActionShow & { app: OpenLink["app"] } => (isApp(show.app) || (show.app === "team-notes" && !!show.id)) && show.app !== "artifacts" && show.action !== "close" && typeof show.id === "string")
    .map(link);
  const same = (a: OpenLink, b: OpenLink) => a.app === b.app && a.id === b.id;
  const later = siblings.slice(siblings.indexOf(message) + 1).flatMap(of);
  return of(message).filter((one, at, all) => all.findIndex((other) => same(other, one)) === at && !later.some((other) => same(other, one)));
}
