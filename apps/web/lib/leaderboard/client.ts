/** The leaderboard is a core app (`crates/leaderboard`): the screen runs its actions. */
import { appsClient as apps } from "@/lib/orbit/apps-client";

export const BOARDS = [
  { id: "overall", label: "Overall", unit: "points", about: "1 for each message to Tara and 5 for each thing reviewed. Not Tarapoints." },
  { id: "tara", label: "Tara", unit: "messages", about: "Messages sent to Tara." },
  { id: "reviews", label: "Reviews", unit: "reviews", about: "Things reviewed by name. Reviews without a name are not counted." },
] as const;
export const PERIODS = [
  { id: "week", label: "This week" },
  { id: "month", label: "This month" },
  { id: "all", label: "All time" },
] as const;

export type BoardId = (typeof BOARDS)[number]["id"];
export type PeriodId = (typeof PERIODS)[number]["id"];
export type Entry = { rank: number; value: number; name: string; handle: string | null; image: string | null; me: boolean };
export type Board = { total: number; entries: Entry[]; me: Entry | null; shown: boolean };

export const leaderboardClient = {
  read: async (board: BoardId, period: PeriodId) => (await apps.run("leaderboard", "read", { board, period })).result as Board,
  /** Pressing the box is the person's yes. */
  showName: async (shown: boolean) => {
    await apps.run("leaderboard", "name", { shown }, { yes: true });
  },
};

/** Tara's tools after which an open board is out of date. */
export const changesLeaderboard = (tool: string) => tool === "set_leaderboard_name";
