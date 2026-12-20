import type { NextConfig } from "next";

/**
 * Pages of Tara's website that may frame this app. The browser refuses every other site, so nobody else can wrap
 * Swarm's sign-in or feed inside their own page. `TARA_ORIGINS` overrides the list (space-separated).
 */
const TARA_ORIGINS = (process.env.TARA_ORIGINS ?? "http://localhost:3000 http://127.0.0.1:3000 https://taraspace.space https://www.taraspace.space").trim();

const nextConfig: NextConfig = {
  devIndicators: false,
  // The app sits inside Tara's repo but has its own lockfile and node_modules: keep Turbopack rooted here.
  turbopack: { root: import.meta.dirname },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: `frame-ancestors 'self' ${TARA_ORIGINS}` },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Content-Type-Options", value: "nosniff" },
        ],
      },
    ];
  },
};

export default nextConfig;
