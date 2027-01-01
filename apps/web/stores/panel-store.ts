import { hasUnsaved } from "@/lib/use-unsaved-warning";
import type { SentFile } from "@tara/ui/chat/thread-message";
import type { ActionShow } from "@tara/sdk";
import { create } from "zustand";

import { EMPTY_VIEW, isApp, parseView, type AppId, type OrbitView } from "@/lib/orbit/apps";
import { MAX_PICTURES, type Picture } from "@/lib/pictures";
import { TOOLS, type PenStep } from "@/lib/images/client";
import { readAsk, type AiAsk } from "@/lib/images/target";
import { readShown, type TableLook } from "@/lib/spaces/table";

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
  /** What the Images app was asked to show or do. `ai` is a tool Tara runs on the open picture (`edit_image`); `file` is a picture in a Space to open. */
  imageAsk: { prompt: string; at: number; file?: ChatPictureSource; steps?: PenStep[]; tool?: string; design?: string; ai?: AiAsk } | null;
  /** A page Tara started on a machine, for the Code app to show. Never saved. */
  preview: { sandboxId: string; port: number } | null;
  setPreview: (preview: { sandboxId: string; port: number } | null) => void;
  /** The subagents of a reply, shown over the open app; `agent` null is their list. Never saved. */
  watching: { chat: string; turn: string; agent: string | null } | null;
  watch: (watching: PanelState["watching"]) => void;
  /** A file that went with a message, shown over the open app as the subagents are. Never saved. */
  file: SentFile | null;
  showFile: (file: SentFile | null) => void;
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
  /** Switches to a session's view and waiting pictures; a new session starts empty. */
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
  /** The file a Space was opened for. `at` makes the same one open again. */
  spaceFile: { space: string; id: string; name: string; at: number; /** Other tables to compare it with. */ beside?: { id: string; name: string }[]; look?: TableLook } | null;
  showSpaceFile: (file: { space: string; id: string; name: string }) => void;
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
  /** Tara's action says to open this. A change of hers does not cover a narrow screen: the app is ready when Orbit is opened. Asked to open or close something, she does so there too. */
  reveal: (show: ActionShow, wide: boolean) => void;
  /** Opens Orbit on its home, as the phone's Apps button does. Open apps stay in the switcher. */
  browse: () => void;
  /** Ticks up whenever Home is pressed, on the rail or the phone: Orbit home shows its first page, not All apps. */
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

export const KEPT_KEY = "tara:v2:kept";
/** In the kept views, the session not started yet: a reload of it brings its apps back. */
export const NEW_SESSION = "new";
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

  /** Pictures put in a session's message box and not sent, while another session is shown (this visit only). */
  const waiting = new Map<string, Picture[]>();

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
      watching: null,
      file: null,
      watch: (watching) => set({ watching, file: null }),
      showFile: (file) => set({ file, watching: null }),
      changed: 0,
      unseen: false,
      said: null,
      say: (text) => set({ said: { text } }),
      init: (wide) => {
        const saved = quietly(() => JSON.parse(session()?.getItem(ATTACHED_KEY) ?? "[]") as Picture[]) ?? [];
        const attached = get().attached.length ? get().attached : saved;
        const { ready, session: current, tabs } = get();
        const { [NEW_SESSION]: started, ...kept } = get().kept;
        const before = !ready && !current && !tabs.length ? started : undefined;
        set({
          ...before,
          kept,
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
        // A new session starts on a clean home screen: what was open belongs to the conversation it came from, and is
        // there again on going back. Only what closing would lose stays, behind the home screen.
        const fresh = session ? EMPTY_VIEW : { ...EMPTY_VIEW, tabs: state.tabs.filter((app) => hasUnsaved(app) || (app === "gather" && state.call)) };
        set({
          ...((session && kept[session]) || fresh), session, kept, unseen: false, watching: null, file: null,
          ...(session ? {} : { imageAsk: null, secretAsk: null, preview: null, painting: null, screen: null }),
        });
        // Pictures waiting in the message box stay with the message they were meant for.
        // Before `init` there are none to move: the ones kept over a reload are read there.
        if (state.ready) {
          if (state.session) waiting.set(state.session, state.attached);
          setAttached((session && waiting.get(session)) || []);
        }
      },
      adopt: (session) => {
        if (!get().stashed) set({ session });
      },
      restore: (view) => set(viewOf(view)),
      launch: (app) => set((state) => ({
        active: app,
        watching: null, file: null,
        tabs: state.tabs.includes(app) ? state.tabs : [...state.tabs, app],
        unseen: app === "artifacts" ? false : state.unseen,
      })),
      home: () => set({ active: null, watching: null, file: null }),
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
      setSpace: (space) => set({ space, spaceFile: null }),
      spaceFile: null,
      showSpaceFile: ({ space, id, name }) => { get().launch("spaces"); set({ space, spaceFile: { space, id, name, at: Date.now() } }); },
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
          const shown = get().active === app;
          get().closeTab(app);
          // On a phone Orbit covers the chat they asked from.
          if (shown && !wide) set({ open: false });
          return;
        }
        // A change Tara made (no `open`) never takes the screen from someone who is looking at an app: the app is added
        // behind it and its list is refreshed, and the note, thread or file being read stays as it is.
        // A form Tara filled in for the person (a picture description, a secret) is what they asked for, so it opens.
        const asked = (app === "images" && (id?.startsWith("draw:") || id?.startsWith("edit:") || id?.startsWith("design:") || id?.startsWith("ai:") || id?.startsWith("steps:"))) || (app === "secrets" && id?.startsWith("new:"))
          // A page Tara started is what they asked to see, and nothing else tells them it is up.
          || (app === "code" && id?.startsWith("preview:"));
        if (!action && !asked && get().active !== null) {
          get().appChanged(app);
          return;
        }
        // Only opening: what was selected stays unless something else is named.
        if (id || !action) {
          if (app === "spaces" && id?.startsWith("table:")) {
            const shown = readShown(id);
            if (!shown) return;
            const [file, ...beside] = shown.files;
            set({ space: shown.space, spaceFile: { space: shown.space, ...file!, at: Date.now(), look: shown.look, ...(beside.length ? { beside } : {}) } });
          }
          else if (app === "spaces" && id && id.length <= 60) set({ space: id });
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
          else if (app === "images" && id?.startsWith("ai:") && id.length <= 4100) {
            const ai = readAsk(id.slice(3), TOOLS);
            if (ai) set({ imageAsk: { prompt: "", ai, at: Date.now() } });
          }
          else if (app === "images" && id?.startsWith("edit:") && id.length <= 270) {
            const [, tool = "prompt", ...rest] = id.split(":");
            set({ imageAsk: { prompt: rest.join(":"), tool, at: Date.now() } });
          }
          else if (app === "secrets" && id?.startsWith("new:") && id.length <= 90) {
            const [, name, kind] = id.split(":");
            set({ secretAsk: { name, kind: kind ?? "api_key" } });
          }
          // The calendar, the leaderboard, on-device AI and Gather's queue have no one thing to select; any other change that names nothing shows nothing.
          else if (!action && app !== "calendar" && app !== "leaderboard" && app !== "gather" && app !== "secrets" && app !== "markets" && app !== "projects" && app !== "tipitaka" && app !== "local-ai" && app !== "images") return;
        }
        get().launch(app);
        if (wide || action === "open") set({ open: true });
      },
      reset: () => {
        setAttached([]);
        waiting.clear();
        set({ stashed: null, ...EMPTY_VIEW, session: null, kept: {}, library: [], call: null, secretAsk: null, imageAsk: null, preview: null, watching: null, file: null, painting: null, unseen: false });
      },
      browse: () => {
        set((state) => ({ open: true, active: null, homeTick: state.homeTick + 1 }));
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
