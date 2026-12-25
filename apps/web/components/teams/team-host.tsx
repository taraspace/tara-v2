"use client";

import { useEffect } from "react";

import { NewTeamDialog } from "@/components/teams/new-team";
import { WaitingDialog } from "@/components/teams/team-waiting";
import { usePings } from "@/lib/live";
import { useTeamStore } from "@/stores/team-store";

/** Listens for live changes. Only drawn where teams are open, so nobody else makes a request for it. */
function TeamSync() {
  const pings = usePings();
  useEffect(() => {
    if (pings) void useTeamStore.getState().ping();
  }, [pings]);
  return null;
}

export function TeamHost() {
  const open = useTeamStore((state) => state.open);
  if (!open) return null;
  return <>
    <TeamSync />
    <WaitingDialog />
    <NewTeamDialog />
  </>;
}
