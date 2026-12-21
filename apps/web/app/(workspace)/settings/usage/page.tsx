import { redirect } from "next/navigation";

/** Settings open as a dialog now, like v1; this address keeps working by opening it. */
export default async function Page({ searchParams }: { searchParams: Promise<{ polar?: string }> }) {
  const { polar } = await searchParams;
  redirect(polar === "success" ? "/chat?settings=usage&polar=success" : "/chat?settings=usage");
}
