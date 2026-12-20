import type { Metadata } from "next";
import { Suspense } from "react";

import { FellowWorkspace } from "@/components/workspace/fellow-workspace";

export const metadata: Metadata = { title: "Fellow", robots: { index: false } };

export default function Page() {
  return <Suspense>
    <FellowWorkspace />
  </Suspense>;
}
