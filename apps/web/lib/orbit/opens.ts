import type { ActionShow, ChatFile, ChatMessage } from "@tara/sdk";

import type { ChatPictureSource } from "@/stores/panel-store";

import { ORBIT_APPS, isApp, type AppId } from "@/lib/orbit/apps";
import { readShown } from "@/lib/spaces/table";

/** `open_app` on a picture of the chat: `picture`, `picture:2` or `picture:FILE_ID`. The picture is in the chat already, so it needs no card. */
export const asksPicture = ({ app, id }: ActionShow) => app === "images" && typeof id === "string" && /^picture(:|$)/.test(id);

/** The picture Tara was asked to open: a file she saved, or counted back from the newest one in the chat, whoever put it there. */
export function pictureAsked(id: string, messages: readonly ChatMessage[], src: (value: string) => string): ChatPictureSource | null {
  const all = messages.flatMap((message): { id?: string; source: ChatPictureSource }[] => [
    ...(message.images ?? []).map((image) => ({ source: { url: src(image) } })),
    ...(message.pictures ?? []).map((picture) => ({ id: picture.id, source: { space: picture.space, id: picture.id } })),
  ]);
  const which = id.slice("picture:".length);
  if (which && !/^\d{1,3}$/.test(which)) return all.find((one) => one.id === which)?.source ?? null;
  return all.at(-Math.max(1, Number(which || 1)))?.source ?? null;
}

/** `team-notes` is the team's note screen, not an Orbit app. */
export type OpenLink = { app: AppId | "team-notes"; id: string; title: string };

/** Asks the Images app carries out when it opens (draw this, place that). A link never sends one again: it would be made, and paid for, twice. */
const link = ({ app, id }: ActionShow & { app: OpenLink["app"] }): OpenLink => {
  if (app === "team-notes") return { app, id, title: "Team notes" };
  const design = app === "images" && id.startsWith("design:");
  const tables = app === "spaces" && id.startsWith("table:") ? readShown(id)?.files : undefined;
  if (tables) return { app, id, title: tables.map(({ name }) => name).join(" and ") };
  return { app, id: app === "images" && !design ? "" : id, title: design ? id.slice(7) : ORBIT_APPS[app].name };
};

/**
 * What to link to under one message of a reply. Each thing once, at the last message of the reply that touched it.
 * Artifacts have a card of their own.
 */
export function linksOf(message: ChatMessage, siblings: readonly ChatMessage[]): OpenLink[] {
  const of = (one: ChatMessage) => (one.opens ?? [])
    .filter((show): show is ActionShow & { app: OpenLink["app"] } => (isApp(show.app) || (show.app === "team-notes" && !!show.id)) && show.app !== "artifacts" && show.action !== "close" && !asksPicture(show) && typeof show.id === "string")
    .map(link);
  const same = (a: OpenLink, b: OpenLink) => a.app === b.app && a.id === b.id;
  const later = siblings.slice(siblings.indexOf(message) + 1).flatMap(of);
  return of(message).filter((one, at, all) => all.findIndex((other) => same(other, one)) === at && !later.some((other) => same(other, one)));
}

/**
 * The files a reply kept in Spaces, for the cards at its end. Tara also keeps rough ones to look at herself: when her last
 * words name some of the files, only those are shown. The same name kept twice is the newer one.
 */
export function filesOf(message: ChatMessage, siblings: readonly ChatMessage[]): ChatFile[] {
  if (siblings.findLast((other) => other.role === "assistant") !== message) return [];
  const all = [...new Map(siblings.flatMap((other) => other.files ?? []).map((file) => [`${file.space}/${file.name}`, file])).values()];
  const named = all.filter((file) => message.text.includes(file.name));
  return named.length ? named : all;
}
