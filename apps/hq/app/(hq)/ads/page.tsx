import type { Metadata } from "next";

import { Ads } from "@/components/ads";

export const metadata: Metadata = { title: "Tara Ads" };

export default function Page() {
  return <Ads />;
}
