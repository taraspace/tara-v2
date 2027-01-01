import { cpSync } from "node:fs";
import { join } from "node:path";
import type { NextConfig } from "next";
import { createMDX } from 'fumadocs-mdx/next';

// Where each address of the old docs went. `:path*` keeps whatever followed.
const DOCS_MOVES: [string, string][] = [
  ["guide/quick-start", "overview/quick-start"],
  ["guide/chat", "concepts/chat"],
  ["guide/how-it-works", "concepts"],
  ["guide/:path*", "overview"],
  ["billing/:path*", "concepts/credit"],
  ["build/api", "build/models-api"],
  ["cookbook/limits", "reference/limits"],
  ["cookbook/rules", "concepts/safety"],
  ["cookbook/support", "apps/help"],
  ["interface/cli/:path*", "interfaces/terminal"],
  ["interface/web/:path*", "interfaces/web"],
  ["interface/desktop", "interfaces/desktop"],
  ["interface/:path*", "interfaces"],
  ["orbit/api", "build/apps-api"],
  ["orbit/tools", "build/apps-api"],
  ["orbit/artifacts", "apps/workspace"],
  ["orbit/apps/:path*", "apps"],
  ["orbit/:path*", "concepts/orbit"],
  ["provider/:path*", "providers/:path*"],
  ["web/:path*", "interfaces/web"],
  ["cli/:path*", "interfaces/terminal"],
  ["clients/:path*", "interfaces"],
  ["resources/:path*", "cookbook"],
  ["mcp/:path*", "build/mcp"],
  ["api/:path*", "build/models-api"],
];

// PDF.js fetches these while reading (decoders for scanned pages, fonts): served from our own site, from the
// installed version. Copied here so `next dev` and `next build` both have them; the folder is not in git.
for (const folder of ["wasm", "cmaps", "standard_fonts"]) {
  cpSync(join(import.meta.dirname, "node_modules/pdfjs-dist", folder), join(import.meta.dirname, "public/pdfjs", folder), { recursive: true });
}

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Docker images (deploy/web.Dockerfile) run the standalone server; traced from the repository root, so the SDK comes along.
  ...(process.env.NEXT_STANDALONE ? { output: "standalone" as const, outputFileTracingRoot: join(import.meta.dirname, "../..") } : {}),
  // Next's gzip holds a proxied event stream back until it ends, ignoring `no-transform`, so a reply arrived
  // all at once (measured: 2 reads with gzip, 23 without). Vercel's edge compresses pages and passes streams through.
  compress: false,
  // `next dev` only: lets a phone on the home network open the development server.
  allowedDevOrigins: ["192.168.*.*"],
  // A slow model must not be cut off by the pass-through. Next's default is 30 seconds; the core gives up at 180.
  experimental: { proxyTimeout: 180_000 },
  turbopack: {
    rules: {
      "*.css": {
        condition: { not: "foreign" },
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  /** The core and the auth service answer on the website's own address, so sign-in cookies stay first-party. Admin routes stay off it. */
  async rewrites() {
    const api = process.env.API_URL ?? "http://127.0.0.1:4871";
    const core = process.env.CORE_URL ?? "http://127.0.0.1:4870";
    return [
      { source: "/api/auth/:path*", destination: `${api}/api/auth/:path*` },
      // Tara MCP: the core is the server, the auth service signs agents in.
      { source: "/mcp", destination: `${core}/mcp` },
      { source: "/.well-known/oauth-protected-resource", destination: `${core}/.well-known/oauth-protected-resource` },
      { source: "/.well-known/oauth-protected-resource/mcp", destination: `${core}/.well-known/oauth-protected-resource/mcp` },
      { source: "/.well-known/oauth-authorization-server/api/auth", destination: `${api}/.well-known/oauth-authorization-server/api/auth` },
      { source: "/.well-known/openid-configuration/api/auth", destination: `${api}/.well-known/openid-configuration/api/auth` },
      { source: "/v1/:path(models|wallet|keys|chat/completions|embeddings|rerank|images|attachments|audio/speech|audio/transcriptions|search)", destination: `${core}/v1/:path` },
      { source: "/gateway/v1/:path*", destination: `${core}/gateway/v1/:path*` },
      // Big files: only the core's own /v1/attachments routes go to the core. Chat pictures live at
      // /v1/attachments/chat/{account}/{id} and belong to the API (the catch-all at the bottom).
      { source: "/v1/attachments", destination: `${core}/v1/attachments` },
      { source: "/v1/attachments/:id/done", destination: `${core}/v1/attachments/:id/done` },
      { source: "/v1/attachments/:id/data", destination: `${core}/v1/attachments/:id/data` },
      { source: "/v1/keys/:id", destination: `${core}/v1/keys/:id` },
      { source: "/v1/usage", destination: `${core}/v1/usage` },
      { source: "/v1/usage/requests", destination: `${core}/v1/usage/requests` },
      { source: "/v1/chats", destination: `${core}/v1/chats` },
      { source: "/v1/chat-style", destination: `${core}/v1/chat-style` },
      { source: "/v1/hidden-models", destination: `${core}/v1/hidden-models` },
      { source: "/v1/approvals", destination: `${core}/v1/approvals` },
      { source: "/v1/chat-gateway", destination: `${core}/v1/chat-gateway` },
      { source: "/v1/chats/:path*", destination: `${core}/v1/chats/:path*` },
      { source: "/v1/turns/:path*", destination: `${core}/v1/turns/:path*` },
      { source: "/v1/artifacts", destination: `${core}/v1/artifacts` },
      { source: "/v1/artifacts/:path*", destination: `${core}/v1/artifacts/:path*` },
      { source: "/v1/promotions", destination: `${core}/v1/promotions` },
      { source: "/v1/promotions/:path*", destination: `${core}/v1/promotions/:path*` },
      // Buying credit with Polar: config and checkout (signed in) and the public webhook.
      { source: "/v1/payments/polar", destination: `${core}/v1/payments/polar` },
      { source: "/v1/payments/polar/:path*", destination: `${core}/v1/payments/polar/:path*` },
      { source: "/v1/sandboxes", destination: `${core}/v1/sandboxes` },
      { source: "/v1/sandboxes/:path*", destination: `${core}/v1/sandboxes/:path*` },
      { source: "/v1/teams", destination: `${core}/v1/teams` },
      { source: "/v1/teams/:path*", destination: `${core}/v1/teams/:path*` },
      { source: "/v1/buddy", destination: `${core}/v1/buddy` },
      { source: "/v1/buddy/:path*", destination: `${core}/v1/buddy/:path*` },
      { source: "/v1/live", destination: `${core}/v1/live` },
      { source: "/v1/markets/stream", destination: `${core}/v1/markets/stream` },
      { source: "/v1/apps", destination: `${core}/v1/apps` },
      { source: "/v1/apps/:path*", destination: `${core}/v1/apps/:path*` },
      { source: "/v1/mcp-servers", destination: `${core}/v1/mcp-servers` },
      { source: "/v1/mcp-servers/:path*", destination: `${core}/v1/mcp-servers/:path*` },
      { source: "/v1/connectors", destination: `${core}/v1/connectors` },
      { source: "/v1/secrets", destination: `${core}/v1/secrets` },
      { source: "/v1/secrets/:path*", destination: `${core}/v1/secrets/:path*` },
      { source: "/v1/connectors/:path*", destination: `${core}/v1/connectors/:path*` },
      { source: "/v1/images/:path*", destination: `${core}/v1/images/:path*` },
      { source: "/v1/interpreter/:path*", destination: `${core}/v1/interpreter/:path*` },
      { source: "/v1/spaces", destination: `${core}/v1/spaces` },
      { source: "/v1/spaces/:path*", destination: `${core}/v1/spaces/:path*` },
      { source: "/v1/argus/:path*", destination: `${core}/v1/argus/:path*` },
      { source: "/v1/unslop/:path*", destination: `${core}/v1/unslop/:path*` },
      { source: "/v1/meet/:path*", destination: `${core}/v1/meet/:path*` },
      { source: "/v1/live/:path*", destination: `${core}/v1/live/:path*` },
      { source: "/v1/public/audit", destination: `${core}/v1/public/audit` },
      { source: "/v1/audits/:path*", destination: `${core}/v1/audits/:path*` },
      { source: "/v1/gather/:path*", destination: `${core}/v1/gather/:path*` },
      { source: "/v1/background-jobs", destination: `${core}/v1/background-jobs` },
      { source: "/v1/background-jobs/:path*", destination: `${core}/v1/background-jobs/:path*` },
      { source: "/v1/code/:path*", destination: `${core}/v1/code/:path*` },
      { source: "/v1/deployments/:path*", destination: `${core}/v1/deployments/:path*` },
      { source: "/v1/designs/:path*", destination: `${core}/v1/designs/:path*` },
      { source: "/v1/orbits", destination: `${core}/v1/orbits` },
      { source: "/v1/orbits/:path*", destination: `${core}/v1/orbits/:path*` },
      { source: "/gateway/v1/orbits", destination: `${core}/gateway/v1/orbits` },
      { source: "/gateway/v1/orbits/:path*", destination: `${core}/gateway/v1/orbits/:path*` },
      { source: "/v1/:path((?!admin).*)", destination: `${api}/v1/:path` },
    ];
  },
  // Old docs addresses, kept working after the docs were rewritten. The most specific comes first.
  async redirects() {
    return ["", "/my", "/th"].flatMap((lang) =>
      DOCS_MOVES.map(([from, to]) => ({ source: `${lang}/docs/${from}`, destination: `${lang}/docs/${to}`, permanent: false })),
    );
  },
  async headers() {
    return [
      {
        source: "/:path((?!runner/host\\.html$).*)",
        headers: [
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(self), microphone=(self), display-capture=(self), geolocation=()" },
          { key: "Content-Security-Policy", value: `frame-ancestors 'none'; frame-src 'self' https://*.e2b.app; base-uri 'self'; form-action 'self'; object-src 'none'` },
        ],
      },
      // What the microphone needs (`lib/interpreter/listen.ts`), 6 MB: kept for a year when asked for by its version.
      ...["/interpreter-mic-worklet.js", "/ort/:file", "/models/:file"].map((source) => ({
        source,
        has: [{ type: "query" as const, key: "v" }],
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      })),
      {
        // The desktop app frames this one page to run artifacts: every other page refuses framing.
        source: "/runner/host.html",
        headers: [
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "Cache-Control", value: "public, max-age=3600" },
          { key: "Content-Security-Policy", value: "frame-ancestors http://tauri.localhost https://tauri.localhost tauri://localhost; base-uri 'none'; object-src 'none'" },
        ],
      },
    ];
  },
  // The SDK is shipped as TypeScript source.
  transpilePackages: ["@tara/sdk", "@tara/ui"],
};

const withMDX = createMDX();

export default withMDX(nextConfig);
