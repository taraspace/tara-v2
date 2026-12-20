"use client";

import type { ComponentType } from "react";
import {
  DashboardArtifact,
  LiquidArtifact,
  OrbitArtifact,
  TypeArtifact,
  WaveArtifact,
  type ArtifactProps,
} from "@/components/artifacts";

function FallbackArtifact() {
  return <TypeArtifact />;
}

const artifactComponents: Record<string, ComponentType<ArtifactProps>> = {
  orbit: () => <OrbitArtifact />,
  liquid: () => <LiquidArtifact />,
  signal: (props) => <WaveArtifact {...props} />,
  pulse: () => <DashboardArtifact />,
  type: () => <TypeArtifact />,
};

export function getArtifactComponent(kind: string) {
  return artifactComponents[kind] ?? FallbackArtifact;
}
