import type { Metadata } from "next";

import { HostedAppRoute } from "@/components/panel/hosted-app-route";

export const metadata: Metadata = { title: "Swarm", robots: { index: false } };

type Props = { params: Promise<{ path?: string[] }> };

/** `/inswarmgen` and anything inside it: the workspace with Swarm's tab open at that path. */
export default async function Page({ params }: Props) {
  const { path = [] } = await params;
  return <HostedAppRoute app="inswarmgen" path={path} />;
}
