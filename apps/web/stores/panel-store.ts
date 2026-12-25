import type { ActionShow } from "@tara/sdk";
import { create } from "zustand";

import { EMPTY_VIEW, isApp, parseView, type AppId, type OrbitView } from "@/lib/orbit/apps";
import { isHostedApp } from "@/lib/orbit/hosted";
import { MAX_PICTURES, type Picture } from "@/lib/pictures";
import type { PenStep } from "@/lib/images/client";

export type { AppId };

type Storage = Pick<globalThis.Storage, "getItem" | "setItem" | "removeItem">;

const OPEN_KEY = "tara:v2:panel";
/** Set once the person has opened Orbit to browse; until then a new chat on a phone points to it. */
export const SEEN_KEY = "tara:v2:orbit-seen";
/** Session storage, so pictures survive the trip to Google and back, and go when the tab does. */
const ATTACHED_KEY = "tara:v2:attached";

/** A picture in the chat: its bytes when the chat has them already, else where they are read from. */
export type ChatPictureSource = { blob: Blob } | { url: string } | { space: string; id: string };

/** `tabs`, `active`, `artifact`, `space`, `thread`, `item` and `note` are the view of the session being looked at. */
/** An app's note about what is open, sent with the next message while that app is the one shown. */
export type ScreenNote = { app: AppId; note: string; label: string };

export type PanelState = OrbitView & {
  open: boolean;
  /** Whether `open` has been read from what was saved. Until then Orbit only holds its place. */
  ready: boolean;
  /** Null is a session not started yet. */
  session: string | null;
  /** The views of sessions seen on this visit. */
  kept: Record<string, OrbitView | undefined>;
  /** Pictures going with the next message. */
  attached: Picture[];
  /** Pictures added on this visit. */
  library: Picture[];
  /** The code of a call Tara started or found, offered in Gather. */
  call: string | null;
  /** A secret Tara asked the person to paste: the vault's form opens filled in. Never saved. */
  secretAsk: { name: string; kind: string } | null;
  /** A description Tara put in the Images app (`draw_image`); nothing is made until the person presses Make. `file` is a picture in a Space to open. */
  imageAsk: { prompt: string; at: number; file?: ChatPictureSource; steps?: PenStep[]; tool?: string; design?: string; place?: { x: number; y: number; width: number; height: number } } | null;
  /** A page Tara started on a machine, for the Code app to show. Never saved. */
  preview: { sandboxId: string; port: number } | null;
  setPreview: (preview: { sandboxId: string; port: number } | null) => void;
  /** Where a hosted app is pointed when a URL names a path (`/inswarmgen/...`). Not part of a session's view. */
  hostedPath: string;
  setHostedPath: (app: AppId, path: string) => void;
  /** What is on the paint canvas, kept while the panel is shut. */
  painting: string | null;
  /** Goes up when artifacts, Spaces, messages, the calendar or reviews changed, so lists are read again. */
  changed: number;
  /** Artifacts changed and have not been looked at: shown as a dot. */
  unseen: boolean;
  /** Text an app put into the message box. A new object each time, so the same words twice still arrive. */
  said: { text: string } | null;
  say: (text: string) => void;
  /** Opens by default on a wide screen unless it was shut there; a small screen starts shut. */
  init: (wide: boolean) => void;
  /** Only a wide screen's choice is remembered: on a small one the panel covers the chat. */
  setOpen: (open: boolean, wide: boolean) => void;
  /** Switches to a session's view; a new session starts empty. */
  enter: (session: string | null) => void;
  /** The new session got its id: what is open is now its. */
  adopt: (session: string | null) => void;
  restore: (view: OrbitView) => void;
  launch: (app: AppId) => void;
  home: () => void;
  closeTab: (app: AppId) => void;
  /** Shuts every open app at once; the home screen is shown. */
  closeAll: () => void;
  /** False when the message already has as many as it can. */
  attach: (picture: Picture) => boolean;
  detach: (id: string) => void;
  setAttached: (pictures: Picture[]) => void;
  keep: (picture: Picture) => void;
  drop: (id: string) => void;
  paintOn: (url: string) => void;
  setPainting: (url: string | null) => void;
  setArtifact: (id: string | null) => void;
  /** Opens the artifacts app on one of them. */
  showArtifact: (id: string) => void;
  /** Opens a picture tapped in the chat (one Tara saved, or one the person sent) in the Images app. */
  showPicture: (picture: ChatPictureSource) => void;
  /** Tara made or changed one: its tab appears without taking over what is shown. */
  artifactsChanged: () => void;
  setSpace: (slug: string | null) => void;
  /** Tara made or changed one: its tab appears without taking over what is shown. */
  spacesChanged: () => void;
  setThread: (id: string | null) => void;
  /** Tara wrote or filed something: the tab appears without taking over what is shown. */
  messagesChanged: () => void;
  setItem: (item: string | null) => void;
  setNote: (id: string | null) => void;
  setCall: (code: string | null) => void;
  setSecretAsk: (ask: { name: string; kind: string } | null) => void;
  setImageAsk: (ask: { prompt: string; at: number; tool?: string } | null) => void;
  /** Set by the Images editor while a live design is open: what Tara should see with the next message (never saved). */
  designLive: (() => Promise<{ picture: Picture | null; note: string }>) | null;
  setDesignLive: (live: (() => Promise<{ picture: Picture | null; note: string }>) | null) => void;
  /** What the shown app has open: the note that goes with the next message, and its short name for the person (never saved). */
  screen: ScreenNote | null;
  setScreen: (screen: ScreenNote | null) => void;
  /** Tara changed something in this app: its tab appears without taking over what is shown. */
  appChanged: (app: AppId) => void;
  /** Tara's action says to open this. A narrow screen is not covered: the app is ready when Orbit is opened. */
  reveal: (show: ActionShow, wide: boolean) => void;
  /** Ticks up whenever something asks Orbit home to show the All apps grid (chat Orbit button, rail home). */
  allTick: number;
  openAll: () => void;
  /** Set when Orbit is opened to browse, so a home screen drawn fresh starts on All apps. */
  startAll: boolean;
  /** Opens Orbit on its All apps grid, as the phone's Apps button does. Open apps stay in the switcher. */
  browse: () => void;
  /** Ticks up whenever the rail's Home button is pressed: Orbit home shows its Dock (For you), not All apps. */
  homeTick: number;
  goHome: () => void;
  /** The person's own apps and pictures, put aside while they are in a team. While set, nothing here changes them. */
  stashed: { view: OrbitView; session: string | null; attached: Picture[] } | null;
  stash: () => void;
  unstash: () => void;
  /** Forgets everything made here, on sign-out. */
  reset: () => void;
};

export const viewOf = ({ tabs, active, artifact, space, thread, item, note }: OrbitView): OrbitView => ({ tabs, active, artifact, space, thread, item, note });

const KEPT_KEY = "tara:v2:kept";
const MAX_KEPT = 20;

/** Views this browser held, so a reload restores them before the server answers. */
function loadKept(session: () => Storage | undefined): Record<string, OrbitView | undefined> {
  try {
    const saved = JSON.parse(session()?.getItem(KEPT_KEY) ?? "{}") as Record<string, unknown>;
    const entries = Object.entries(saved).slice(-MAX_KEPT);
    return Object.fromEntries(entries.map(([id, view]) => [id, parseView(view)]));
  } catch {
    return {};
  }
}

export function createPanelStore(local: () => Storage | undefined, session: () => Storage | undefined) {
  const quietly = <T>(read: () => T): T | undefined => {
    try {
      return read();
    } catch {
      return undefined;
    }
  };

  return create<PanelState>()((set, get) => {
    const setAttached = (attached: Picture[]) => {
      set({ attached });
      // A full store only means the pictures will not survive a reload.
      quietly(() => (attached.length ? session()?.setItem(ATTACHED_KEY, JSON.stringify(attached)) : session()?.removeItem(ATTACHED_KEY)));
    };

    return {
      ...EMPTY_VIEW,
      open: false,
      ready: false,
      allTick: 0,
      startAll: false,
      homeTick: 0,
      session: null,
      kept: loadKept(session),
      attached: [],
      library: [],
      call: null,
      secretAsk: null,
      imageAsk: null,
      designLive: null,
      setDesignLive: (designLive) => set({ designLive }),
      screen: null,
      setScreen: (screen) => set({ screen }),
      painting: null,
      preview: null,
      setPreview: (preview) => set({ preview }),
      hostedPath: "",
      setHostedPath: (app, path) => {
        if (isHostedApp(app)) set({ hostedPath: path.replace(/^\/+/, "").slice(0, 300) });
      },
      changed: 0,
      unseen: false,
      said: null,
      say: (text) => set({ said: { text } }),
      init: (wide) => {
        const saved = quietly(() => JSON.parse(session()?.getItem(ATTACHED_KEY) ?? "[]") as Picture[]) ?? [];
        const attached = get().attached.length ? get().attached : saved;
        set({
          ready: true,
          open: wide && quietly(() => local()?.getItem(OPEN_KEY)) !== "shut",
          attached,
          library: [...get().library, ...attached.filter((picture) => !get().library.some((other) => other.id === picture.id))],
        });
      },
      setOpen: (open, wide) => {
        set({ open, unseen: open && get().active === "artifacts" ? false : get().unseen });
        if (wide) quietly(() => local()?.setItem(OPEN_KEY, open ? "open" : "shut"));
      },
      stashed: null,
      stash: () => {
        const state = get();
        if (state.stashed) return;
        const stashed = { view: viewOf(state), session: state.session, attached: state.attached };
        setAttached([]);
        set({ stashed, session: null, kept: state.session ? { ...state.kept, [state.session]: stashed.view } : state.kept });
      },
      unstash: () => {
        const { stashed } = get();
        if (!stashed) return;
        setAttached(stashed.attached);
        // Exactly what was open. The session is left unset, so the new one there does not clear what was looked at.
        set({ ...stashed.view, session: null, stashed: null });
      },
      enter: (session) => {
        const state = get();
        if (state.stashed || state.session === session) return;
        const kept = state.session ? { ...state.kept, [state.session]: viewOf(state) } : state.kept;
        // A new session keeps the apps that are open, as a new chat is not a new desktop, but not what was being looked
        // at: that belongs to the conversation it came from.
        // On a phone the open app would fill the screen, so a new chat starts Orbit on its home screen instead.
        const fresh = session ? EMPTY_VIEW : { ...EMPTY_VIEW, tabs: state.tabs, active: typeof window === "undefined" || isWide() ? state.active : null };
        set({ ...((session && kept[session]) || fresh), session, kept, unseen: false });
      },
      adopt: (session) => {
        if (!get().stashed) set({ session });
      },
      restore: (view) => set(viewOf(view)),
      launch: (app) => set((state) => ({
        active: app,
        tabs: state.tabs.includes(app) ? state.tabs : [...state.tabs, app],
        unseen: app === "artifacts" ? false : state.unseen,
        // Opening a hosted app from the launcher starts at its root; a URL that names a path sets it right after.
        hostedPath: isHostedApp(app) && state.active !== app ? "" : state.hostedPath,
      })),
      home: () => set({ active: null }),
      closeTab: (app) => {
        const tabs = get().tabs.filter((other) => other !== app);
        set({ tabs, active: get().active === app ? (tabs.at(-1) ?? null) : get().active });
      },
      closeAll: () => set({ tabs: [], active: null }),
      attach: (picture) => {
        const { attached } = get();
        if (attached.some((other) => other.id === picture.id)) return true;
        if (attached.length >= MAX_PICTURES) return false;
        setAttached([...attached, picture]);
        return true;
      },
      detach: (id) => setAttached(get().attached.filter((picture) => picture.id !== id)),
      setAttached,
      keep: (picture) => set({ library: [picture, ...get().library.filter((other) => other.id !== picture.id)] }),
      drop: (id) => {
        set({ library: get().library.filter((picture) => picture.id !== id) });
        get().detach(id);
      },
      paintOn: (url) => {
        set({ painting: url });
        get().launch("paint");
      },
      setPainting: (painting) => set({ painting }),
      setArtifact: (artifact) => set({ artifact }),
      showArtifact: (artifact) => {
        set({ artifact });
        get().launch("artifacts");
      },
      showPicture: (file) => {
        set({ imageAsk: { prompt: "", file, at: Date.now() } });
        get().launch("images");
      },
      artifactsChanged: () => {
        const { tabs, active, open, changed } = get();
        set({
          changed: changed + 1,
          tabs: tabs.includes("artifacts") ? tabs : [...tabs, "artifacts"],
          unseen: !(open && active === "artifacts"),
        });
      },
      setSpace: (space) => set({ space }),
      spacesChanged: () => {
        const { tabs, changed } = get();
        set({ changed: changed + 1, tabs: tabs.includes("spaces") ? tabs : [...tabs, "spaces"] });
      },
      setThread: (thread) => set({ thread }),
      messagesChanged: () => {
        const { tabs, changed } = get();
        set({ changed: changed + 1, tabs: tabs.includes("messages") ? tabs : [...tabs, "messages"] });
      },
      setItem: (item) => set({ item }),
      setNote: (note) => set({ note }),
      setCall: (call) => set({ call }),
      setSecretAsk: (secretAsk) => set({ secretAsk }),
      setImageAsk: (imageAsk) => set({ imageAsk }),
      appChanged: (app) => {
        const { tabs, changed } = get();
        set({ changed: changed + 1, tabs: tabs.includes(app) ? tabs : [...tabs, app] });
      },
      reveal: ({ app, id, action }, wide) => {
        // Anything else is from a newer server.
        if (!isApp(app)) return;
        if (action === "close") {
          get().closeTab(app);
          return;
        }
        // A change Tara made (no `open`) never takes the screen from someone who is looking at an app: the app is added
        // behind it and its list is refreshed, and the note, thread or file being read stays as it is.
        // A form Tara filled in for the person (a picture description, a secret) is what they asked for, so it opens.
        const asked = (app === "images" && (id?.startsWith("draw:") || id?.startsWith("edit:") || id?.startsWith("design:") || id?.startsWith("place:") || id?.startsWith("steps:"))) || (app === "secrets" && id?.startsWith("new:"));
        if (!action && !asked && get().active !== null) {
          get().appChanged(app);
          return;
        }
        // Only opening: what was selected stays unless something else is named.
        if (id || !action) {
          if (app === "spaces" && id && id.length <= 60) set({ space: id });
          else if (app === "messages" && id && id.length <= 36) set({ thread: id });
          // After a change, no id is the person's own reviews, or the list of notes.
          else if (app === "reviews" && id.length <= 120) set({ item: id });
          else if (app === "notes" && id.length <= 36) set({ note: id || null });
          else if (app === "artifacts" && id && id.length <= 64) set({ artifact: id });
          else if (app === "gather" && id?.length === 11) set({ call: id });
          else if (app === "code" && id?.startsWith("preview:")) {
            const [, sandboxId, port] = id.split(":");
            if (sandboxId && sandboxId.length <= 40 && Number(port) >= 1 && Number(port) <= 65535) set({ preview: { sandboxId, port: Number(port) } });
          }
          else if (app === "images" && id?.startsWith("draw:") && id.length <= 310) set({ imageAsk: { prompt: id.slice(5), at: Date.now() } });
          else if (app === "images" && id?.startsWith("design:") && id.length <= 70) set({ imageAsk: { prompt: "", design: id.slice(7), at: Date.now() } });
          else if (app === "images" && id?.startsWith("steps:") && id.length <= 4100) {
            // Tara turns the editor's own dials (`adjust_picture`); the core has already checked every step.
            try {
              const steps: unknown = JSON.parse(id.slice(6));
              if (Array.isArray(steps) && steps.length) set({ imageAsk: { prompt: "", steps: steps as PenStep[], at: Date.now() } });
            } catch { /* cut short on the way: nothing to do */ }
          }
          else if (app === "images" && id?.startsWith("place:") && id.length <= 360) {
            const [, box = "", ...rest] = id.split(":");
            const [x, y, width, height] = box.split(",").map(Number);
            if ([x, y, width, height].every(Number.isFinite)) set({ imageAsk: { prompt: rest.join(":"), place: { x, y, width, height }, at: Date.now() } });
          }
          else if (app === "images" && id?.startsWith("edit:") && id.length <= 270) {
            const [, tool = "prompt", ...rest] = id.split(":");
            set({ imageAsk: { prompt: rest.join(":"), tool, at: Date.now() } });
          }
          else if (app === "secrets" && id?.startsWith("new:") && id.length <= 90) {
            const [, name, kind] = id.split(":");
            set({ secretAsk: { name, kind: kind ?? "api_key" } });
          }
          // The calendar, the leaderboard, the arcade, on-device AI and Gather's queue have no one thing to select; any other change that names nothing shows nothing.
          else if (!action && app !== "calendar" && app !== "leaderboard" && app !== "gather" && app !== "secrets" && app !== "markets" && app !== "projects" && app !== "tipitaka" && app !== "arcade" && app !== "local-ai" && app !== "images") return;
        }
        get().launch(app);
        if (wide) set({ open: true });
      },
      reset: () => {
        setAttached([]);
        set({ stashed: null, ...EMPTY_VIEW, session: null, kept: {}, library: [], call: null, secretAsk: null, imageAsk: null, preview: null, painting: null, hostedPath: "", unseen: false });
      },
      openAll: () => set((state) => ({ allTick: state.allTick + 1 })),
      browse: () => {
        set((state) => ({ open: true, active: null, startAll: true, allTick: state.allTick + 1 }));
        quietly(() => local()?.setItem(SEEN_KEY, "yes"));
      },
      goHome: () => set((state) => ({ homeTick: state.homeTick + 1 })),
    };
  });
}

export const usePanelStore = createPanelStore(
  () => (typeof window === "undefined" ? undefined : window.localStorage),
  () => (typeof window === "undefined" ? undefined : window.sessionStorage),
);

/** Matches the `lg` breakpoint, below which the panel covers the chat. */
export const isWide = () => window.matchMedia("(min-width: 1024px)").matches;
