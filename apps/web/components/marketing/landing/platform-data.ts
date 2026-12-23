/**
 * Every fact on the landing page lives here so it can be checked in one place.
 * Each line must be true of the code today. Do not add numbers that cannot be checked.
 */
export const platformUrl = "https://platform.taraspace.space";

export type PartnerLogo = "nvidia" | "aws" | "nirvana" | "e2b" | "polar" | "builderstack";

export type Partner = { key: string; name: string; href: string; logo: PartnerLogo };

/** Companies shown under "Our partners". Logo, name and link only: no membership claims. */
export const partners: Partner[] = [
  { key: "nvidia", name: "NVIDIA", href: "https://www.nvidia.com/", logo: "nvidia" },
  { key: "aws", name: "AWS", href: "https://aws.amazon.com/", logo: "aws" },
  { key: "nirvana", name: "Nirvana Labs", href: "https://nirvanalabs.io/", logo: "nirvana" },
  { key: "e2b", name: "E2B", href: "https://e2b.dev/", logo: "e2b" },
  { key: "polar", name: "Polar", href: "https://polar.sh/", logo: "polar" },
  { key: "builderstack", name: "builderstack", href: "https://builderstack.dev/", logo: "builderstack" },
];

export const founder = {
  website: "https://aungkomyint.site",
  name: "Aungkomyint",
  role: "Solo founder",
  github: "https://github.com/taraspace",
  x: "https://x.com/itsrealakm",
  linkedin: "https://www.linkedin.com/in/akm3/",
  email: "aungkomyint@taraspace.space",
  xHandle: "@itsrealakm",
};

/** The address on the Contact, Privacy and footer links. */
export const contactEmail = "contact@taraspace.space";

/** Shown in the footer and on the Contact page. */
export const socials = [
  { label: "GitHub", href: founder.github },
  { label: "X", href: founder.x },
  { label: "LinkedIn", href: founder.linkedin },
];


export type ExploreIcon = "people" | "messages" | "social" | "booking" | "meet" | "mail";
export type ExploreItem = { key: string; icon: ExploreIcon; title: string; body: string; href: string; linkLabel: string };

/** What a signed-in member can do beyond the three main features. Every href is a real page of this app. */
export const explore: ExploreItem[] = [
  { key: "people", icon: "people", title: "Be found", body: "Make a profile with your handle and what you do, and find other members by what they work on.", href: "/people", linkLabel: "Find people" },
  { key: "messages", icon: "messages", title: "Send a message", body: "Write to anyone. First messages from strangers wait in Requests until you accept, and you can block or report.", href: "/messages", linkLabel: "Open Messages" },
  { key: "social", icon: "social", title: "Meet someone new", body: "Drop into an open 30-minute video call on a topic, host your own, or let Tara match you with people who fit what you are building.", href: "/gather", linkLabel: "Open Gather" },
  { key: "booking", icon: "booking", title: "Let people book you", body: "Set your hours and share one link. Booked times land on both calendars with a Meet room.", href: "/calendar/booking", linkLabel: "Set up booking" },
  { key: "meet", icon: "meet", title: "Start a video room", body: "A room with video, voice, screen sharing and chat for up to four people. Share the link and talk.", href: "/meet", linkLabel: "Start a room" },
  { key: "mail", icon: "mail", title: "Give your Space an email", body: "Ask Tara for an address like yourspace@mail.taraspace.space and read its mail in webmail with one click.", href: "/chat", linkLabel: "Ask Tara" },
];

export type OrbitApp = { name: string; icon: "notes" | "calendar" | "messages" | "spaces" | "artifacts" | "pictures" | "paint" | "linux" | "code" | "secrets" | "servers" };

/** Apps that open in Orbit today (`lib/orbit/apps.ts`). */
export const orbitApps: OrbitApp[] = [
  { name: "Notes", icon: "notes" },
  { name: "Calendar", icon: "calendar" },
  { name: "Messages", icon: "messages" },
  { name: "Spaces", icon: "spaces" },
  { name: "Artifacts", icon: "artifacts" },
  { name: "Pictures", icon: "pictures" },
  { name: "Paint", icon: "paint" },
  { name: "Linux", icon: "linux" },
  { name: "Code", icon: "code" },
  { name: "Secrets", icon: "secrets" },
  { name: "Servers", icon: "servers" },
];

export type Testimonial = { key: string; title: string; body: string };

/** What students are using TaraSpace for today, shown as reasons and not as quotes until real member quotes are added. */
export const testimonials: Testimonial[] = [
  { key: "fast", title: "Fast enough to keep up.", body: "Students tell us TaraSpace feels quick, from a first question to a finished project, without waiting around." },
  { key: "one-account", title: "One account for everything.", body: "Chat, notes, calendar, files, Spaces and Orbit apps all live under one sign-in, so there is no juggling separate tools." },
  { key: "experiment-connect", title: "Try ideas and find people to build with.", body: "Start with a question, test a rough direction, and meet other students who are curious about the same things." },
];

export type ProviderItem = { name: string; icon: "connectors" | "gateway" | "storage" | "compute"; href: string };

/** The providers Tara works through, each matching a docs page. */
export const providers: ProviderItem[] = [
  { name: "Connectors", icon: "connectors", href: "/docs/providers/connectors" },
  { name: "Bring your own gateway", icon: "gateway", href: "/docs/providers/bring-your-own" },
  { name: "Storage", icon: "storage", href: "/docs/providers" },
  { name: "Compute", icon: "compute", href: "/docs/providers/compute" },
];
