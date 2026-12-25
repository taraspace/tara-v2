import type { TeamBrain } from "@tara/sdk";

import type { MapEdge, MapNode } from "@/components/brain/force-map";

/** One each, from the app colours; the name beside it says who, so colour is never the only sign. */
const PEOPLE = ["spaces", "artifacts", "messages", "notes", "paint", "leaderboard", "gather", "calendar", "lsi", "shop"].map((app) => `--orbit-${app}-from`);

/** A team's Brain as the map draws it: people, the sessions each has, and the notes those touched. */
export function teamWorld(brain: TeamBrain): { nodes: MapNode[]; edges: MapEdge[] } {
  const colour = new Map(brain.people.map((person, index) => [person.id, PEOPLE[index % PEOPLE.length]!]));
  // Every name at once is unreadable in a busy team; pointing at one still shows it.
  const few = brain.sessions.length <= 15;
  const nodes: MapNode[] = [
    ...brain.people.map((person): MapNode => ({ id: person.id, kind: "person", label: person.name, r: 15, calls: 0, color: colour.get(person.id), named: true })),
    ...brain.sessions.map((session): MapNode => ({ id: session.id, kind: "session", label: session.title, r: 7, calls: 0, color: colour.get(session.who) ?? "--muted-foreground", named: few, busy: session.working })),
    // The shared one is nobody's, so it has the accent and a line to no one.
    ...brain.fellows.map((fellow): MapNode => ({ id: fellow.id, kind: "fellow", label: fellow.name, r: 13, calls: 0, color: (fellow.who && colour.get(fellow.who)) || "--accent", named: true, busy: fellow.working })),
    ...brain.notes.map((note): MapNode => ({ id: note.id, kind: "note", label: note.title, r: 6, calls: 0, color: "--foreground", named: brain.notes.length <= 15 })),
  ];
  const there = new Set(nodes.map((node) => node.id));
  const edges = [...brain.sessions, ...brain.fellows].flatMap((session): MapEdge[] => [
    ...(session.who && there.has(session.who) ? [{ source: session.who, target: session.id, n: 3, length: 90, color: colour.get(session.who) }] : []),
    ...session.touched.filter((note) => there.has(note)).map((note) => ({ source: session.id, target: note, n: 1, length: 90, color: "--muted-foreground" })),
  ]);
  return { nodes, edges };
}
