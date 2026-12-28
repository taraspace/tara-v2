import { Heart } from "lucide-react";

import { LETTER } from "@/lib/orbit/sister-letter";

/** The letter behind the secret words in the apps search. */
export function SisterLetter() {
  return <article aria-label="A letter to Tara" className="space-y-4 rounded-xl border border-border bg-card px-5 py-6 text-sm leading-7 text-foreground motion-safe:animate-in motion-safe:fade-in motion-safe:duration-500 @md:px-8 @md:py-8">
    <Heart className="size-5 text-accent" aria-hidden="true" />
    <p className="text-base font-medium">{LETTER.to}</p>
    {LETTER.lines.map((line) => <p key={line} className="text-pretty">{line}</p>)}
    <p>{LETTER.close}<br /><span className="text-base font-medium">{LETTER.from}</span></p>
  </article>;
}
