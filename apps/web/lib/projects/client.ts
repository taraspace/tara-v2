/** Projects is a core app (`crates/projects`): the screen runs its actions, and Tara makes the listing with the person. */
import { appsClient as apps } from "@/lib/orbit/apps-client";
import { safeHttpUrl } from "@/lib/safe-url";

export type Project = {
  id: string;
  url: string;
  host: string;
  title: string;
  summary: string;
  tags: string[];
  /** `live`, and for the owner also `archived` or `hidden`. */
  status: "live" | "archived" | "hidden";
  featured: boolean;
  mine: boolean;
  by: string;
  createdAt: string;
};

export const projectsClient = {
  list: async (query: string, tag: string, mine: boolean) => ((await apps.run("projects", "list", { query, tag, mine })).result as { projects: Project[] }).projects,
  rules: async () => ((await apps.run("projects", "rules", {})).result as { rules: string[] }).rules,
  /** Pressing the button is the person's yes. */
  archive: async (projectId: string, archived: boolean) => {
    await apps.run("projects", "update", { projectId, archived }, { yes: true });
  },
  report: async (projectId: string) => {
    await apps.run("projects", "report", { projectId }, { yes: true });
  },
};

/** Tara's tools after which an open list of projects is out of date. */
export const changesProjects = (tool: string) => ["submit_project", "update_project", "feature_project", "report_project"].includes(tool);

/** The link to open, only when it is https: a project's link is other people's data. */
export function openable(url: string) {
  const safe = safeHttpUrl(url);
  return safe?.startsWith("https://") ? safe : undefined;
}

/** What goes in the message box when someone pastes a link to list: Tara reads the page and does the rest. */
export function listAsk(link: string) {
  return `List this project in Projects: ${link.trim()}\nRead the page, check it against the rules, and show me the title, summary and tags before listing it.`;
}
