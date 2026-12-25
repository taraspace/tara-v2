import { designApps } from "@/lib/images/design";

/** What an asset is, in the core's words and the person's (`KINDS` in `crates/design/src/assets.rs`). */
export const KINDS = [["logo", "Logo"], ["product", "Product"], ["photo", "Photo"], ["person", "Person"], ["background", "Background"], ["icon", "Icon"], ["other", "Other"]] as const;
export type AssetKind = (typeof KINDS)[number][0];
export type Asset = { id: string; name: string; kind: AssetKind; about: string; picture: string; width: number; height: number; seeThrough: boolean; colors: string[] };
export type Kit = { kit: string; colors: string[]; fonts: string[]; notes: string; assets: Asset[] };

const run = async <T>(action: string, input: Record<string, unknown>, yes = false) => (await designApps.run("design", action, input, yes ? { yes } : {})).result as T;

/** The person's own logos and pictures: the same actions Tara has as tools. */
export const assetsClient = {
  list: () => run<{ kits: Kit[] }>("list_assets", {}),
  add: (asset: { picture: string; kit: string; name: string; kind: AssetKind; about?: string }) => run<Asset>("add_asset", asset),
  setKit: (kit: { kit: string; colors?: string[]; fonts?: string[]; notes?: string }) => run("set_kit", kit),
  drop: (id: string) => run("delete_asset", { id }, true),
};
