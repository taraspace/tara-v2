"use client";

import { Loading } from "@/components/teams/shared";
import { TeamBrainScreen } from "@/components/teams/team-brain";
import { TeamControlsScreen } from "@/components/teams/team-controls";
import { TeamNotesScreen } from "@/components/teams/team-notes";
import { TeamPeopleScreen } from "@/components/teams/team-people";
import type { AppId } from "@/lib/orbit/apps";
import { isWide, usePanelStore } from "@/stores/panel-store";
import { useTeamStore } from "@/stores/team-store";

/** One of `TEAM_APPS`, opened in Orbit for the team the person is in. */
export function TeamApp({ app }: { app: AppId }) {
  const team = useTeamStore((state) => state.place);
  const role = useTeamStore((state) => state.teams.find((other) => other.id === state.place?.id)?.role);
  if (!team || !role) return <Loading />;
  if (app === "brain") return <TeamBrainScreen key={team.id} team={team} onChat={() => { if (!isWide()) usePanelStore.getState().setOpen(false, false); }} />;
  if (app === "notes") return <TeamNotesScreen key={team.id} team={team} role={role} />;
  if (app === "team-people") return <TeamPeopleScreen key={team.id} team={team} />;
  if (app === "team-credit") return <TeamControlsScreen key={team.id} team={team} role={role} />;
  return null;
}
