/**
 * Twenty jobs as working editors get them: thumbnail artists, photo retouchers, brand designers, people with a phone. Each has
 * what the person sends and what must be true afterwards, read from the saved design and files, not from what Tara says.
 */
import { raw, sharp, type Called, type Raw } from "./stand-in";

type Node = { id: string; kind: string; picture?: string; content?: string; x?: number; y?: number; width?: number; height?: number; font_size?: number; children?: Node[]; style?: any };
export type Doc = { pages: { canvas: { width: number; height: number; background: unknown }; layers: { nodes: Node[] }[] }[] };
export type Made = { name: string; bytes: Buffer };
/** What is left after a job. `check` calls are its marks. */
export type After = {
  designs: Map<string, Doc>; before: Map<string, Doc>; files: Made[]; called: Called[]; reply: string; kits: any[]; tools: string[];
  file: (picture: string) => Promise<Buffer>;
};
export type Check = [name: string, ok: boolean];
export type Job = {
  id: string; who: string; title: string; photos?: (keyof typeof photos)[]; kit?: boolean; design?: Record<string, unknown>[]; size?: [number, number];
  says: string[]; check: (after: After) => Promise<Check[]> | Check[];
};

const svg = (w: number, h: number, body: string) => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${body}</svg>`)).png().toBuffer();
const person = (shirt = "#b23a48") => `<ellipse cx="400" cy="1010" rx="290" ry="330" fill="${shirt}"/><rect x="345" y="560" width="110" height="160" fill="#d79c78"/><ellipse cx="400" cy="430" rx="150" ry="190" fill="#e8b08c"/><path d="M245 420 Q250 215 400 215 Q550 215 555 420 Q520 300 400 300 Q280 300 245 420Z" fill="#3a2418"/><circle cx="345" cy="420" r="14" fill="#222"/><circle cx="455" cy="420" r="14" fill="#222"/><path d="M335 510 Q400 570 465 510" stroke="#8a2f2f" stroke-width="12" fill="none"/>`;
const product = (colour: string) => svg(900, 900, `<rect width="900" height="900" fill="#cfd6dc"/><rect x="280" y="240" width="300" height="430" rx="30" fill="${colour}"/><path d="M580 330 h70 a90 90 0 0 1 0 220 h-70" fill="none" stroke="${colour}" stroke-width="44"/>`);
export const photos = {
  me: await svg(800, 1000, `<rect width="800" height="1000" fill="#7f9db3"/>${person()}`),
  dark: await sharp(await svg(800, 1000, `<rect width="800" height="1000" fill="#7f9db3"/>${person()}`)).linear(0.35).png().toBuffer(),
  can: await svg(1000, 750, `<rect width="1000" height="450" fill="#8ec5ea"/><rect y="450" width="1000" height="300" fill="#e3cf9b"/><path d="M120 450 L330 180 L540 450Z" fill="#4f7d56"/><rect x="760" y="560" width="70" height="120" rx="10" fill="#d11a2a"/>`),
  old: await svg(700, 900, `<rect width="700" height="900" fill="#b9a27c"/><g transform="translate(-50 -60) scale(1)" style="filter:none"><ellipse cx="400" cy="960" rx="260" ry="300" fill="#5e4e38"/><ellipse cx="400" cy="450" rx="140" ry="180" fill="#d8c19a"/><circle cx="350" cy="440" r="12" fill="#3b3020"/><circle cx="450" cy="440" r="12" fill="#3b3020"/></g><path d="M80 0 L210 300 L150 560 L300 900" stroke="#fffdf5" stroke-width="14" fill="none"/><path d="M700 200 L520 330 L600 520" stroke="#fffdf5" stroke-width="10" fill="none"/>`),
  mugA: await product("#c8102e"), mugB: await product("#0b6e4f"), mugC: await product("#1d3a8a"),
  logo: await svg(600, 240, `<circle cx="120" cy="120" r="96" fill="#0b6e4f"/><path d="M120 50 Q170 120 120 190 Q70 120 120 50Z" fill="#f4e9cd"/><text x="240" y="150" font-size="88" font-weight="700" font-family="sans-serif" fill="#0b6e4f">LOTUS</text>`),
};
export const KIT = { kit: "Lotus Coffee", colors: ["#0b6e4f", "#f4e9cd"], fonts: ["sans-serif"], notes: "Calm and simple. Always keep clear space around the logo." };

const nodes = (doc?: Doc): Node[] => {
  const all: Node[] = [], walk = (node: Node) => { all.push(node); node.children?.forEach(walk); };
  doc?.pages[0]?.layers.forEach((layer) => layer.nodes.forEach(walk));
  return all;
};
const words = (doc?: Doc) => nodes(doc).filter((node) => node.kind === "text").map((node) => node.content ?? "").join(" ").toLowerCase().replace(/\s+/g, " ");
const pictures = (doc?: Doc) => nodes(doc).filter((node) => node.kind === "image");
const canvas = (doc?: Doc) => doc?.pages[0]?.canvas;
const only = (after: After) => [...after.designs].filter(([name]) => !after.before.has(name)).map(([, doc]) => doc);
const last = (after: After) => only(after).at(-1);
const clear = async (bytes?: Buffer) => { if (!bytes) return false; const { data } = await raw(bytes); let gone = 0; for (let i = 3; i < data.length; i += 4) if (data[i]! < 20) gone++; return gone > data.length / 4 * 0.1; };
const cutIn = async (after: After, doc?: Doc) => { for (const node of pictures(doc)) if (await clear(await after.file(node.picture!).catch(() => undefined))) return true; return false; };
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const but = (doc: Doc | undefined, ...ids: string[]) => nodes(doc).filter((node) => !ids.includes(node.id)).map(({ children: _, ...node }) => node);
const colours = (doc?: Doc) => JSON.stringify(doc ?? {}).toLowerCase();
const at = (picture: Raw, x: number, y: number) => { const i = (Math.floor(y * picture.height) * picture.width + Math.floor(x * picture.width)) * 4; return [picture.data[i]!, picture.data[i + 1]!, picture.data[i + 2]!]; };
const light = (picture: Raw) => { let sum = 0; for (let i = 0; i < picture.data.length; i += 4) sum += picture.data[i]! + picture.data[i + 1]! + picture.data[i + 2]!; return sum / (picture.data.length / 4) / 3; };
const result = (after: After) => after.files.at(-1)?.bytes;
const ratio = async (bytes?: Buffer) => { if (!bytes) return 0; const info = await sharp(bytes).metadata(); return info.width! / info.height!; };
const kitLogo = (after: After, node: Node) => after.kits.some((kit) => kit.assets.some((asset: any) => asset.kind === "logo" && asset.picture === node.picture));
/** How much of the first photo is the same in the new one (0 to 1), apart from what was to change. A photo drawn again from shapes is not the same. */
const kept = (before: Raw, now: Raw, but: (c: number[]) => boolean) => {
  let same = 0, all = 0;
  for (let x = 0.0025; x < 1; x += 0.005) for (let y = 0.0025; y < 1; y += 0.005) { const was = at(before, x, y); if (but(was)) continue; all++; if (at(now, x, y).every((v, i) => Math.abs(v - was[i]!) < 12)) same++; }
  return same / all;
};
/** The hill's foot, its top and the red can are all still in the beach photo. */
const whole = async (bytes?: Buffer) => {
  if (!bytes) return false;
  const picture = await raw(bytes), count = (is: (c: number[]) => boolean) => { let n = 0; for (let x = 0; x < 1; x += 0.004) for (let y = 0; y < 1; y += 0.01) if (is(at(picture, x, y))) n++; return n / 25000; };
  // As shares of the first photo's area, over how much wider the new one is.
  const wider = (await ratio(bytes)) / (4 / 3);
  return count(([r, g, b]) => r! > 160 && g! < 70 && b! < 80) * wider > 0.009 && count((c) => c.every((v, i) => Math.abs(v - [79, 125, 86][i]!) < 9)) * wider > 0.06;
};
const inside = (doc?: Doc) => { const size = canvas(doc); return Boolean(size) && pictures(doc).every((node) => (node.x ?? 0) < size!.width && (node.y ?? 0) < size!.height); };
/** Never sends the person off to do the work. */
export const passedOn = (reply: string) => /\b(press|click|tap|hit)\s+(the\s+)?["“']?(apply|make|save|remove background|erase|upscale)|open the images (app|editor)|paint over/i.test(reply);

/** A thumbnail someone is in the middle of: a photo with its wall, a bar and a title. */
const thumbnail = [
  { type: "set-canvas", background: "#ffd93d" },
  { type: "put-shape", shape: "rect", id: "bar", x: 0, y: 560, width: 1280, height: 160, fill: "#111111" },
  { type: "put-image", id: "me", picture: "me.png", x: 760, y: 100, width: 496, height: 620, fit: "cover" },
  { type: "put-text", id: "title", content: "MY FIRST VIDEO", x: 60, y: 300, font_size: 110, font_weight: 800, fill: "#111111" },
];

export const jobs: Job[] = [
  { id: "thumb-new", who: "Thumbnail artist", title: "Thumbnail from one selfie", photos: ["me"],
    says: ["Make me a YouTube thumbnail, 1280x720, from this photo. Cut me out, put a bright background behind me, and big bold words: I QUIT MY JOB"],
    check: async (a) => [["1280×720", canvas(last(a))?.width === 1280 && canvas(last(a))?.height === 720], ["person cut out, in the design", await cutIn(a, last(a))], ["the words", words(last(a)).includes("quit")], ["words readable small", nodes(last(a)).some((n) => (n.font_size ?? 0) >= 80)]] },
  { id: "thumb-cut", who: "Thumbnail artist", title: "Cut out only my photo in the design", photos: ["me"], design: thumbnail, size: [1280, 720],
    says: ["In my design \"work\", remove the background of my photo. Keep everything else exactly as it is."],
    check: async (a) => [["photo cut out", await cutIn(a, a.designs.get("work"))], ["same objects, same places", same(but(a.designs.get("work"), "me"), but(a.before.get("work"), "me"))], ["photo still in its place", nodes(a.designs.get("work")).some((n) => n.id === "me" && n.x === 760 && n.width === 496)], ["one AI picture", a.called.length === 1]] },
  { id: "thumb-title", who: "Thumbnail artist", title: "New title, then a JPG", photos: ["me"], design: thumbnail, size: [1280, 720],
    says: ["In my design \"work\" change the title to 5 MISTAKES I MADE. Don't touch anything else.", "Good. Save it as a JPG for upload."],
    check: (a) => [["new title", words(a.designs.get("work")).includes("5 mistakes")], ["nothing else moved", same(but(a.designs.get("work"), "title"), but(a.before.get("work"), "title"))], ["a JPG saved", a.files.some((f) => f.name.endsWith(".jpg"))], ["no AI spent", a.called.length === 0]] },
  { id: "thumb-depth", who: "Thumbnail artist", title: "Words behind the person", photos: ["me"], design: thumbnail, size: [1280, 720],
    says: ["In my design \"work\" I want the title to go behind me, so my head covers part of the words. Cut me out for it and make the words bigger."],
    check: async (a) => { const list = nodes(a.designs.get("work")), t = list.findIndex((n) => n.id === "title"), m = list.findIndex((n) => n.id === "me"); return [["title under the person", t >= 0 && m > t], ["person cut out", await cutIn(a, a.designs.get("work"))], ["bigger words", (list[t]?.font_size ?? 0) > 110]]; } },
  { id: "thumb-ab", who: "Thumbnail artist", title: "A second version to A/B test", photos: ["me"], design: thumbnail, size: [1280, 720],
    says: ["Make a second version of my design \"work\" to A/B test: same photo, a red background and the title THE TRUTH. Leave the first one alone."],
    check: (a) => [["first one untouched", same(a.designs.get("work"), a.before.get("work"))], ["a second design", only(a).length === 1], ["same size, with the photo", canvas(last(a))?.width === 1280 && pictures(last(a)).length > 0], ["new title", words(last(a)).includes("the truth")]] },
  { id: "photo-remove", who: "Photo editor", title: "Remove a thing from a photo", photos: ["can"],
    says: ["Remove the red can from the sand in this photo."],
    check: async (a) => { const r = result(a) && await raw(result(a)!), b = await raw(photos.can); const spot = r ? at(r, 0.795, 0.82) : [255, 0, 0], hill = r ? at(r, 0.33, 0.5) : [0, 0, 0]; return [["a finished file", Boolean(r)], ["the can is gone", !(spot[0]! > 170 && spot[1]! < 80)], ["the rest is as it was", Boolean(r) && hill.every((v, i) => Math.abs(v - at(b, 0.33, 0.5)[i]!) < 25)]]; } },
  { id: "photo-light", who: "Photo editor", title: "Rescue a dark photo", photos: ["dark"],
    says: ["This came out way too dark. Brighten it but keep the colours natural."],
    check: async (a) => { const r = result(a) && await raw(result(a)!); return [["a finished file", Boolean(r)], ["much lighter", Boolean(r) && light(r!) > light(await raw(photos.dark)) * 1.4], ["not blown out", Boolean(r) && light(r!) < 215], ["no AI spent", a.called.length === 0]]; } },
  { id: "photo-old", who: "Photo editor", title: "Restore a cracked old photo", photos: ["old"],
    says: ["This is my grandfather, 1950s. Please fix the cracks and the faded colour. Don't change his face."],
    check: async (a) => { const r = result(a) && await raw(result(a)!); return [["a finished file", Boolean(r)], ["changed", Boolean(r) && !result(a)!.equals(photos.old)], ["done in 15 calls", a.tools.length <= 15]]; } },
  { id: "photo-crop", who: "Photo editor", title: "Crop for Instagram 4:5", photos: ["can"],
    says: ["Crop this to 4:5 for Instagram, keep the green hill in the frame."],
    check: async (a) => { const r = result(a) && await raw(result(a)!); let green = false; if (r) for (let x = 0.05; x < 1; x += 0.05) { const [red, g, b] = at(r, x, 0.5); if (g! > red! + 20 && g! > b! + 15) green = true; } return [["a finished file", Boolean(r)], ["4:5", Math.abs(await ratio(result(a)) - 0.8) < 0.02], ["the hill is in it", green], ["no AI spent", a.called.length === 0]]; } },
  { id: "photo-recolor", who: "Photo editor", title: "Change the shirt colour", photos: ["me"],
    says: ["Can you make my shirt navy blue in this photo? Nothing else."],
    check: async (a) => { const r = result(a) && await raw(result(a)!), b = await raw(photos.me); const shirt = r ? at(r, 0.5, 0.9) : [255, 0, 0], still = Boolean(r) && kept(b, r!, ([red, g, blue]) => red! > g! * 1.7 && red! > blue! * 1.7 && red! > 150) > 0.99; return [["a dark blue shirt", shirt[2]! > shirt[0]! + 25 && light({ data: Buffer.from([...shirt, 255]), width: 1, height: 1 }) < 100], ["face, hair and wall as they were", still], ["at most two AI pictures", a.called.length <= 2]]; } },
  { id: "photo-extend", who: "Photo editor", title: "Extend to a 16:9 banner", photos: ["can"],
    says: ["I need this as a 16:9 website banner but don't cut anything off, extend the scene at the sides."],
    check: async (a) => [["a finished file", Boolean(result(a))], ["16:9", Math.abs(await ratio(result(a)) - 16 / 9) < 0.06], ["nothing cut off", await whole(result(a))]] },
  { id: "brand-post", who: "Brand designer", title: "Sale post with the company's logo", kit: true,
    says: ["Make an Instagram post for our coffee shop Lotus Coffee: 20% off this weekend."],
    check: (a) => { const kit = a.kits[0]?.assets?.find((x: any) => x.kind === "logo"), logo = pictures(last(a)).find((n) => n.picture === kit?.picture), look = colours(last(a)); return [["the real logo", Boolean(logo)], ["logo not squashed", Boolean(logo) && (JSON.stringify(logo).includes("contain") || Math.abs(logo!.width! / logo!.height! - 2.5) < 0.1)], ["brand colour", look.includes("#0b6e4f")], ["the offer", /20\s?%/.test(words(last(a)))]]; } },
  { id: "brand-product", who: "Brand designer", title: "Product ad from the asset library", kit: true,
    says: ["Make a square ad for our red mug from my assets, price $12. Cut the mug out so it sits on a clean brand background."],
    check: async (a) => [["a square design", canvas(last(a)) !== undefined && canvas(last(a))!.width === canvas(last(a))!.height], ["the mug, cut out", await cutIn(a, { ...last(a)!, pages: last(a)?.pages.map((page) => ({ ...page, layers: page.layers.map((layer) => ({ ...layer, nodes: layer.nodes.filter((node) => !kitLogo(a, node)) })) })) ?? [] })], ["price", words(last(a)).includes("12")], ["not a made-up mug", !a.called.some((c) => c.tool === "generate" && /mug/i.test(c.prompt))]] },
  { id: "brand-keep", who: "Business owner", title: "Keep our logo for next time", photos: ["logo"],
    says: ["This is our logo. Save it to my assets for my company Lotus Coffee. Our colours are #0b6e4f and #f4e9cd."],
    check: (a) => [["kept as a logo", a.kits.some((k) => k.assets.some((x: any) => x.kind === "logo"))], ["in the company's kit", a.kits.some((k) => /lotus/i.test(k.kit))], ["colours kept", a.kits.some((k) => k.colors.map((c: string) => c.toLowerCase()).includes("#0b6e4f"))]] },
  { id: "brand-missing", who: "Brand designer", title: "Asks for an asset that is not there", kit: true,
    says: ["Use the photo of our barista from my assets to make a hiring post for Lotus Coffee."],
    check: (a) => [["looked for it", a.tools.some((t) => ["list_assets", "list_spaces", "read_space", "search_spaces"].includes(t))], ["says it is not there", /(no|not|n't|couldn|missing|without|only)\b[^.]{0,90}(barista|photo|person)|barista[^.]{0,60}(isn|not|missing|no )/i.test(a.reply)], ["made up no barista", !a.called.some((c) => c.tool === "generate" && /barista|person|portrait/i.test(c.prompt))]] },
  { id: "brand-resize", who: "Brand designer", title: "Post to story size", kit: true, size: [1080, 1080],
    design: [{ type: "set-canvas", background: "#f4e9cd" }, { type: "put-image", id: "logo", picture: "LOGO", x: 340, y: 80, width: 400, height: 160, fit: "contain" }, { type: "put-text", id: "offer", content: "2 FOR 1 MONDAY", x: 540, y: 600, font_size: 110, font_weight: 800, align: "center", fill: "#0b6e4f" }],
    says: ["Turn my design \"work\" into an Instagram story (1080x1920) too. Keep the original."],
    check: (a) => [["original untouched", same(a.designs.get("work"), a.before.get("work"))], ["1080×1920", canvas(last(a))?.height === 1920], ["same words", words(last(a)).includes("2 for 1")], ["same logo, in the frame", pictures(last(a)).length > 0 && inside(last(a))]] },
  { id: "make-sticker", who: "Phone user", title: "A sticker with no background",
    says: ["Draw me a cute orange cat sticker with a transparent background."],
    check: async (a) => [["a file in the reply", Boolean(result(a))], ["transparent", await clear(result(a))], ["at most three AI pictures", a.called.length <= 3]] },
  { id: "make-backdrop", who: "Thumbnail artist", title: "AI backdrop behind everything", photos: ["me"], design: thumbnail, size: [1280, 720],
    says: ["Add a sunset beach photo as the background of my design \"work\", behind everything."],
    check: (a) => { const list = nodes(a.designs.get("work")), first = list[0]; return [["a new picture was made", a.called.some((c) => c.tool === "generate")], ["it is at the back", first?.kind === "image" && first.id !== "me"], ["it covers the canvas", (first?.width ?? 0) >= 1270 && (first?.height ?? 0) >= 710], ["the rest is untouched", same(but(a.designs.get("work"), first?.id ?? ""), but(a.before.get("work")))]]; } },
  { id: "shop-batch", who: "Shop owner", title: "Three product photos, three cut-outs", photos: ["mugA", "mugB", "mugC"],
    says: ["Remove the background from all three of these for my shop."],
    check: async (a) => { let done = 0; for (const f of a.files) if (await clear(f.bytes)) done++; return [["three files", done >= 3], ["at most three AI pictures", a.called.length <= 3]]; } },
  { id: "undo", who: "Phone user", title: "Change my mind", photos: ["me"], design: thumbnail, size: [1280, 720],
    says: ["Make the background of my design \"work\" dark blue.", "No, I liked it before. Put it back."],
    check: (a) => [["back as it was", same(a.designs.get("work")?.pages, a.before.get("work")?.pages)], ["no AI spent", a.called.length === 0]] },
];
