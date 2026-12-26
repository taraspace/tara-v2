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

/** How the code is run in the open. True of `LICENSE`, the checks a deploy waits for, `CONTRIBUTING.md` and `SECURITY.md`. */
export const openSource = [
  { title: "Anyone can read it", body: "All of Taraspace’s code is on GitHub, under the Elastic License 2.0." },
  { title: "Checked before it is live", body: "Every change is tested, and a failed test stops it from reaching you." },
  { title: "Open to your help", body: "Small fixes can come straight in. For bigger ideas, open an issue and we talk first." },
  { title: "Safe to report", body: "Found a security problem? There is a private way to tell us." },
];
export const repository = "https://github.com/taraspace/tara-v2";

/** Examples, not taken from the library: a guest cannot open LSI, so no real question or total is claimed here. */
export const sampleQuestions = [
  { question: "Does sleep after study help you remember it?", field: "Psychology" },
  { question: "Why do some batteries age faster in the cold?", field: "Materials" },
  { question: "Can soil bacteria slow the loss of nitrogen?", field: "Biology" },
];
