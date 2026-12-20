import { cp, mkdir, rm } from "node:fs/promises";

// Tara's address is fixed when the app is built. For development against a local website: TARA_URL=http://localhost:3000.
// It must also be allowed in src-tauri/capabilities/default.json (http:default).
const url = process.env.TARA_URL ?? "https://taraspace.space";

await rm("dist", { recursive: true, force: true });
await mkdir("dist/fonts", { recursive: true });

const result = await Bun.build({
  entrypoints: ["src/main.tsx"],
  outdir: "dist",
  minify: true,
  // Orbit and anything else loaded on demand becomes its own file, so the first screen reads less.
  splitting: true,
  target: "browser",
  define: { __TARA_URL__: JSON.stringify(url), "process.env.NODE_ENV": JSON.stringify("production") },
});
if (!result.success) throw new AggregateError(result.logs, "Build failed");

// Tailwind reads the app and the shared @tara/ui sources and writes one style sheet.
const css = Bun.spawn(["bunx", "@tailwindcss/cli", "-i", "src/style.css", "-o", "dist/style.css", "--minify"], { stdout: "inherit", stderr: "inherit" });
if ((await css.exited) !== 0) throw new Error("Tailwind failed");

await cp("src/index.html", "dist/index.html");
await cp("node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2", "dist/fonts/geist.woff2");
await cp("node_modules/@fontsource-variable/geist-mono/files/geist-mono-latin-wght-normal.woff2", "dist/fonts/geist-mono.woff2");
// The mark the shared brand component draws (`/brand/tara-mark.svg`): one file, the website's own.
await mkdir("dist/brand", { recursive: true });
await cp("../web/public/brand/tara-mark.svg", "dist/brand/tara-mark.svg");
