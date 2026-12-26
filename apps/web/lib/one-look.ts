/**
 * One of a kind: a look made from a single number (Alt+B). The number picks the hues, where the colours pool, the little
 * shapes and the name, so only the number is kept. There are 281 trillion of them and each press takes one at random.
 * Lightness is never random: it is set so that text and buttons keep their contrast (`test/one-look.test.ts`).
 */
export type OneLook = {
  name: string;
  /** For buttons and highlights, dark enough on a light page and light enough on a dark one. */
  accent: { light: string; dark: string };
  /** The soft colours, as [light theme, dark theme], the base last. */
  colours: { light: string; dark: string }[];
  backdrop: string;
  shapes: string;
  /** The little one who lives on the message box (`components/chat/look-buddy.tsx`). */
  buddy: { name: string; kind: BuddyKind };
};

export const BUDDIES = ["cat", "bunny", "ghost", "frog", "octopus", "alien", "fox", "penguin", "dino", "robot", "mushroom", "cactus", "snail", "owl", "whale", "toast"] as const;
export type BuddyKind = (typeof BUDDIES)[number];
const PETS = ["Mochi", "Pip", "Boba", "Nori", "Bean", "Tofu", "Pudding", "Waffles", "Kiwi", "Dumpling", "Noodle", "Biscuit", "Pickle", "Button", "Sprout", "Peanut", "Miso", "Crumb", "Wonton", "Turnip"];

export const LOOKS = 2 ** 48;
/** Lightness, and how strong the little shapes are drawn. The contrast test holds these to account. */
const LIGHT = { from: 0.88, to: 0.94, chroma: 0.075 };
const DARK = { from: 0.22, to: 0.31, chroma: 0.12 };
export const SHAPE = { least: 0.1, most: 0.17, lightness: 0.8 };

function numbers(seed: number) {
  let state = (seed >>> 0) ^ Math.imul(Math.floor(seed / 2 ** 32) + 1, 0x9e3779b1);
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

/** OKLCH to #rrggbb, giving up colour rather than lightness or hue where a screen cannot show it. */
export function hex(l: number, c: number, h: number): string {
  for (let chroma = c; ; chroma -= 0.005) {
    const a = Math.max(chroma, 0) * Math.cos(h * Math.PI / 180);
    const b = Math.max(chroma, 0) * Math.sin(h * Math.PI / 180);
    const [x, y, z] = [l + 0.3963377774 * a + 0.2158037573 * b, l - 0.1055613458 * a - 0.0638541728 * b, l - 0.0894841775 * a - 1.291485548 * b].map((v) => v ** 3);
    const rgb = [4.0767416621 * x - 3.3077115913 * y + 0.2309699292 * z, -1.2684380046 * x + 2.6097574011 * y - 0.3413193965 * z, -0.0041960863 * x - 0.7034186147 * y + 1.707614701 * z];
    if (chroma > 0 && rgb.some((v) => v < -0.001 || v > 1.001)) continue;
    return `#${rgb.map((v) => { const k = Math.min(1, Math.max(0, v)); return Math.round(255 * (k <= 0.0031308 ? 12.92 * k : 1.055 * k ** (1 / 2.4) - 0.055)).toString(16).padStart(2, "0"); }).join("")}`;
  }
}

const MOODS = ["Sleepy", "Fizzy", "Cozy", "Wobbly", "Dreamy", "Giggly", "Tiny", "Shy", "Toasty", "Snuggly", "Bouncy", "Floaty", "Sparkly", "Whispering", "Dancing", "Lucky", "Curious", "Marshmallow", "Humming", "Moonlit"];
/** One for every 30 degrees of hue, starting at 15. */
const FLAVOURS = ["Strawberry", "Peach", "Honey", "Lemon", "Matcha", "Mint", "Lagoon", "Cornflower", "Blueberry", "Lavender", "Grape", "Bubblegum"];
/** Each is drawn in a box of 24, in the colour it is given. */
const SHAPES: [string[], string][] = [
  [["Stars", "Wishes"], `<path stroke-linejoin="round" stroke-width="3" d="M12 4l2.4 5 5.4.7-4 3.8 1 5.4-4.8-2.6-4.8 2.6 1-5.4-4-3.8 5.4-.7z"/>`],
  [["Hearts", "Hugs"], `<path d="M12 20.5C5 15.4 2.5 12 2.5 8.4 2.500 5.600 4.700 3.500 7.300 3.500 9.200 3.500 11 4.500 12 6.200 13 4.500 14.800 3.500 16.700 3.500 19.300 3.500 21.500 5.600 21.500 8.400 21.500 12 19 15.400 12 20.500z"/>`],
  [["Paws", "Kittens"], `<path d="M12 11.500c3 0 6 3.200 6 6 0 2-1.500 3-3 3-1.200 0-2-.5-3-.5s-1.800.5-3 .5c-1.500 0-3-1-3-3 0-2.800 3-6 6-6z"/><ellipse cx="4.500" cy="11" rx="2" ry="2.700"/><ellipse cx="9" cy="6" rx="2.100" ry="2.900"/><ellipse cx="15" cy="6" rx="2.100" ry="2.900"/><ellipse cx="19.500" cy="11" rx="2" ry="2.700"/>`],
  [["Bubbles", "Giggles"], `<circle cx="12" cy="12" r="9" fill-opacity=".35" stroke-width="1.500"/><path fill="none" stroke-width="2" stroke-linecap="round" d="M7 11a5.500 5.500 0 0 1 4-4"/>`],
  [["Clouds", "Naps"], `<path d="M7 19a4.500 4.500 0 0 1-.6-9 6 6 0 0 1 11.400-1.200A5.200 5.200 0 0 1 17.500 19z"/>`],
  [["Petals", "Daisies"], `<circle cx="12" cy="6.500" r="3.700"/><circle cx="17.300" cy="10.300" r="3.700"/><circle cx="15.200" cy="16.500" r="3.700"/><circle cx="8.800" cy="16.500" r="3.700"/><circle cx="6.700" cy="10.300" r="3.700"/>`],
  [["Moons", "Lullabies"], `<path stroke-linejoin="round" stroke-width="2" d="M15 3.500A9 9 0 1 0 20.500 15 7.500 7.500 0 0 1 15 3.500z"/>`],
  [["Fishes", "Guppies"], `<path stroke-linejoin="round" stroke-width="2" d="M3 12c3-5 9-6 13-2l4.500-3.500v11L16 14c-4 4-10 3-13-2z"/>`],
  [["Mushrooms", "Buttons"], `<path stroke-linejoin="round" stroke-width="2" d="M3 12a9 8 0 0 1 18 0z"/><path d="M9 14h6v4a3 3 0 0 1-6 0z"/>`],
  [["Sparkles", "Fireflies"], `<path stroke-linejoin="round" stroke-width="1.500" d="M12 2c1 6 4 9 10 10-6 1-9 4-10 10-1-6-4-9-10-10 6-1 9-4 10-10z"/>`],
  [["Ghosts", "Boos"], `<path fill-rule="evenodd" d="M12 2.500a7.500 7.500 0 0 0-7.500 7.500v11l2.500-2 2.500 2 2.500-2 2.500 2 2.500-2 2.500 2V10A7.500 7.500 0 0 0 12 2.500zM9 9a1.300 1.600 0 1 1 0 3.200A1.300 1.600 0 1 1 9 9zM15 9a1.300 1.600 0 1 1 0 3.200A1.300 1.600 0 1 1 15 9z"/>`],
  [["Kitties", "Meows"], `<path fill-rule="evenodd" d="M4 3l5 3.500a10 10 0 0 1 6 0L20 3l.8 9.500c0 5-3.800 8.500-8.800 8.500s-8.800-3.500-8.800-8.500zM8.300 11a1.200 1.600 0 1 1 0 3.200A1.200 1.600 0 1 1 8.300 11zM15.700 11a1.200 1.600 0 1 1 0 3.200A1.200 1.600 0 1 1 15.700 11zM10.800 16h2.400L12 17.500z"/>`],
  [["Ducks", "Quacks"], `<path fill-rule="evenodd" d="M8 3.500a4.700 4.700 0 0 1 4.600 5.700c1 1.300 2.800 1.800 5 1.300 1.500-.3 2.700-1 3.900-2.300.8 7-3 11.800-9.500 11.800-5.500 0-9-3-9-6.500 0-1.500.6-2.700 1.500-3.700L.8 9.600 3.400 7.200A4.700 4.700 0 0 1 8 3.500zM7 6.700a1 1 0 1 1 0 2 1 1 0 0 1 0-2z"/>`],
  [["Donuts", "Sprinkles"], `<path fill-rule="evenodd" d="M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18zM12 8.700a3.300 3.300 0 1 0 0 6.600 3.300 3.300 0 0 0 0-6.600zM6.200 9.600l1.900.6-.3.900-1.900-.6zM15.500 5.500l.8.5-1.100 1.700-.8-.5zM17 13.500l1.900.8-.4.900-1.900-.8zM8.500 16.500l.8.5-1.100 1.700-.8-.5z"/>`],
];
/** Hues that sit well together, as steps from the first. The little shapes use them as they are. */
const HARMONIES = [[0, 35, -30], [0, 25, 55], [0, -40, 150], [0, 45, 180], [0, 120, 30], [0, -25, -60], [0, 60, 200], [0, 90, -35]];
/** How far, in degrees, the backdrop may stray from the look's own hue. The sidebar, the chat and Orbit each lie over
 *  another part of it: any wider and they look like three different themes. */
export const FAMILY = 20;

export const validLook = (seed: unknown): seed is number => Number.isSafeInteger(seed) && (seed as number) >= 0 && (seed as number) < LOOKS;

export function newSeed(): number {
  const [high, low] = crypto.getRandomValues(new Uint32Array(2));
  return (high & 0xffff) * 2 ** 32 + low;
}

export function oneLook(seed: number): OneLook {
  const next = numbers(seed);
  const between = (from: number, to: number) => from + (to - from) * next();
  const pick = <T,>(items: readonly T[]) => items[Math.floor(next() * items.length)];

  const hue = next() * 360;
  const steps = pick(HARMONIES).map((step) => step + between(-8, 8));
  const hues = steps.map((step) => (hue + step + 360) % 360);
  const near = steps.map((step) => (hue + Math.max(-FAMILY, Math.min(FAMILY, step)) + 360) % 360);
  const [names, shape] = pick(SHAPES);
  const name = `${pick(MOODS)} ${FLAVOURS[Math.floor(hue / 30) % 12]} ${pick(names)}`;

  const colour = (h: number) => ({ light: hex(between(LIGHT.from, LIGHT.to), LIGHT.chroma, h), dark: hex(between(DARK.from, DARK.to), DARK.chroma, h) });
  const colours = [colour(near[0]), colour(near[1]), colour(near[2]), colour(near[0]), { light: hex(LIGHT.to, 0.045, near[1]), dark: hex(DARK.from, 0.07, near[1]) }];
  const both = (each: { light: string; dark: string }) => `light-dark(${each.light}, ${each.dark})`;
  // One pool of colour in each corner, nudged about, so no two lie the same.
  const corners = [[12, 12], [88, 18], [82, 90], [14, 86]];
  const pools = corners.map(([x, y], index) => `radial-gradient(at ${Math.round(x + between(-14, 14))}% ${Math.round(y + between(-14, 14))}%, ${both(colours[index])}, transparent ${Math.round(between(48, 68))}%)`);

  // A loose grid with gaps: scattered, but never in a heap.
  const tints = hues.map((h) => hex(SHAPE.lightness, 0.11, h));
  let scattered = "";
  for (let row = 0; row < 5; row++) for (let column = 0; column < 7; column++) {
    if (next() < 0.4) continue;
    const size = between(0.7, next() < 0.2 ? 3 : 1.7);
    const at = `${Math.round(column * 230 + between(10, 190))} ${Math.round(row * 200 + between(10, 160))}`;
    scattered += `<use href="#s" color="${pick(tints)}" opacity="${between(SHAPE.least, SHAPE.most).toFixed(2)}" transform="translate(${at}) rotate(${Math.round(between(-28, 28))}) scale(${size.toFixed(2)})"/>`;
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice"><defs><g id="s" fill="currentColor" stroke="currentColor" stroke-width="0">${shape}</g></defs>${scattered}</svg>`;

  return {
    name,
    accent: { light: hex(0.44, 0.17, hues[0]), dark: hex(0.83, 0.12, hues[0]) },
    colours,
    backdrop: `${pools.join(", ")}, linear-gradient(${both(colours[4])}, ${both(colours[4])})`,
    buddy: { name: pick(PETS), kind: pick(BUDDIES) },
    shapes: `url("data:image/svg+xml,${encodeURIComponent(svg)}")`,
  };
}
