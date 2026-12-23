import type { MetadataRoute } from "next";

import { siteConfig } from "@/lib/seo";

/** The public pages worth finding. A new public page is added here; screens that need a sign-in are not. */
const pages = ["/", "/our-mission", "/contact", "/docs", "/review", "/crafts", "/audit", "/languages", "/privacy", "/usage-policy"];

export default function sitemap(): MetadataRoute.Sitemap {
  return pages.map((path) => ({ url: path === "/" ? siteConfig.url : `${siteConfig.url}${path}` }));
}
