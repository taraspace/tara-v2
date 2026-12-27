/** Words on a video are drawn here as a picture, so any script, emoji and font looks the same in the editor and in the file. */

export type Words = { text: string; colour: string; boxed: boolean };
export type Drawn = { url: string; width: number; height: number };

const LINE = 1.25;
const dark = (colour: string) => {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(colour.slice(at, at + 2), 16));
  return r * 0.299 + g * 0.587 + b * 0.114 < 140;
};

/** Draws the words with letters `size` pixels high, as small a picture as holds them. Wider than `most` pixels, they go on
 * in the next line, as the core does with captions. */
export function drawWords({ text, colour, boxed }: Words, size: number, font: string, most = Infinity): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  const pen = canvas.getContext("2d")!;
  const face = `700 ${size}px ${font}`;
  pen.font = face;
  const lines = (text.trim() || " ").split("\n").flatMap((line) => {
    const made = [""];
    for (const word of line.split(/(?<=\s)/)) {
      if (made.at(-1) && pen.measureText(made.at(-1) + word.trimEnd()).width > most) made.push("");
      made[made.length - 1] += word;
    }
    return made.map((one) => one.trimEnd());
  });
  const [side, over] = [size * (boxed ? 0.5 : 0.25), size * (boxed ? 0.28 : 0.2)];
  const widest = Math.max(...lines.map((line) => pen.measureText(line).width), size * 0.5);
  canvas.width = Math.ceil(widest + side * 2);
  canvas.height = Math.ceil(lines.length * size * LINE + over * 2);
  if (boxed) {
    pen.fillStyle = colour;
    pen.beginPath();
    pen.roundRect(0, 0, canvas.width, canvas.height, size * 0.35);
    pen.fill();
  }
  // Setting the size above cleared the pen.
  pen.font = face;
  pen.textAlign = "center";
  pen.textBaseline = "middle";
  pen.fillStyle = boxed ? (dark(colour) ? "#ffffff" : "#111111") : colour;
  if (!boxed) {
    pen.shadowColor = dark(colour) ? "rgb(255 255 255 / 60%)" : "rgb(0 0 0 / 65%)";
    pen.shadowBlur = size * 0.14;
    pen.shadowOffsetY = size * 0.03;
  }
  lines.forEach((line, at) => pen.fillText(line, canvas.width / 2, over + size * LINE * (at + 0.5)));
  return canvas;
}

/** Small enough to send with the request: WebP where the browser makes it, PNG elsewhere. */
export function toBase64(canvas: HTMLCanvasElement): string {
  const url = canvas.toDataURL("image/webp", 0.92);
  return url.slice(url.indexOf(",") + 1);
}
