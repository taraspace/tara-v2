"use client";

import { TEAM_COLOURS, type TeamColour } from "@tara/sdk";
import { Check } from "lucide-react";

export function ColourPick({ value, onChange }: { value: string; onChange: (colour: TeamColour) => void }) {
  return <div role="group" aria-label="Colour" className="flex flex-wrap gap-1.5">
    {TEAM_COLOURS.map((colour) => <button key={colour} type="button" data-team-colour={colour} aria-label={colour} title={colour} aria-pressed={value === colour} onClick={() => onChange(colour)} className="grid size-11 place-items-center rounded-full bg-accent text-accent-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background">
      {value === colour ? <Check className="size-5" aria-hidden="true" /> : null}
    </button>)}
  </div>;
}
