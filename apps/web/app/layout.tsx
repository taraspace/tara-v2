import { ConfirmHost } from "@/components/confirm-host";
import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { ThemeProvider } from "@/components/theme-provider";
import { WebChatHost } from "@/components/chat-host";
import { TooltipProvider } from "@tara/ui/ui/tooltip";
import { serializeJsonLd, siteConfig, siteJsonLd } from "@/lib/seo";
import { appearanceBootScript } from "@/lib/appearance";
import { orbitBootScript } from "@/lib/orbit/boot";
import "./globals.css";
import "./scene.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  metadataBase: new URL(siteConfig.url),
  title: {
    default: siteConfig.title,
    template: `%s | ${siteConfig.name}`,
  },
  description: siteConfig.description,
  alternates: { canonical: "/" },
  openGraph: {
    title: siteConfig.title,
    description: siteConfig.description,
    url: "/",
    siteName: siteConfig.alternateName,
    type: "website",
    locale: "en_US",
    images: [{ url: "/opengraph-image", width: 1200, height: 630, alt: "TaraSpace study and workspace assistant" }],
  },
  applicationName: siteConfig.name,
  category: "technology",
  creator: siteConfig.name,
  publisher: siteConfig.name,
  keywords: ["study assistant", "AI workspace", "research assistant", "chat"],
  formatDetection: { address: false, email: false, telephone: false },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-image-preview": "large",
      "max-snippet": -1,
      "max-video-preview": -1,
    },
  },
};

/** The page reaches under the notch and home bar, so the safe-area insets count; on Android it shrinks above the keyboard. */
export const viewport: Viewport = { viewportFit: "cover", interactiveWidget: "resizes-content" };

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} antialiased`}
      suppressHydrationWarning
    >
      <head>
        {/* Blocking: applies the saved look before first paint, so a reload never flashes the default.
            Plain <script> in <head> per https://nextjs.org/docs/app/guides/preventing-flash-before-hydration#themes —
            NOT next/script (its beforeInteractive wrapper re-renders a <script> on the client, which is
            exactly what React 19 warns about). Attributes set here persist across client navigations. */}
        <script dangerouslySetInnerHTML={{ __html: appearanceBootScript() }} />
        <script dangerouslySetInnerHTML={{ __html: orbitBootScript() }} />
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(siteJsonLd) }} />
      </head>
      <body>
        <ThemeProvider>
          <TooltipProvider><WebChatHost>{children}</WebChatHost></TooltipProvider>
        <ConfirmHost />
        </ThemeProvider>
        <div id="portal" />
      </body>
    </html>
  );
}
