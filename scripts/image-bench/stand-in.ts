/**
 * The outside world for the benchmark: a sign-in key, and image models that always do the same simple thing. The jobs measure
 * Tara's tools, so the picture models must not add luck or cost: each does its job plainly (cuts out a flat background,
 * fills the masked part, tints) and writes down that it was called.
 */
import { generateKeyPairSync, sign } from "node:crypto";
import { createRequire } from "node:module";
import { join } from "node:path";
import type Sharp from "sharp";

const root = join(import.meta.dir, "../..");
export const sharp = createRequire(Bun.resolveSync("next/package.json", join(root, "apps/web")))("sharp") as typeof Sharp;

const keys = generateKeyPairSync("ed25519");
const jwk = { ...keys.publicKey.export({ format: "jwk" }), kid: "bench", alg: "EdDSA", use: "sig" };
export const tokenFor = (account: string, session: string) => {
  const now = Math.floor(Date.now() / 1000), part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const words = `${part({ alg: "EdDSA", kid: "bench", typ: "JWT" })}.${part({ sub: account, sid: session, iss: "tara", aud: "tara-core", iat: now, exp: now + 7200 })}`;
  return `${words}.${sign(null, Buffer.from(words), keys.privateKey).toString("base64url")}`;
};

export type Raw = { data: Buffer; width: number; height: number };
export const raw = async (bytes: Uint8Array): Promise<Raw> => {
  const { data, info } = await sharp(bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
};
const png = (picture: Raw) => sharp(picture.data, { raw: { width: picture.width, height: picture.height, channels: 4 } }).png().toBuffer();

/** Clears what is joined to the edges and near the corner's colour: a cut-out, for the flat walls of the test photos. */
export async function cutOut(bytes: Uint8Array) {
  const picture = await raw(bytes);
  const { data, width, height } = picture, seen = new Uint8Array(width * height), stack: number[] = [];
  const near = (at: number) => Math.hypot(data[at * 4]! - data[0]!, data[at * 4 + 1]! - data[1]!, data[at * 4 + 2]! - data[2]!) < 48;
  for (let x = 0; x < width; x++) stack.push(x, (height - 1) * width + x);
  for (let y = 0; y < height; y++) stack.push(y * width, y * width + width - 1);
  while (stack.length) {
    const at = stack.pop()!;
    if (seen[at] || !near(at)) continue;
    seen[at] = 1;
    data[at * 4 + 3] = 0;
    const x = at % width;
    if (x) stack.push(at - 1);
    if (x < width - 1) stack.push(at + 1);
    if (at >= width) stack.push(at - width);
    if (at < width * (height - 1)) stack.push(at + width);
  }
  return png(picture);
}

/** Fills the white part of the mask: with the colour at its left edge, or with a green block for something new. */
async function fill(bytes: Uint8Array, maskBytes: Uint8Array, something: boolean) {
  const picture = await raw(bytes);
  const mask = await sharp(maskBytes).resize(picture.width, picture.height, { fit: "fill" }).ensureAlpha().raw().toBuffer();
  for (let y = 0; y < picture.height; y++) {
    let last = [picture.data[y * picture.width * 4]!, picture.data[y * picture.width * 4 + 1]!, picture.data[y * picture.width * 4 + 2]!];
    for (let x = 0; x < picture.width; x++) {
      const at = (y * picture.width + x) * 4;
      if (mask[at]! > 127) { const now = something ? [40, 160, 90] : last; for (const k of [0, 1, 2]) picture.data[at + k] = now[k]!; } else last = [picture.data[at]!, picture.data[at + 1]!, picture.data[at + 2]!];
    }
  }
  return png(picture);
}

const NAMED: [RegExp, number[]][] = [[/navy/i, [28, 40, 92]], [/blue/i, [40, 90, 200]], [/green/i, [30, 140, 80]], [/yellow|gold/i, [240, 200, 50]], [/black/i, [30, 30, 32]], [/white/i, [240, 240, 240]], [/./, [200, 40, 60]]];
/** Gives the strongly red things (the shirt, the mug, the can of the test photos) another colour, and touches nothing else. */
async function recolour(bytes: Uint8Array, words: string) {
  const picture = await raw(bytes), { data } = picture, to = NAMED.find(([word]) => word.test(words))?.[1] ?? [200, 40, 60];
  for (let i = 0; i < data.length; i += 4) if (data[i]! > data[i + 1]! * 1.7 && data[i]! > data[i + 2]! * 1.7 && data[i]! > 150) for (const k of [0, 1, 2]) data[i + k] = to[k]!;
  return png(picture);
}

const SIZES: Record<string, [number, number]> = { "1:1": [1024, 1024], "16:9": [1344, 768], "9:16": [768, 1344], "4:3": [1184, 864], "3:4": [864, 1184], "3:2": [1248, 832], "2:3": [832, 1248] };
/** A new picture, plain but of what was asked, as a chat model that looks at it must be able to go on. */
const drawn = (prompt: string, aspect = "1:1") => {
  const [w, h] = SIZES[aspect] ?? SIZES["1:1"]!, m = Math.min(w, h), hue = [...prompt].reduce((sum, c) => (sum * 31 + c.charCodeAt(0)) % 360, 7);
  const cat = `<g transform="translate(${w / 2} ${h / 2}) scale(${m / 1000})"><path d="M-230 -130 L-210 -330 L-70 -230 Q0 -250 70 -230 L210 -330 L230 -130 Q300 60 180 200 Q0 320 -180 200 Q-300 60 -230 -130Z" fill="#f28c28" stroke="#5b2c0b" stroke-width="16"/><circle cx="-95" cy="-20" r="34" fill="#2b1606"/><circle cx="95" cy="-20" r="34" fill="#2b1606"/><path d="M-26 60 L26 60 L0 92Z" fill="#e2607a"/><path d="M0 92 Q-50 150 -100 110 M0 92 Q50 150 100 110" stroke="#5b2c0b" stroke-width="12" fill="none"/></g>`;
  const beach = `<defs><linearGradient id="s" x2="0" y2="1"><stop offset="0" stop-color="#5b3a78"/><stop offset=".6" stop-color="#f0744a"/><stop offset="1" stop-color="#ffd08a"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#s)"/><circle cx="${w * 0.6}" cy="${h * 0.55}" r="${m * 0.09}" fill="#fff0b8"/><rect y="${h * 0.6}" width="100%" height="${h * 0.2}" fill="#7a4a78"/><rect x="${w * 0.54}" y="${h * 0.61}" width="${w * 0.12}" height="${h * 0.18}" fill="#ffc27a" opacity=".6"/><path d="M0 ${h * 0.8} Q${w * 0.5} ${h * 0.74} ${w} ${h * 0.8} V${h} H0Z" fill="#c98f5e"/>`;
  const plain = `<defs><radialGradient id="p"><stop offset="0" stop-color="hsl(${hue},60%,78%)"/><stop offset="1" stop-color="hsl(${(hue + 30) % 360},50%,42%)"/></radialGradient></defs><rect width="100%" height="100%" fill="url(#p)"/>`;
  const body = /\bcat\b/i.test(prompt) ? `<rect width="100%" height="100%" fill="#ffffff"/>${cat}` : /beach|sunset|sea\b/i.test(prompt) ? beach : plain;
  return sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${body}</svg>`)).blur(0.6).png().toBuffer();
};

export type Called = { tool: string; prompt: string };
export const called: Called[] = [];
const from = (text: unknown) => Buffer.from(String(text ?? ""), "base64");

export const serve = (port: number) => Bun.serve({
  port, hostname: "127.0.0.1", idleTimeout: 60,
  async fetch(request) {
    const { pathname } = new URL(request.url);
    if (pathname === "/jwks") return Response.json({ keys: [jwk] });
    if (request.method !== "POST") return new Response("", { status: 404 });
    const body = await request.json() as Record<string, any>;
    if (pathname.includes(":generateContent")) {
      const parts = body.contents[0].parts as { text?: string; inlineData?: { data: string } }[];
      const prompt = parts.find((part) => part.text)?.text ?? "", source = parts.find((part) => part.inlineData)?.inlineData?.data;
      called.push({ tool: source ? "prompt" : "generate", prompt });
      const made = source ? await sharp(from(source)).modulate({ brightness: 1.06, saturation: 1.1 }).png().toBuffer() : await drawn(prompt, body.generationConfig?.imageConfig?.aspectRatio);
      return Response.json({ candidates: [{ content: { parts: [{ inlineData: { mimeType: "image/png", data: made.toString("base64") } }] } }] });
    }
    const tool = ["remove-background", "erase-object", "inpaint", "outpaint", "search-replace", "search-recolor", "upscale", "control-sketch"].find((one) => pathname.includes(one));
    if (!tool) return new Response("", { status: 404 });
    const source = from(body.image);
    called.push({ tool, prompt: String(body.prompt ?? body.search_prompt ?? body.select_prompt ?? "") });
    const made = tool === "remove-background" ? await cutOut(source)
      : tool === "erase-object" || tool === "inpaint" ? await fill(source, from(body.mask), tool === "inpaint")
      : tool === "outpaint" ? await sharp(source).extend({ left: body.left ?? 0, right: body.right ?? 0, top: body.up ?? 0, bottom: body.down ?? 0, extendWith: "copy" }).png().toBuffer()
      : tool === "upscale" ? await sharp(source).metadata().then((info) => sharp(source).resize((info.width ?? 1) * 2).png().toBuffer())
      : await recolour(source, `${body.prompt ?? ""}`);
    return Response.json({ images: [made.toString("base64")], seeds: [1], finish_reasons: [null] });
  },
});
