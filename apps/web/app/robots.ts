import type { MetadataRoute } from "next";

import { siteConfig } from "@/lib/seo";

/** App screens carry their own `noindex`, which a crawler must be let in to read; only the API is closed. */
export default function robots(): MetadataRoute.Robots {
  return { rules: { userAgent: "*", allow: "/", disallow: ["/api/", "/v1/"] }, sitemap: `${siteConfig.url}/sitemap.xml` };
}
