/** What an Orbit app is, and what a session remembers about the ones it has open. */
import { GraduationCap, Cpu, Eye, Network, Languages, FlaskConical, Gamepad2, ScanSearch, AtSign, Bot, Cable, AudioWaveform, Backpack, Blocks, Brush, CalendarDays, Clapperboard, Code2, Database, FolderKanban, KeyRound, GitBranch, HandCoins, Images, DoorOpen, LifeBuoy, LineChart, Mail, Megaphone, NotebookPen, PackageOpen, Radio, Server, Settings, Sparkles, ScrollText, SquareTerminal, Star, Store, Trophy, UserPlus, Users, Wallet, type LucideIcon } from "lucide-react";

export type AppId = "artifacts" | "messages" | "calendar" | "reviews" | "leaderboard" | "spaces" | "gather" | "bag" | "shop" | "paint" | "pictures" | "notes" | "linux" | "settings" | "noise"
  | "servers" | "deployments" | "support" | "announcements" | "storage" | "databases" | "runners" | "email" | "recs" | "connectors" | "models" | "code" | "editor" | "secrets" | "markets" | "brain" | "projects" | "distributor" | "live" | "audit" | "nexteditor" | "arcade" | "local-ai" | "argus" | "lsi" | "interpreter" | "inswarmgen" | "images" | "video" | "skills" | "unslop" | "ads" | "tipitaka" | "team-people" | "team-credit";

export type OrbitApp = {
  name: string;
  note: string;
  icon: LucideIcon;
  /** Signed out it only shows the way to sign in. */
  needsAccount: boolean;
  /** Where it sits in All apps. */
  group: AppGroup;
};

/** All apps, in the order its groups are shown. */
export const APP_GROUPS = [["everyday", "Everyday"], ["people", "People"], ["cloud", "Cloud"], ["tara", "Tara"], ["more", "More"]] as const;
export type AppGroup = (typeof APP_GROUPS)[number][0];

/** What the Dock holds until the person pins their own. */
export const DEFAULT_DOCK: readonly AppId[] = ["notes", "calendar", "artifacts", "messages", "spaces", "pictures"];
/** The most a Dock holds, so it never becomes the wall of icons it replaces. */
export const DOCK_MAX = 12;

export const ORBIT_APPS: Record<AppId, OrbitApp> = {
  artifacts: { name: "Artifacts", note: "Small apps Tara makes for you", icon: Blocks, needsAccount: true, group: "everyday" },
  messages: { name: "Messages", note: "Write to other members", icon: Mail, needsAccount: true, group: "people" },
  calendar: { name: "Calendar", note: "Events, invitations and tasks", icon: CalendarDays, needsAccount: true, group: "everyday" },
  reviews: { name: "Reviews", note: "What members think of places and things", icon: Star, needsAccount: true, group: "people" },
  leaderboard: { name: "Leaderboard", note: "Who does the most, and your own place", icon: Trophy, needsAccount: true, group: "people" },
  spaces: { name: "Spaces", note: "Places to hold things and share them", icon: DoorOpen, needsAccount: false, group: "people" },
  live: { name: "Live", note: "Stream from your phone or screen, and replay", icon: Radio, needsAccount: true, group: "people" },
  gather: { name: "Gather", note: "Meet people on a call", icon: Users, needsAccount: true, group: "people" },
  bag: { name: "Bag", note: "Your credit and what you saved", icon: Backpack, needsAccount: true, group: "everyday" },
  shop: { name: "Shop", note: "Buy and sell for Tarapoints", icon: Store, needsAccount: false, group: "more" },
  images: { name: "Images", note: "Make a picture from words, look at it, and keep it in your Spaces", icon: Sparkles, needsAccount: true, group: "everyday" },
  pictures: { name: "Pictures", note: "Upload and ask about them", icon: Images, needsAccount: false, group: "everyday" },
  paint: { name: "Paint", note: "Draw, or mark up a photo", icon: Brush, needsAccount: false, group: "everyday" },
  notes: { name: "Notes", note: "Jot things down, and read reports from Tara", icon: NotebookPen, needsAccount: false, group: "everyday" },
  linux: { name: "Unkernel Linux", note: "A Linux shell in your browser", icon: SquareTerminal, needsAccount: false, group: "more" },
  argus: { name: "ARGUS", note: "Watch places with pictures: what is seen, and alerts to review", icon: Eye, needsAccount: true, group: "more" },
  ads: { name: "Tara Ads", note: "Run ads from your credit, or earn when ads show on your work", icon: Megaphone, needsAccount: true, group: "everyday" },
  unslop: { name: "Unslop", note: "Short vertical videos, rated by a model, in a feed ranked for you", icon: Clapperboard, needsAccount: true, group: "everyday" },
  interpreter: { name: "Interpreter", note: "Record or type Thai, English or Burmese: exact words, translation and who spoke", icon: Languages, needsAccount: true, group: "everyday" },
  lsi: { name: "LSI research", note: "A public library of research findings, and questions waiting for answers", icon: FlaskConical, needsAccount: true, group: "more" },
  // A hosted app: its own stack and its own sign-in, shown in a sandboxed frame (`lib/orbit/hosted.ts`). Viewable signed out.
  inswarmgen: { name: "Swarm", note: "A live feed of interfaces people make, made personal to you", icon: Clapperboard, needsAccount: false, group: "people" },
  arcade: { name: "RingOS Arcade", note: "Small games to play free, in your browser", icon: Gamepad2, needsAccount: false, group: "more" },
  "local-ai": { name: "On-device AI", note: "A small AI that runs on your own graphics card, private and free", icon: Cpu, needsAccount: false, group: "more" },
  noise: { name: "Noise classifier", note: "Hear what is around you, on this device", icon: AudioWaveform, needsAccount: false, group: "more" },
  settings: { name: "Settings", note: "Icons, text size and layout", icon: Settings, needsAccount: false, group: "tara" },
  projects: { name: "Projects", note: "Things members made: try them, or list your own", icon: FolderKanban, needsAccount: true, group: "people" },
  skills: { name: "Skills", note: "Instructions from skills.sh and GitHub that Tara follows when a task fits", icon: Sparkles, needsAccount: true, group: "tara" },
  nexteditor: { name: "NextEditor courses", note: "Find a course or lesson to study, opened on nexteditor.dev", icon: GraduationCap, needsAccount: true, group: "more" },
  audit: { name: "Site audit", note: "Paste a website's link: what a visitor meets, and what to fix", icon: ScanSearch, needsAccount: false, group: "more" },
  brain: { name: "Brain", note: "Your chats and what Tara did in them, as a map", icon: Network, needsAccount: true, group: "everyday" },
  tipitaka: { name: "Tipiṭaka", note: "Read, search and study the Pali canon", icon: ScrollText, needsAccount: true, group: "more" },
  markets: { name: "Markets", note: "Live crypto prices and charts to study with Tara", icon: LineChart, needsAccount: true, group: "more" },
  // Core apps shown by the plain actions screen (`components/panel/actions-app.tsx`) until they get their own.
  code: { name: "Code projects", note: "Your projects: import from GitHub, add, open in the Editor", icon: FolderKanban, needsAccount: true, group: "cloud" },
  editor: { name: "Editor", note: "Open projects, one tab each: files, branches, commits, preview", icon: Code2, needsAccount: true, group: "cloud" },
  secrets: { name: "Secrets", note: "Your vault: keys and passwords Tara uses without seeing", icon: KeyRound, needsAccount: true, group: "cloud" },
  deployments: { name: "Deployments", note: "One-click open-source apps on your own server, with domains and secrets", icon: PackageOpen, needsAccount: true, group: "cloud" },
  servers: { name: "Servers", note: "Linux servers you sign into with SSH", icon: Server, needsAccount: true, group: "cloud" },
  support: { name: "Support", note: "Ask the team for help", icon: LifeBuoy, needsAccount: true, group: "more" },
  announcements: { name: "Announcements", note: "News and maintenance notices", icon: Megaphone, needsAccount: true, group: "more" },
  storage: { name: "Storage", note: "Object storage buckets", icon: PackageOpen, needsAccount: true, group: "cloud" },
  databases: { name: "Databases", note: "Managed Postgres", icon: Database, needsAccount: true, group: "cloud" },
  runners: { name: "Runners", note: "GitHub Actions runners", icon: GitBranch, needsAccount: true, group: "cloud" },
  email: { name: "Email", note: "Send and receive email from your domain", icon: AtSign, needsAccount: true, group: "cloud" },
  models: { name: "Models", note: "Playground: try models, prices and usage", icon: Bot, needsAccount: true, group: "tara" },
  connectors: { name: "Connectors", note: "Let Tara use your GitHub, Notion, Linear and more", icon: Cable, needsAccount: true, group: "tara" },
  recs: { name: "Recommendations", note: "Similar items and picks for each user", icon: Sparkles, needsAccount: true, group: "tara" },
  distributor: { name: "Distributor", note: "Sell Tara credit, and redeem a voucher", icon: HandCoins, needsAccount: true, group: "more" },
  // Only in a team (`TEAM_APPS`).
  "team-people": { name: "People", note: "Who is in the team, invitations and roles", icon: UserPlus, needsAccount: true, group: "people" },
  "team-credit": { name: "Credit", note: "The team's credit, limits, and what it may use", icon: Wallet, needsAccount: true, group: "people" },
  video: { name: "Video", note: "Trim, join and add music to your videos", icon: Clapperboard, needsAccount: true, group: "more" },
};

/** Apps drawn by the plain actions screen. */
export const ACTION_APPS: readonly AppId[] = ["servers", "support", "announcements", "storage", "databases", "runners", "email", "recs", "video"];

/** Orbit in a team. Brain and Notes are the team's own; every other app holds one person's data and stays in Personal. */
export const TEAM_APPS: readonly AppId[] = ["brain", "notes", "team-people", "team-credit"];

/** The person's own apps. */
export const APP_IDS = (Object.keys(ORBIT_APPS) as AppId[]).filter((app) => !app.startsWith("team-"));

/** Apps whose name or description holds what was typed, matches by name first. */
export function searchApps(query: string, apps: readonly AppId[] = APP_IDS): AppId[] {
  const wanted = query.trim().toLowerCase();
  const inName = (app: AppId) => ORBIT_APPS[app].name.toLowerCase().includes(wanted);
  return apps.filter((app) => inName(app) || ORBIT_APPS[app].note.toLowerCase().includes(wanted))
    .sort((a, b) => Number(inName(b)) - Number(inName(a)));
}

/** What a session has open. It points at the apps' data and never holds it. */
export type OrbitView = {
  tabs: AppId[];
  /** Null shows the list of apps. */
  active: AppId | null;
  /** The artifact being looked at; null shows the list. */
  artifact: string | null;
  /** The Space being looked at, by its address; null shows the list. */
  space: string | null;
  /** The conversation being read; null shows the list. */
  thread: string | null;
  /** The reviewed thing being looked at; null shows everyone's reviews and "" your own. */
  item: string | null;
  /** The note being read; null shows the list and "new" one not saved yet. */
  note: string | null;
};

export const EMPTY_VIEW: OrbitView = { tabs: [], active: null, artifact: null, space: null, thread: null, item: null, note: null };

export const isApp = (value: unknown): value is AppId => typeof value === "string" && APP_IDS.includes(value as AppId);

/** Reads a saved view. It may come from an older or newer version, so anything unknown is dropped. */
export function parseView(saved: unknown): OrbitView {
  const view = (saved && typeof saved === "object" ? saved : {}) as Record<string, unknown>;
  const tabs = Array.isArray(view.tabs) ? [...new Set(view.tabs.filter(isApp))] : [];
  return {
    tabs,
    active: isApp(view.active) && tabs.includes(view.active) ? view.active : null,
    artifact: typeof view.artifact === "string" && view.artifact.length <= 64 ? view.artifact : null,
    space: typeof view.space === "string" && view.space.length <= 60 ? view.space : null,
    thread: typeof view.thread === "string" && view.thread.length <= 36 ? view.thread : null,
    item: typeof view.item === "string" && view.item.length <= 120 ? view.item : null,
    note: typeof view.note === "string" && view.note.length <= 36 ? view.note : null,
  };
}

/** The letter an app is under in A to Z. */
export const appLetter = (app: AppId) => ORBIT_APPS[app].name.normalize("NFD")[0].toUpperCase();
/** Every letter that has an app, in order. */
export const APP_LETTERS = [...new Set(APP_IDS.map(appLetter))].sort();
export const appsUnder = (letter: string) => APP_IDS.filter((app) => appLetter(app) === letter).sort((a, b) => ORBIT_APPS[a].name.localeCompare(ORBIT_APPS[b].name));
