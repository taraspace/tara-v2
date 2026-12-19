import { createTaraApps } from "@tara/sdk";

import { authorization } from "@/lib/core";

/** Skills is a core app (`crates/skills`): the screen runs its actions. */
const apps = createTaraApps({
  baseUrl: "",
  token: () => authorization().then(({ authorization }) => authorization.slice("Bearer ".length)),
});

export type Installed = { id: string; source: string; name: string; description: string; updatedAt: string };
export type Found = { source: string; name: string; installs: number };
export type Opened = Installed & { markdown: string };

export const skillsClient = {
  installed: async () => ((await apps.run("skills", "installed", {})).result as { skills: Installed[] }).skills,
  search: async (query: string) => ((await apps.run("skills", "search", { query })).result as { skills: Found[] }).skills,
  read: async (skillId: string) => (await apps.run("skills", "read", { skillId })).result as Opened & { skillId: string },
  /** Pressing the button is the person's yes. */
  install: async (source: string) => (await apps.run("skills", "install", { source }, { yes: true })).result as { skillId: string; changed: boolean; new: boolean },
  update: async (skillId: string) => (await apps.run("skills", "update", { skillId }, { yes: true })).result as { changed: boolean },
  remove: async (skillId: string) => { await apps.run("skills", "remove", { skillId }, { yes: true }); },
};

/** Tara's tools after which an open list of skills is out of date. */
export const changesSkills = (tool: string) => tool === "skills_install" || tool === "skills_update" || tool === "skills_remove";

/** `owner/repo/skill`, or a GitHub link to a skill's folder. */
export function sourceFrom(text: string): string | null {
  const clean = text.trim().replace(/^https:\/\/github\.com\//, "").replace(/\/+$/, "").replace(/\/(tree|blob)\/[^/]+/, "").replace(/^(.+?\/.+?)\/(?:skills|\.agents\/skills|\.claude\/skills)\/(.+?)(?:\/SKILL\.md)?$/, "$1/$2");
  return /^[\w.-]+\/[\w.-]+\/[\w.-]+$/.test(clean) ? clean : null;
}
