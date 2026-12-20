import type { Metadata } from "next";

import { Team } from "@/components/team";

export const metadata: Metadata = { title: "TaraTeam" };

export default function Page() {
  return <Team />;
}
