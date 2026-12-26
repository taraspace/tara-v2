import { Newsreader } from "next/font/google";

import { ForestLanding } from "@/components/marketing/landing/forest/forest-landing";

const newsreader = Newsreader({ subsets: ["latin"], style: ["normal", "italic"], variable: "--font-landing-serif" });

export default function Home() {
  return <div className={newsreader.variable}><ForestLanding /></div>;
}
