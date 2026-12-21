/**
 * AstroGuru — a Tara Factory app.
 *
 * A person uploads birth details through the form; the app finds their sun sign in its dataset, stores the
 * profile and reading in their own app-scoped storage, and returns the reading. No raw core tables, no keys:
 * only the declared `identity` and `storage` capabilities, and `askFirst: true` on the action that saves data.
 */
import { defineApp } from "@tara/app-sdk";

import dataset from "./data/signs.json";

type Sign = { name: string; from: number[]; to: number[]; element: string; traits: string[] };
type Profile = { name: string; birthDate: string; birthTime?: string; birthPlace?: string; sign: string; element: string; traits: string[]; savedAt: string };
type Reading = { id: string; title: string; summary: string; traits: string[]; element: string; datasetVersion: string };

function findSign(month: number, day: number): Sign {
  for (const sign of dataset.signs as Sign[]) {
    const [fm, fd] = sign.from;
    const [tm, td] = sign.to;
    if (fm <= tm ? (month === fm && day >= fd) || (month === tm && day <= td) || (month > fm && month < tm) : (month === fm && day >= fd) || (month === tm && day <= td) || month > fm || month < tm) return sign;
  }
  return dataset.signs[0] as Sign;
}

function parseDate(value: string): { year: number; month: number; day: number } {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) throw new Error("Use a date like 1995-08-24.");
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) throw new Error("That date is not valid.");
  return { year, month, day };
}

function cleanText(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value.replace(/\s+/g, " ").trim().slice(0, max);
}

function readingFor(sign: Sign, profile: { name: string; birthPlace?: string }): Reading {
  const today = new Date().toISOString().slice(0, 10);
  const elementNote: Record<string, string> = {
    Fire: "Take one clear action today instead of waiting for a perfect moment.",
    Earth: "Small steady steps and a tidy space will carry the day.",
    Air: "Say the idea out loud; a conversation opens a useful door.",
    Water: "Trust the first feeling, then give it a calm plan.",
  };
  return {
    id: `astroguru:${today}:${sign.name.toLowerCase()}`,
    title: `${profile.name || "Friend"}, your ${sign.name} reading for ${today}`,
    summary: `Sun in ${sign.name} (${sign.element}). ${sign.traits.join(", ")}. ${elementNote[sign.element] ?? "Move at your own pace."}`,
    traits: sign.traits,
    element: sign.element,
    datasetVersion: dataset.version,
  };
}

export default defineApp({
  manifest: {
    id: "astroguru",
    name: "AstroGuru",
    description: "Upload your birth details and get an astrology reading from a curated sign dataset.",
    keywords: ["astrology", "horoscope", "birth chart", "zodiac", "sign"],
    group: "more",
    icon: "Sparkles",
    capabilities: ["identity", "storage"],
  },
  actions: [
    {
      action: "submit",
      description: "Save the person's birth details and return their astrology reading.",
      askFirst: true,
      show: "reading.id",
      inputSchema: {
        type: "object",
        properties: {
          name: { type: "string", maxLength: 80, description: "What the reading should call you." },
          birthDate: { type: "string", description: "YYYY-MM-DD" },
          birthTime: { type: "string", maxLength: 20, description: "Optional HH:MM" },
          birthPlace: { type: "string", maxLength: 120, description: "City or place of birth." },
        },
        required: ["name", "birthDate"],
        additionalProperties: false,
      },
      run: async (input, ctx) => {
        const name = cleanText(input.name, 80);
        if (!name) throw new Error("Tell me your name for the reading.");
        const birthDate = cleanText(input.birthDate, 10);
        const { month, day } = parseDate(birthDate);
        const sign = findSign(month, day);
        const profile: Profile = {
          name,
          birthDate,
          birthTime: cleanText(input.birthTime, 20) || undefined,
          birthPlace: cleanText(input.birthPlace, 120) || undefined,
          sign: sign.name,
          element: sign.element,
          traits: sign.traits,
          savedAt: new Date().toISOString(),
        };
        const reading = readingFor(sign, profile);
        await ctx.request("storage", "put", { collection: "profiles", key: ctx.account, value: profile });
        await ctx.request("storage", "put", { collection: "readings", key: `${ctx.account}:${reading.id}`, value: reading });
        return { profile, reading };
      },
    },
    {
      action: "reading",
      description: "Read the person's latest saved astrology reading.",
      askFirst: false,
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      run: async (_input, ctx) => {
        const profile = (await ctx.request("storage", "get", { collection: "profiles", key: ctx.account })) as Profile | null;
        if (!profile) throw new Error("No profile yet. Submit your birth details first.");
        const sign = findSign(Number(profile.birthDate.slice(5, 7)), Number(profile.birthDate.slice(8, 10)));
        return { profile, reading: readingFor(sign, profile) };
      },
    },
  ],
});
