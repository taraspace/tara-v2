import { auditClient, type AuditResult, type DeepPicture } from "@/lib/audit/client";

/**
 * A deep audit as a PDF file, made in the browser. Each page is drawn on a canvas and kept as a picture, so every
 * language the browser can show (Thai and Burmese too) comes out right with no fonts to ship and no PDF library. The
 * words in it cannot be selected.
 */
const WIDTH = 1240; // A4 at 150 dots an inch
const HEIGHT = 1754;
const MARGIN = 90;
const INNER = WIDTH - 2 * MARGIN;
const BOTTOM = HEIGHT - MARGIN - 20;
const SHARP = 1.5;
/** Paper is white in every theme, so these are not the app's colours. */
const INK = "#18181b", SOFT = "#5f5f69", LINE = "#d9d9de", RED = "#b91c1c", AMBER = "#a16207", GREEN = "#15803d";
const LEVEL = { high: { label: "High", color: RED }, medium: { label: "Medium", color: AMBER }, low: { label: "Low", color: SOFT } } as const;
const scoreColor = (score: number) => (score >= 80 ? GREEN : score >= 50 ? AMBER : RED);

export type PageImage = { jpeg: Uint8Array; width: number; height: number };

/** A PDF whose pages are JPEG pictures, each filling an A4 page. */
export function pdfOf(pages: PageImage[]): Uint8Array<ArrayBuffer> {
  const encoder = new TextEncoder();
  const parts: Uint8Array[] = [];
  const offsets: number[] = [];
  let size = 0;
  const add = (part: string | Uint8Array) => {
    const bytes = typeof part === "string" ? encoder.encode(part) : part;
    parts.push(bytes);
    size += bytes.length;
  };
  const object = (id: number, dictionary: string, stream?: string | Uint8Array) => {
    offsets[id] = size;
    add(`${id} 0 obj\n${dictionary}\n`);
    if (stream !== undefined) { add("stream\n"); add(stream); add("\nendstream\n"); }
    add("endobj\n");
  };
  add("%PDF-1.4\n");
  object(1, "<< /Type /Catalog /Pages 2 0 R >>");
  object(2, `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, n) => `${3 + n * 3} 0 R`).join(" ")}] >>`);
  pages.forEach((page, n) => {
    const id = 3 + n * 3;
    const draw = "q 595 0 0 842 0 0 cm /P Do Q";
    object(id, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /P ${id + 1} 0 R >> >> /Contents ${id + 2} 0 R >>`);
    object(id + 1, `<< /Type /XObject /Subtype /Image /Width ${page.width} /Height ${page.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.jpeg.length} >>`, page.jpeg);
    object(id + 2, `<< /Length ${draw.length} >>`, draw);
  });
  const start = size;
  const count = 3 + pages.length * 3;
  add(`xref\n0 ${count}\n0000000000 65535 f \n${offsets.slice(1).map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")}`);
  add(`trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`);
  const file = new Uint8Array(size);
  let at = 0;
  for (const part of parts) { file.set(part, at); at += part.length; }
  return file;
}

/** How many columns a tall screenshot is cut into so that it fits `room` (its height for each unit of page width). */
export function columnsFor(width: number, height: number, room: number, least = 1): number {
  for (let columns = least; columns < 6; columns++) if (height / width <= columns * columns * room) return columns;
  return 6;
}

/** `text` in lines no wider than `most`. Breaks between words in languages without spaces too, and inside a word only when it must. */
export function wrap(text: string, most: number, measure: (text: string) => number): string[] {
  const words = [...new Intl.Segmenter(undefined, { granularity: "word" }).segment(text)].map((part) => part.segment);
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    if (measure(line + word) <= most) { line += word; continue; }
    if (line.trim()) lines.push(line.trimEnd());
    line = "";
    for (const letter of measure(word) <= most ? [word.trimStart()] : new Intl.Segmenter().segment(word)) {
      const piece = typeof letter === "string" ? letter : letter.segment;
      if (line && measure(line + piece) > most) { lines.push(line); line = ""; }
      line += piece;
    }
  }
  if (line.trim()) lines.push(line.trimEnd());
  return lines;
}

async function loaded(address: string): Promise<HTMLImageElement> {
  const image = new Image();
  image.src = address;
  await image.decode();
  return image;
}

/** Draws the report. `picture` gives a local address for one screenshot, which is let go of here. */
export async function auditPdf(result: AuditResult, picture: (number: number) => Promise<string>): Promise<Blob> {
  const deep = result.deep && result.deep.state !== "running" && result.deep.state !== "failed" ? result.deep : undefined;
  const family = getComputedStyle(document.body).fontFamily || "sans-serif";
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH * SHARP;
  canvas.height = HEIGHT * SHARP;
  const pen = canvas.getContext("2d");
  if (!pen) throw new Error("This browser cannot make the PDF.");
  const pages: PageImage[] = [];
  let y = MARGIN;
  const blank = () => {
    pen.setTransform(SHARP, 0, 0, SHARP, 0, 0);
    pen.fillStyle = "#ffffff";
    pen.fillRect(0, 0, WIDTH, HEIGHT);
    pen.textBaseline = "top";
    y = MARGIN;
  };
  const font = (size: number, weight = 400) => { pen.font = `${weight} ${size}px ${family}`; };
  const finish = async () => {
    font(18);
    pen.fillStyle = SOFT;
    pen.fillText(`TaraSpace site audit · ${result.host} · page ${pages.length + 1}`, MARGIN, HEIGHT - MARGIN + 10);
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.9));
    if (!blob) throw new Error("This browser cannot make the PDF.");
    pages.push({ jpeg: new Uint8Array(await blob.arrayBuffer()), width: canvas.width, height: canvas.height });
  };
  const need = async (height: number) => { if (y + height > BOTTOM) { await finish(); blank(); } };
  const write = async (text: string, { size = 23, weight = 400, color = INK, left = 0, after = 10 } = {}) => {
    font(size, weight);
    for (const line of wrap(text, INNER - left, (part) => pen.measureText(part).width)) {
      await need(size * 1.45);
      font(size, weight);
      pen.fillStyle = color;
      pen.fillText(line, MARGIN + left, y);
      y += size * 1.45;
    }
    y += after;
  };
  const heading = async (text: string) => { y += 24; await need(150); await write(text, { size: 32, weight: 600, after: 14 }); };
  const rule = () => { pen.fillStyle = LINE; pen.fillRect(MARGIN, y, INNER, 1.5); y += 20; };
  /** Small boxes in a row: a name and its number. */
  const boxes = async (items: { label: string; value: string; color: string }[]) => {
    const gap = 16, across = Math.min(items.length, 6), wide = (INNER - gap * (across - 1)) / across;
    for (let n = 0; n < items.length; n += across) {
      await need(120);
      items.slice(n, n + across).forEach((item, at) => {
        const x = MARGIN + at * (wide + gap);
        pen.strokeStyle = LINE; pen.lineWidth = 1.5; pen.strokeRect(x, y, wide, 96);
        font(19); pen.fillStyle = SOFT; pen.fillText(item.label, x + 16, y + 14);
        font(34, 600); pen.fillStyle = item.color; pen.fillText(item.value, x + 16, y + 44);
      });
      y += 116;
    }
  };

  blank();
  await write("Site audit", { size: 26, color: SOFT, after: 4 });
  await write(result.host, { size: 54, weight: 600, after: 6 });
  await write(`${result.url} · saved ${new Date().toLocaleDateString(undefined, { dateStyle: "long" })}`, { size: 20, color: SOFT, after: 24 });
  await boxes([{ label: "Total", value: `${result.score}`, color: scoreColor(result.score) }, ...result.scores.map((part) => ({ label: part.label, value: `${part.score}`, color: scoreColor(part.score) }))]);
  await write(deep?.review.summary ?? result.summary, { size: 25, after: 12 });
  if (deep?.speed) {
    const { performance, seo, accessibility, lcpSeconds } = deep.speed;
    await heading("Measured by Google on a phone");
    await boxes([["Speed", performance], ["Search", seo], ["Access", accessibility]].flatMap(([label, value]) => typeof value === "number" ? [{ label: `${label}`, value: `${value}`, color: scoreColor(value) }] : [])
      .concat(lcpSeconds === null ? [] : [{ label: "Main content", value: `${lcpSeconds}s`, color: INK }]));
  }
  const issue = async (item: { title: string; severity: keyof typeof LEVEL; evidence?: string | null; fix: string; example?: string | null }, saw: string) => {
    await need(170);
    rule();
    await write(LEVEL[item.severity].label, { size: 19, weight: 600, color: LEVEL[item.severity].color, after: 0 });
    await write(item.title, { size: 25, weight: 600, after: 4 });
    if (item.evidence) await write(`${saw}: ${item.evidence}`, { size: 20, color: SOFT, after: 6 });
    await write(item.fix, { after: 6 });
    if (item.example) await write(`Example: ${item.example}`, { size: 21, left: 24, color: SOFT, after: 6 });
    y += 10;
  };
  if (deep) {
    await heading(`AI review (${deep.review.issues.length})`);
    await write("Written by an AI from the screenshots and the checks. It can be wrong.", { size: 19, color: SOFT });
    for (const item of deep.review.issues) await issue(item, "Saw");
  }
  await heading(result.issues.length ? `Checks that failed (${result.issues.length})` : "Every check passed");
  for (const item of result.issues) await issue(item, "Found");
  const passed = result.checks.filter((check) => check.pass);
  if (passed.length) {
    await heading(`What works (${passed.length})`);
    for (const check of passed) await write(`${check.label} (${check.detail})`, { size: 20, after: 2 });
  }
  await heading(`Pages read (${result.pages.length})`);
  for (const page of result.pages) await write(`${page.url} · ${page.status || "no answer"}`, { size: 20, after: 2 });
  if (result.skipped?.length) await write(`Left out, as they look like pages for signed-in people: ${result.skipped.join(", ")}`, { size: 20, color: SOFT });

  const shot = async (item: DeepPicture, number: number) => {
    const address = await picture(number);
    try {
      const image = await loaded(address);
      const label = 44, full = BOTTOM - MARGIN - label;
      const columns = columnsFor(image.naturalWidth, image.naturalHeight, full / INNER, item.screen === "phone" ? 3 : 1);
      const gap = columns > 1 ? 14 : 0, wide = (INNER - gap * (columns - 1)) / columns, scale = wide / image.naturalWidth;
      const tall = Math.min((image.naturalHeight * scale) / columns, full);
      await need(tall + label);
      await write(`${item.screen[0].toUpperCase()}${item.screen.slice(1)} · ${item.url}`, { size: 20, color: SOFT, after: 6 });
      for (let n = 0; n < columns; n++) {
        const from = (n * tall) / scale, height = Math.min(tall / scale, image.naturalHeight - from);
        if (height <= 0) break;
        const x = MARGIN + n * (wide + gap);
        pen.drawImage(image, 0, from, image.naturalWidth, height, x, y, wide, height * scale);
        pen.strokeStyle = LINE; pen.lineWidth = 1; pen.strokeRect(x, y, wide, height * scale);
      }
      y += tall + 30;
    } finally {
      URL.revokeObjectURL(address);
    }
  };
  if (deep?.pictures?.length) {
    await finish(); blank();
    await write(`Screenshots (${deep.pictures.length})`, { size: 32, weight: 600, after: 14 });
    for (const [number, item] of deep.pictures.entries()) await shot(item, number);
  }
  await finish();
  return new Blob([pdfOf(pages)], { type: "application/pdf" });
}

/** Makes the PDF of a finished deep audit and hands it to the browser as a download. */
export async function downloadAudit(result: AuditResult): Promise<void> {
  const { id } = result;
  if (!id) return;
  const address = URL.createObjectURL(await auditPdf(result, (number) => auditClient.picture(id, number)));
  const link = document.createElement("a");
  link.href = address;
  link.download = `${result.host.replace(/[^a-z0-9.-]/gi, "-")}-audit.pdf`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(address), 60_000);
}
