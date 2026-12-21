import type { Metadata } from "next";

import { Polar } from "@/components/polar";

export const metadata: Metadata = { title: "Polar" };

export default function Page() {
  return <Polar />;
}
