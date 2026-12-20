import type { Metadata } from "next";
import { SignalProject } from "@/components/signal-project";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "Signal / 03 — swarmgg",
  description: "An interactive React artifact with generated sound.",
};

export const dynamic = "force-dynamic";

export default async function SignalProjectPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const userSummary = user
    ? {
        id: user.id,
        email: user.email ?? null,
        name:
          (user.user_metadata.full_name as string | undefined) ??
          (user.user_metadata.name as string | undefined) ??
          null,
      }
    : null;

  return <SignalProject user={userSummary} />;
}
