/** What an Orbit app is, and what a session remembers about the ones it has open. */
import { BusFront, MoonStar, GraduationCap, Cpu, Eye, Network, Languages, FlaskConical, ScanSearch, AtSign, Bot, Cable, AudioWaveform, Backpack, Blocks, Brush, CalendarDays, Clapperboard, Code2, Database, FolderKanban, KeyRound, GitBranch, HandCoins, Images, DoorOpen, LifeBuoy, LineChart, Mail, Megaphone, NotebookPen, PackageOpen, Radio, Server, Settings, Sparkles, ScrollText, Star, Store, Trophy, UserPlus, Users, Wallet, type LucideIcon } from "lucide-react";

export type AppId = "artifacts" | "messages" | "calendar" | "reviews" | "leaderboard" | "spaces" | "gather" | "bag" | "shop" | "paint" | "pictures" | "notes" | "settings" | "noise"
  | "servers" | "deployments" | "support" | "announcements" | "storage" | "databases" | "runners" | "email" | "recs" | "connectors" | "models" | "code" | "editor" | "secrets" | "markets" | "brain" | "projects" | "distributor" | "live" | "audit" | "nexteditor" | "astrology" | "local-ai" | "argus" | "lsi" | "interpreter" | "images" | "video" | "skills" | "unslop" | "ads" | "tipitaka" | "myanmar" | "team-people" | "team-credit";

export type OrbitApp = {
  name: string;
  note: string;
  /** The note in a few words, for a row that has no room for all of it. */
  short?: string;
  icon: LucideIcon;
  /** Signed out it only shows the way to sign in. */
  needsAccount: boolean;
  /** Where it sits in All apps. */
  group: AppGroup;
};

/** All apps, in the order its groups are shown. A group with no app is not shown: "more" is where a new app starts (`GROUPS` in `crates/app-kit`). */
export const APP_GROUPS = [["everyday", "Everyday"], ["create", "Create"], ["people", "People"], ["learn", "Learn"], ["cloud", "Build"], ["tara", "Tara and account"], ["more", "More"]] as const;
export type AppGroup = (typeof APP_GROUPS)[number][0];

/** What the Dock holds until the person pins their own. */
export const DEFAULT_DOCK: readonly AppId[] = ["notes", "calendar", "artifacts", "messages", "spaces", "pictures"];
/** The most a Dock holds, so it never becomes the wall of icons it replaces. */
export const DOCK_MAX = 12;

export const ORBIT_APPS: Record<AppId, OrbitApp> = {
  artifacts: { name: "Artifacts", note: "Small apps Tara makes for you", icon: Blocks, needsAccount: true, group: "create" },
  messages: { name: "Messages", note: "Write to other members", icon: Mail, needsAccount: true, group: "everyday" },
  calendar: { name: "Calendar", note: "Events, invitations and tasks", icon: CalendarDays, needsAccount: true, group: "everyday" },
  reviews: { name: "Reviews", note: "What members think of places and things", short: "Places and things, rated", icon: Star, needsAccount: true, group: "people" },
  leaderboard: { name: "Leaderboard", note: "Who does the most, and your own place", short: "Who does the most", icon: Trophy, needsAccount: true, group: "people" },
  spaces: { name: "Spaces", note: "Places to hold things and share them", short: "Keep files and share them", icon: DoorOpen, needsAccount: false, group: "everyday" },
  live: { name: "Live", note: "Stream from your phone or screen, and replay", short: "Stream your phone or screen", icon: Radio, needsAccount: true, group: "people" },
  gather: { name: "Gather", note: "Meet people on a call", icon: Users, needsAccount: true, group: "people" },
  bag: { name: "Bag", note: "Your credit and what you saved", icon: Backpack, needsAccount: true, group: "everyday" },
  shop: { name: "Shop", note: "Buy and sell for Tarapoints", icon: Store, needsAccount: false, group: "people" },
  images: { name: "Images", note: "Make a picture from words, look at it, and keep it in your Spaces", short: "Make a picture from words", icon: Sparkles, needsAccount: true, group: "create" },
  pictures: { name: "Pictures", note: "Upload and ask about them", icon: Images, needsAccount: false, group: "create" },
  paint: { name: "Paint", note: "Draw, or mark up a photo", icon: Brush, needsAccount: false, group: "create" },
  notes: { name: "Notes", note: "Jot things down, and read reports from Tara", short: "Write, and read Tara's reports", icon: NotebookPen, needsAccount: false, group: "everyday" },
  argus: { name: "ARGUS", note: "Watch places with pictures: what is seen, and alerts to review", short: "Watch places with pictures", icon: Eye, needsAccount: true, group: "learn" },
  ads: { name: "Tara Ads", note: "Run ads from your credit, or earn when ads show on your work", short: "Run ads, or earn from them", icon: Megaphone, needsAccount: true, group: "tara" },
  unslop: { name: "Unslop", note: "Short vertical videos, rated by a model, in a feed ranked for you", short: "Short videos, ranked for you", icon: Clapperboard, needsAccount: true, group: "create" },
  interpreter: { name: "Interpreter", note: "Record or type Thai, English or Burmese: exact words, translation and who spoke", short: "Thai, English and Burmese", icon: Languages, needsAccount: true, group: "everyday" },
  lsi: { name: "LSI research", note: "A public library of research findings, and questions waiting for answers", short: "Findings and open questions", icon: FlaskConical, needsAccount: true, group: "learn" },
  "local-ai": { name: "On-device AI", note: "A small AI that runs on your own graphics card, private and free", short: "Private, on your own machine", icon: Cpu, needsAccount: false, group: "tara" },
  noise: { name: "Noise classifier", note: "Hear what is around you, on this device", short: "Hear what is around you", icon: AudioWaveform, needsAccount: false, group: "learn" },
  settings: { name: "Settings", note: "Icons, text size and layout", icon: Settings, needsAccount: false, group: "tara" },
  projects: { name: "Projects", note: "Things members made: try them, or list your own", short: "Things members made", icon: FolderKanban, needsAccount: true, group: "people" },
  skills: { name: "Skills", note: "Instructions from skills.sh and GitHub that Tara follows when a task fits", short: "Instructions Tara follows", icon: Sparkles, needsAccount: true, group: "tara" },
  nexteditor: { name: "NextEditor courses", note: "Find a course or lesson to study, opened on nexteditor.dev", short: "Find a lesson to study", icon: GraduationCap, needsAccount: true, group: "learn" },
  astrology: { name: "Astrology", note: "Burmese birth signs, Mahabote, the Myanmar calendar, and Vedic or Western charts", short: "Burmese signs and charts", icon: MoonStar, needsAccount: true, group: "learn" },
  audit: { name: "Site audit", note: "Paste a website's link: what a visitor meets, and what to fix", short: "Check a website", icon: ScanSearch, needsAccount: false, group: "learn" },
  brain: { name: "Brain", note: "Your chats and what Tara did in them, as a map", short: "Your chats as a map", icon: Network, needsAccount: true, group: "everyday" },
  tipitaka: { name: "Tipiṭaka", note: "Read, search and study the Pali canon", short: "Read and search the Pali canon", icon: ScrollText, needsAccount: true, group: "learn" },
  myanmar: { name: "Myanmar", note: "Yangon bus routes (YBS), and Burmese proverbs, recipes, farming guides and holidays", short: "Yangon buses and more", icon: BusFront, needsAccount: true, group: "everyday" },
  markets: { name: "Markets", note: "Live crypto prices and charts to study with Tara", short: "Crypto prices and charts", icon: LineChart, needsAccount: true, group: "learn" },
  // Core apps shown by the plain actions screen (`components/panel/actions-app.tsx`) until they get their own.
  code: { name: "Code projects", note: "Your projects: import from GitHub, add, open in the Editor", short: "Import from GitHub", icon: FolderKanban, needsAccount: true, group: "cloud" },
  editor: { name: "Editor", note: "Open projects, one tab each: files, branches, commits, preview", short: "Files, branches and preview", icon: Code2, needsAccount: true, group: "cloud" },
  secrets: { name: "Secrets", note: "Your vault: keys and passwords Tara uses without seeing", short: "Keys Tara uses unseen", icon: KeyRound, needsAccount: true, group: "cloud" },
  deployments: { name: "Deployments", note: "One-click open-source apps on your own server, with domains and secrets", short: "One-click open-source apps", icon: PackageOpen, needsAccount: true, group: "cloud" },
  servers: { name: "Servers", note: "Your own Linux servers: rent one or connect your own VPS, see how it is doing, and let Tara set it up", short: "Your own Linux machines", icon: Server, needsAccount: true, group: "cloud" },
  support: { name: "Support", note: "Ask the team for help", icon: LifeBuoy, needsAccount: true, group: "tara" },
  announcements: { name: "Announcements", note: "News and maintenance notices", icon: Megaphone, needsAccount: true, group: "tara" },
  storage: { name: "Storage", note: "Object storage buckets", icon: PackageOpen, needsAccount: true, group: "cloud" },
  databases: { name: "Databases", note: "Managed Postgres", icon: Database, needsAccount: true, group: "cloud" },
  runners: { name: "Runners", note: "GitHub Actions runners", icon: GitBranch, needsAccount: true, group: "cloud" },
  email: { name: "Email", note: "Send and receive email from your domain", short: "Mail from your domain", icon: AtSign, needsAccount: true, group: "cloud" },
  models: { name: "Models", note: "Playground: try models, prices and usage", icon: Bot, needsAccount: true, group: "tara" },
  connectors: { name: "Connectors", note: "Let Tara use your GitHub, Notion, Linear and more", short: "GitHub, Notion and more", icon: Cable, needsAccount: true, group: "tara" },
  recs: { name: "Recommendations", note: "Similar items and picks for each user", icon: Sparkles, needsAccount: true, group: "cloud" },
  distributor: { name: "Distributor", note: "Sell Tara credit, and redeem a voucher", icon: HandCoins, needsAccount: true, group: "tara" },
  // Only in a team (`TEAM_APPS`).
  "team-people": { name: "People", note: "Who is in the team, invitations and roles", icon: UserPlus, needsAccount: true, group: "people" },
  "team-credit": { name: "Credit", note: "The team's credit, limits, and what it may use", icon: Wallet, needsAccount: true, group: "people" },
  video: { name: "Video", note: "Trim, join and add music to your videos", short: "Trim, join and add music", icon: Clapperboard, needsAccount: true, group: "create" },
};

/** Apps drawn by the plain actions screen. */
export const ACTION_APPS: readonly AppId[] = ["support", "announcements", "storage", "databases", "runners", "email", "recs", "video", "astrology"];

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
