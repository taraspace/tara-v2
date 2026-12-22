import Link from "next/link";

export default function NotFound() {
  return <main className="flex min-h-dvh flex-col items-center justify-center gap-3 p-6 text-center">
    <h1 className="text-xl font-semibold tracking-tight">Page not found</h1>
    <Link href="/" className="text-sm underline underline-offset-4">Go home</Link>
  </main>;
}
