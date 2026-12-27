/** Small things the players and the editor share. */

export type Output = "mp4" | "gif" | "mp3" | "jpg";
/** The shapes people post. "original" keeps the video's own. */
export type Size = "original" | "wide" | "short" | "square";
export type Fit = "blur" | "crop" | "black";
export const SIZES: Record<Exclude<Size, "original">, readonly [number, number]> = { wide: [1920, 1080], short: [1080, 1920], square: [1080, 1080] };
/** The core stops a result there, so more than that is refused here instead of being cut without a word. */
export const LONGEST: Record<Output, number> = { mp4: 600, gif: 30, mp3: 1200, jpg: Infinity };
/** The shortest piece that can be kept. */
export const SHORTEST = 0.1;

/** 75 → "1:15"; with `fine`, tenths too. */
export function clock(seconds: number, fine = false) {
  if (!Number.isFinite(seconds) || seconds < 0) seconds = 0;
  const whole = Math.floor(seconds);
  const [h, m, s] = [Math.floor(whole / 3600), Math.floor(whole / 60) % 60, String(whole % 60).padStart(2, "0")];
  const text = h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
  return fine ? `${text}.${Math.floor((seconds - whole) * 10 + 1e-6)}` : text;
}

/** "Song.mp3" → "Song (edited).mp3". */
export const editedName = (name: string, output: Output) => `${name.replace(/\.[^.]+$/, "").replace(/ \(edited\)$/, "") || "File"} (edited).${output}`;

/** The loudest sample in each of `count` equal parts, 0 to 1 against the loudest of all. */
export function peaks(samples: Float32Array, count: number): number[] {
  const each = samples.length / count;
  const found = Array.from({ length: count }, (_, at) => {
    let top = 0;
    const last = Math.min(samples.length, Math.ceil((at + 1) * each));
    for (let i = Math.floor(at * each); i < last; i++) top = Math.max(top, Math.abs(samples[i]));
    return top;
  });
  const most = Math.max(...found, 0.001);
  return found.map((one) => one / most);
}
