/** Which place the person is in (Personal, or one of their teams), their teams and what is waiting for them. */
import type { TaraTeams, TeamControls, TeamRef, TeamsList } from "@tara/sdk";
import { create } from "zustand";

import type { AppId } from "@/lib/orbit/apps";
import { teamsClient } from "@/lib/teams/client";

type Storage = Pick<globalThis.Storage, "getItem" | "setItem" | "removeItem">;

/** What is being written in a team note and is not saved yet. `base` is the version it was started from (0: a new note). */
export type NoteDraft = { title: string; markdown: string; base: number; key: string };

const PLACE_KEY = "tara:v2:place";

export type TeamState = {
  /** Teams are open to this person. While false the website shows nothing about them. */
  open: boolean;
  loaded: boolean;
  teams: TeamsList["teams"];
  closed: TeamRef[];
  waiting: TeamsList["waiting"];
  /** The team the person is in; null is Personal. */
  place: TeamRef | null;
  /** Goes up when the person is taken to another place (not by opening a chat), so the screen starts a new session. */
  left: number;
  /** What the team in `place` may use; null until read. */
  controls: TeamControls | null;
  /** Goes up when something of a team may have changed, so screens read again. */
  changed: number;
  /** The team's apps that are open in Orbit, and the one shown; null shows Orbit's home. */
  tabs: AppId[];
  active: AppId | null;
  /** The note being looked at; null shows the list and "new" one not saved yet. */
  note: string | null;
  /** The window asked for from the sidebar; it works in Personal and in a team. */
  dialog: "waiting" | "new" | null;
  openDialog: (dialog: "waiting" | "new" | null) => void;
  /** By team and note, so writing survives a look at another screen or place. */
  drafts: Record<string, NoteDraft | undefined>;
  start: (user: string | null) => void;
  load: () => Promise<void>;
  /** The person picks a place. */
  go: (team: TeamRef | null) => void;
  /** The chat being looked at belongs here, so the person is moved there. */
  follow: (team: TeamRef | string | null) => void;
  /** Something live: read the list again and tell the screens. */
  ping: () => Promise<void>;
  readControls: () => Promise<void>;
  setControls: (controls: TeamControls) => void;
  launch: (app: AppId) => void;
  home: () => void;
  closeTab: (app: AppId) => void;
  closeAll: () => void;
  showNote: (note: string | null) => void;
  setDraft: (key: string, draft: NoteDraft | null) => void;
};

/** A team opens on its Brain. */
const FIRST: { tabs: AppId[]; active: AppId | null } = { tabs: ["brain"], active: "brain" };

export const draftKey = (team: string, note: string) => `${team}:${note}`;

/** The team to be in after reading the list: the same one while the person is still in it, else Personal. */
export function placeAfter(place: TeamRef | null, list: TeamsList): TeamRef | null {
  if (!place || !list.open) return null;
  const found = list.teams.find((team) => team.id === place.id);
  return found ? { id: found.id, name: found.name, colour: found.colour } : null;
}

export function createTeamStore(api: Pick<TaraTeams, "list" | "controls">, storage: () => Storage | undefined) {
  let user: string | null = null;
  // Only the latest answer counts: an older one landing late must not undo it.
  let reading = 0;

  const remember = (place: TeamRef | null) => {
    try {
      if (!user) return;
      if (place) storage()?.setItem(`${PLACE_KEY}:${user}`, JSON.stringify(place));
      else storage()?.removeItem(`${PLACE_KEY}:${user}`);
    } catch { /* private mode: this visit only */ }
  };
  const remembered = (): TeamRef | null => {
    try {
      const saved = JSON.parse(storage()?.getItem(`${PLACE_KEY}:${user}`) ?? "null") as Partial<TeamRef> | null;
      return saved && typeof saved.id === "string" && typeof saved.name === "string" && typeof saved.colour === "string" ? { id: saved.id, name: saved.name, colour: saved.colour } : null;
    } catch {
      return null;
    }
  };

  return create<TeamState>()((set, get) => {
    /** `leave`: the person is taken there, so what is on screen is left for a new session. */
    const move = (place: TeamRef | null, leave: boolean) => {
      const before = get().place;
      if (before?.id === place?.id) {
        if (place && (before?.name !== place.name || before.colour !== place.colour)) set({ place });
      } else {
        set({ place, controls: null, ...FIRST, note: null, left: get().left + (leave ? 1 : 0) });
        if (place) void get().readControls();
      }
      remember(place);
    };
    const empty = { open: false, loaded: false, teams: [], closed: [], waiting: [], place: null, controls: null, ...FIRST, note: null, dialog: null, drafts: {} };

    return {
      ...empty,
      left: 0,
      changed: 0,
      start: (next) => {
        if (next === user) return;
        user = next;
        reading += 1;
        set(empty);
        if (!user) return;
        const place = remembered();
        if (place) {
          set({ open: true, place });
          void get().readControls();
        }
        void get().load();
      },
      load: async () => {
        if (!user) return;
        const mine = ++reading;
        let list: TeamsList;
        try {
          list = await api.list();
        } catch {
          // Never read: Personal, keeping what was remembered for next time.
          if (mine === reading && !get().loaded) set({ open: false, place: null });
          return;
        }
        if (mine !== reading) return;
        const { place, loaded } = get();
        set({ open: list.open, loaded: true, teams: list.open ? list.teams : [], closed: list.open ? (list.closed ?? []) : [], waiting: list.open ? list.waiting : [] });
        // Taken away while being looked at: a new session. On the first read the page's own chat decides.
        move(placeAfter(place, list), loaded);
      },
      go: (team) => move(team ? { id: team.id, name: team.name, colour: team.colour } : null, true),
      follow: (team) => {
        if (!get().open) return;
        if (team === null) return move(null, false);
        const id = typeof team === "string" ? team : team.id;
        const found = get().teams.find((other) => other.id === id) ?? (typeof team === "string" || get().loaded ? undefined : team);
        if (found) move({ id: found.id, name: found.name, colour: found.colour }, false);
      },
      ping: async () => {
        set({ changed: get().changed + 1 });
        await Promise.all([get().load(), get().readControls()]);
      },
      readControls: async () => {
        const id = get().place?.id;
        if (!id) return;
        try {
          const controls = await api.controls(id);
          if (get().place?.id === id) set({ controls });
        } catch {
          // The core enforces them anyway.
        }
      },
      setControls: (controls) => set({ controls }),
      openDialog: (dialog) => set({ dialog }),
      launch: (app) => set({ active: app, tabs: get().tabs.includes(app) ? get().tabs : [...get().tabs, app] }),
      home: () => set({ active: null }),
      closeTab: (app) => {
        const tabs = get().tabs.filter((other) => other !== app);
        set({ tabs, active: get().active === app ? (tabs.at(-1) ?? null) : get().active });
      },
      closeAll: () => set({ tabs: [], active: null }),
      showNote: (note) => {
        set({ note });
        get().launch("notes");
      },
      setDraft: (key, draft) => set({ drafts: { ...get().drafts, [key]: draft ?? undefined } }),
    };
  });
}

export const useTeamStore = createTeamStore(teamsClient, () => (typeof window === "undefined" ? undefined : window.localStorage));
