import { appsClient } from "@/lib/orbit/apps-client";

/** What an asset is, in the core's words and the person's (`KINDS` in `crates/design/src/assets.rs`). */
export const KINDS = [["logo", "Logo"], ["product", "Product"], ["photo", "Photo"], ["person", "Person"], ["background", "Background"], ["icon", "Icon"], ["other", "Other"]] as const;
export type AssetKind = (typeof KINDS)[number][0];
export type Asset = { id: string; name: string; kind: AssetKind; about: string; picture: string; width: number; height: number; seeThrough: boolean; colors: string[] };
export type Kit = { kit: string; colors: string[]; fonts: string[]; notes: string; /** Tara uses it without being asked; one kit at most. */ everyTime?: boolean; assets: Asset[] };

const run = async <T>(action: string, input: Record<string, unknown>, yes = false) => (await appsClient.run("design", action, input, yes ? { yes } : {})).result as T;

/** The person's own logos and pictures: the same actions Tara has as tools. */
export const assetsClient = {
  list: () => run<{ kits: Kit[] }>("list_assets", {}),
  add: (asset: { picture: string; kit: string; name: string; kind: AssetKind; about?: string }) => run<Asset>("add_asset", asset),
  setKit: (kit: { kit: string; colors?: string[]; fonts?: string[]; notes?: string; everyTime?: boolean }) => run("set_kit", kit),
  drop: (id: string) => run("delete_asset", { id }, true),
};

/** The words a picture model is given so a picture made here fits the brand. The logo is laid on after: models draw it wrong. */
export const inBrand = (prompt: string, kit: Kit) => (kit.colors.length ? `${prompt.trim()}\n\nWhere it fits, use these brand colours: ${kit.colors.slice(0, 6).join(", ")}. Draw no logo and no words.` : prompt.trim()).slice(0, 2000);

/** Font names as typed, by commas: at most six, each once. */
export const fontList = (text: string) => [...new Set(text.split(",").map((name) => name.trim().slice(0, 60)).filter(Boolean))].slice(0, 6);
