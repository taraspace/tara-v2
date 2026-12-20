/**
 * The Beat Studio: a ready-made music player that artifacts import as `tara/beat`. Tara writes only the song
 * (tempo, drum lines, bass, chords and melody, up to four bars) and the studio supplies the sound engine, the mix,
 * the presets and the interface, so every beat sounds produced and looks the same.
 *
 * The mix is built the way producers build one: layered drums (kick with a click, snare with a tuned body, a
 * three-burst clap), a driven bass that phone speakers can play, a sidechain duck so the kick punches through,
 * reverb and echo sends, a bus compressor and a limiter.
 *
 * The source below runs inside the artifact sandbox as a CommonJS module (`require`, `module`, `exports`). It is
 * plain JavaScript with `React.createElement`, so it needs no Babel step, and it touches Tone only after a tap
 * on Play, so it can also be rendered on a server in tests. Keep it free of backticks and dollar-brace.
 */

export const BEAT_MODULE = "tara/beat";

export const BEAT_STUDIO_SOURCE = String.raw`
var React = require("react");
var Tone = require("tone");
var h = React.createElement;
var useState = React.useState, useRef = React.useRef, useEffect = React.useEffect;

var MAX = 128;
var ALL = [];
for (var n = 0; n < MAX; n++) ALL.push(n);
var BAR = ALL.slice(0, 16);
var DRUMS = ["kick", "snare", "clap", "hat", "openhat", "perc"];
var PARTS = ["bass", "chords", "lead"];
var TRACKS = [
  { id: "kick", label: "Kick", color: "#fb7185" },
  { id: "snare", label: "Snare", color: "#fbbf24" },
  { id: "clap", label: "Clap", color: "#facc15" },
  { id: "hat", label: "Hat", color: "#22d3ee" },
  { id: "openhat", label: "Open", color: "#7dd3fc" },
  { id: "perc", label: "Perc", color: "#c4b5fd" },
  { id: "bass", label: "Bass", color: "#4ade80" },
  { id: "chords", label: "Chords", color: "#60a5fa" },
  { id: "lead", label: "Lead", color: "#f0abfc" }
];

var KITS = {
  "808": { label: "808", kick: { pitchDecay: 0.08, octaves: 7, envelope: { attack: 0.001, decay: 0.9, sustain: 0, release: 0.2 } }, kickNote: "A0", click: -24, kickDrive: 0.25, snareDecay: 0.18, snareBody: "F#3", snareTone: 1800, clapDecay: 0.22, clapFreq: 1200, hatDecay: 0.045, openDecay: 0.4, hatTone: 7000, percNote: "D4", tone: 18000 },
  "909": { label: "909", kick: { pitchDecay: 0.04, octaves: 6, envelope: { attack: 0.001, decay: 0.42, sustain: 0, release: 0.05 } }, kickNote: "C1", click: -14, kickDrive: 0.15, snareDecay: 0.2, snareBody: "A3", snareTone: 2500, clapDecay: 0.18, clapFreq: 1500, hatDecay: 0.04, openDecay: 0.3, hatTone: 8000, percNote: "G3", tone: 18000 },
  lofi: { label: "Lo-fi", kick: { pitchDecay: 0.05, octaves: 5, envelope: { attack: 0.002, decay: 0.5, sustain: 0, release: 0.1 } }, kickNote: "C1", click: -22, kickDrive: 0.3, snareDecay: 0.24, snareBody: "E3", snareTone: 1200, clapDecay: 0.25, clapFreq: 1000, hatDecay: 0.06, openDecay: 0.35, hatTone: 6000, percNote: "C4", tone: 4200 },
  electro: { label: "Electro", kick: { pitchDecay: 0.025, octaves: 5, envelope: { attack: 0.001, decay: 0.3, sustain: 0, release: 0.05 } }, kickNote: "D1", click: -12, kickDrive: 0.35, snareDecay: 0.14, snareBody: "B3", snareTone: 3000, clapDecay: 0.14, clapFreq: 1800, hatDecay: 0.03, openDecay: 0.22, hatTone: 9000, percNote: "A4", tone: 18000 }
};
// "drive" adds harmonics so the bass is heard on phone speakers, which cannot play deep sine waves.
// "hold" is the most steps a note rings before the next one.
var BASSES = {
  "808": { label: "808", volume: -6, drive: 0.45, hold: 8, options: { portamento: 0.04, oscillator: { type: "sine" }, envelope: { attack: 0.003, decay: 1.2, sustain: 0.5, release: 0.3 }, filterEnvelope: { attack: 0.001, decay: 0.1, sustain: 1, baseFrequency: 900, octaves: 0 } } },
  sub: { label: "Sub", volume: -5, drive: 0.25, hold: 4, options: { oscillator: { type: "triangle" }, envelope: { attack: 0.005, decay: 0.3, sustain: 0.8, release: 0.12 }, filterEnvelope: { attack: 0.005, decay: 0.2, sustain: 1, baseFrequency: 500, octaves: 0.5 } } },
  acid: { label: "Acid", volume: -12, drive: 0.3, hold: 1, options: { oscillator: { type: "sawtooth" }, filter: { Q: 9, type: "lowpass" }, envelope: { attack: 0.002, decay: 0.2, sustain: 0.3, release: 0.05 }, filterEnvelope: { attack: 0.001, decay: 0.18, sustain: 0.1, release: 0.1, baseFrequency: 160, octaves: 4.2 } } },
  reese: { label: "Reese", volume: -13, drive: 0.35, hold: 8, options: { oscillator: { type: "fatsawtooth", count: 3, spread: 28 }, filter: { Q: 1, type: "lowpass" }, envelope: { attack: 0.01, decay: 0.3, sustain: 0.85, release: 0.2 }, filterEnvelope: { attack: 0.02, decay: 0.4, sustain: 0.6, baseFrequency: 180, octaves: 2.5 } } },
  pluck: { label: "Pluck", volume: -9, drive: 0.15, hold: 2, options: { oscillator: { type: "square" }, filter: { Q: 2, type: "lowpass" }, envelope: { attack: 0.002, decay: 0.3, sustain: 0.1, release: 0.1 }, filterEnvelope: { attack: 0.001, decay: 0.15, sustain: 0.1, baseFrequency: 250, octaves: 3 } } }
};
// Chord and melody sounds. "space" and "echo" are how much each sends to the reverb and the delay.
var SYNTHS = {
  piano: { label: "Piano", fm: false, volume: -13, hold: 16, space: 0.3, echo: 0, options: { oscillator: { type: "custom", partials: [1, 0.42, 0.24, 0.12, 0.08, 0.05, 0.03, 0.02] }, envelope: { attack: 0.002, decay: 2.4, sustain: 0, release: 0.6 } } },
  epiano: { label: "E-piano", fm: true, volume: -12, hold: 16, space: 0.3, echo: 0.05, options: { harmonicity: 1, modulationIndex: 3.2, oscillator: { type: "sine" }, modulation: { type: "sine" }, envelope: { attack: 0.002, decay: 2, sustain: 0.1, release: 0.8 }, modulationEnvelope: { attack: 0.002, decay: 0.35, sustain: 0.05, release: 0.5 } } },
  organ: { label: "Organ", fm: false, volume: -20, hold: 16, space: 0.35, echo: 0, options: { oscillator: { type: "custom", partials: [1, 0.8, 0.5, 0.6, 0, 0.35, 0, 0.25] }, envelope: { attack: 0.01, decay: 0.1, sustain: 0.9, release: 0.12 } } },
  keys: { label: "Keys", fm: true, volume: -14, hold: 8, space: 0.35, echo: 0.1, options: { harmonicity: 3, modulationIndex: 2.2, oscillator: { type: "sine" }, modulation: { type: "sine" }, envelope: { attack: 0.004, decay: 1.4, sustain: 0.15, release: 0.9 }, modulationEnvelope: { attack: 0.002, decay: 0.5, sustain: 0, release: 0.4 } } },
  pad: { label: "Pad", fm: false, volume: -22, hold: 16, space: 0.6, echo: 0, options: { oscillator: { type: "fatsawtooth", count: 3, spread: 24 }, envelope: { attack: 0.35, decay: 0.4, sustain: 0.7, release: 1.4 } } },
  pluck: { label: "Pluck", fm: false, volume: -15, hold: 2, space: 0.35, echo: 0.35, options: { oscillator: { type: "triangle" }, envelope: { attack: 0.002, decay: 0.35, sustain: 0, release: 0.4 } } },
  bell: { label: "Bell", fm: true, volume: -18, hold: 4, space: 0.45, echo: 0.3, options: { harmonicity: 3.01, modulationIndex: 12, envelope: { attack: 0.001, decay: 1, sustain: 0, release: 1 }, modulationEnvelope: { attack: 0.001, decay: 0.4, sustain: 0, release: 0.4 } } },
  saw: { label: "Saw", fm: false, volume: -21, hold: 4, space: 0.3, echo: 0.2, options: { oscillator: { type: "fatsawtooth", count: 2, spread: 12 }, envelope: { attack: 0.01, decay: 0.25, sustain: 0.45, release: 0.25 } } }
};
var KIT_NAMES = Object.keys(KITS), BASS_NAMES = Object.keys(BASSES), SYNTH_NAMES = Object.keys(SYNTHS);
var NOTE = /^[A-G][#b]?[0-7]$/;

function clamp(value, lo, hi, fallback) {
  var n = Number(value);
  return value === undefined || value === null || value === "" || !isFinite(n) ? fallback : Math.min(hi, Math.max(lo, n));
}
function pick(value, names, fallback) { return names.indexOf(value) >= 0 ? value : fallback; }
function barsFor(steps) { return steps <= 16 ? 1 : steps <= 32 ? 2 : steps <= 64 ? 4 : 8; }
// A line of 16, 32, 64 or 128 steps loops as written; any other length is filled with rests to the end of its bar.
function toBars(cells, rest) {
  var out = cells.slice(0, MAX);
  if (!out.length) return out;
  var size = barsFor(out.length) * 16;
  while (out.length < size) out.push(rest);
  return out;
}
function drumCells(pattern) { return toBars(Array.isArray(pattern) ? pattern : String(pattern || "").replace(/[\s|]/g, "").split(""), 0); }
function chord(token) {
  if (typeof token !== "string") return null;
  var parts = token.split("+");
  var notes = parts.filter(function (t) { return NOTE.test(t); });
  return notes.length && notes.length === parts.length && notes.length <= 5 ? notes.join("+") : null;
}
// Notes come as one token per step ("A1 . . C2") or as step:note pairs ("0:A1 3:C2 16:F3+A3+C4").
function noteCells(notes) {
  var tokens = Array.isArray(notes) ? notes : String(notes || "").trim().split(/\s+/).filter(Boolean);
  var positional = tokens.some(function (t) { return typeof t === "string" && t.indexOf(":") > 0; });
  if (!positional) return toBars(tokens.map(chord), null);
  var cells = [];
  tokens.forEach(function (t) {
    var at = String(t).split(":"), step = parseInt(at[0], 10), value = chord(at[1]);
    if (isFinite(step) && step >= 0 && step < MAX && value) { while (cells.length <= step) cells.push(null); cells[step] = value; }
  });
  return toBars(cells, null);
}
function hit(c) { return c === 2 || c === "X" ? 2 : c === 1 || c === true || c === "x" || c === "o" || c === "1" ? 1 : 0; }
// A line shorter than the song repeats, so a one-bar hat pattern plays under a four-bar bassline.
function fill(cells, length, empty, map) {
  var out = [];
  for (var i = 0; i < length; i++) out.push(cells.length ? map(cells[i % cells.length]) : empty);
  return out;
}

/** Turns what Tara wrote into a complete song; anything missing or wrong gets a safe default. */
function normalizeSong(input, fallbackName) {
  var s = input && typeof input === "object" ? input : {};
  // A finished song (a preset passed back in) carries "tracks" instead of "steps".
  var raw = s.steps || s.tracks;
  var steps = raw && typeof raw === "object" ? raw : {};
  var fx = s.fx || {};
  var parts = {}, drums = {}, notes = {}, longest = 16;
  PARTS.forEach(function (p) { var v = s[p]; parts[p] = typeof v === "string" || Array.isArray(v) ? { notes: v } : v || {}; });
  DRUMS.forEach(function (d) { drums[d] = drumCells(steps[d]); longest = Math.max(longest, drums[d].length); });
  PARTS.forEach(function (p) { notes[p] = noteCells(parts[p].notes); longest = Math.max(longest, notes[p].length); });
  var bars = [1, 2, 4, 8].indexOf(Number(s.bars)) >= 0 ? Number(s.bars) : barsFor(longest);
  var length = bars * 16;
  var tracks = {};
  DRUMS.forEach(function (d) { tracks[d] = fill(drums[d], length, 0, hit); });
  function part(p, fallback) {
    return { sound: pick(parts[p].sound, p === "bass" ? BASS_NAMES : SYNTH_NAMES, fallback), notes: fill(notes[p], length, null, function (v) { return v || null; }) };
  }
  return {
    name: String(s.name || fallbackName || "Beat").slice(0, 40),
    genre: String(s.genre || "").slice(0, 30),
    bpm: Math.round(clamp(s.bpm, 60, 200, 120)),
    swing: clamp(s.swing, 0, 0.6, 0),
    kit: pick(String(s.kit || "").toLowerCase(), KIT_NAMES, "808"),
    bars: bars,
    lyrics: (Array.isArray(s.lyrics) ? s.lyrics : typeof s.lyrics === "string" ? s.lyrics.split(/\r?\n/) : []).slice(0, 8).map(function (line) { return String(line || "").slice(0, 120); }),
    tracks: tracks,
    bass: part("bass", "sub"),
    chords: part("chords", "keys"),
    lead: part("lead", "pluck"),
    fx: { filter: clamp(fx.filter, 0, 1, 1), delay: clamp(fx.delay, 0, 1, 0.25), space: clamp(fx.space, 0, 1, 0.3), pump: clamp(fx.pump, 0, 1, 0.4) }
  };
}

var PRESETS = [
  { name: "Deep House", genre: "House", bpm: 122, swing: 0.08, kit: "909",
    steps: { kick: "x...x...x...x...", clap: "....x.......x...", hat: ".x.x.x.x.x.x.x.x", openhat: "..x...x...x...x.", perc: "..........x....x" },
    bass: { sound: "sub", notes: "0:A1 3:A1 6:A2 10:A1 14:G1 16:F1 19:F1 22:F2 26:F1 30:E1 32:C2 35:C2 38:C3 42:C2 46:B1 48:G1 51:G1 54:G2 58:G1 62:B1" },
    chords: { sound: "keys", notes: "2:A3+C4+E4+G4 10:A3+C4+E4+G4 18:F3+A3+C4+E4 26:F3+A3+C4+E4 34:C4+E4+G4+B4 42:C4+E4+G4+B4 50:G3+B3+D4+F#4 58:G3+B3+D4+F#4" },
    lead: { sound: "pluck", notes: "12:E5 14:G5 28:C5 30:E5 44:G5 46:E5 60:D5 62:B4" },
    fx: { delay: 0.3, space: 0.35, pump: 0.55 } },
  { name: "Warehouse", genre: "Techno", bpm: 130, kit: "909",
    steps: { kick: "x...x...x...x...", clap: "....x.......x...", hat: "x.xXx.xXx.xXx.xX", openhat: "..x...x...x...x.", perc: "...x.....x....x." },
    bass: { sound: "acid", notes: "0:A1 2:A2 3:A1 6:C2 7:A1 10:A2 11:G1 14:E2 16:A1 18:A2 19:A1 22:D#2 23:A1 26:A2 28:G2 30:C2" },
    chords: { sound: "pad", notes: "0:A2+E3+A3 32:G2+D3+G3" },
    fx: { filter: 0.88, delay: 0.3, space: 0.3, pump: 0.45 } },
  { name: "Night Trap", genre: "Trap", bpm: 140, kit: "808",
    steps: { kick: "x......x..x.....x.....x...x..x..", snare: "........x.......", hat: "x.x.x.x.x.x.x.x.x.x.x.x.x.xxxxxx", openhat: "..............x." },
    bass: { sound: "808", notes: "0:C2 7:C2 10:D#2 16:C2 22:G1 26:A#1 29:C2 32:C2 39:C2 42:D#2 48:G#1 54:G#1 58:A#1 61:C2" },
    chords: { sound: "pad", notes: "0:C4+D#4+G4 16:C4+D#4+G4 32:G#3+C4+D#4 48:A#3+D4+F4" },
    lead: { sound: "bell", notes: "0:G5 3:D#5 6:C5 8:D5 10:D#5 16:G5 19:D#5 22:C5 24:G#4 26:G4 32:G5 35:D#5 38:C5 40:D5 42:D#5 48:F5 51:D5 54:A#4 56:C5" },
    fx: { delay: 0.25, space: 0.3, pump: 0.2 } },
  { name: "UK Drill", genre: "Drill", bpm: 142, kit: "808",
    steps: { kick: "x.........x.....x.......x.x.....", snare: "........x..............x........", hat: "x..x..x.x..x..x.x..x..x.x.x.x.xx", perc: "......x..........x......x......." },
    bass: { sound: "808", notes: "0:F#1 6:F#1 10:A1 14:G#1 16:F#1 24:C#2 28:B1 32:D2 38:D2 42:C#2 48:E1 54:E1 58:F#1" },
    chords: { sound: "pad", notes: "0:F#3+A3+C#4 32:D3+F#3+A3 48:E3+G#3+B3" },
    lead: { sound: "bell", notes: "0:C#5 2:C#5 4:A4 8:F#4 11:G#4 14:A4 16:C#5 18:C#5 20:E5 24:D5 28:B4 32:A4 34:A4 36:F#4 40:D5 44:C#5 48:B4 52:G#4 56:E4" },
    fx: { delay: 0.2, space: 0.25, pump: 0.15 } },
  { name: "Rainy Lo-fi", genre: "Lo-fi", bpm: 82, swing: 0.28, kit: "lofi",
    steps: { kick: "x......x..x.....", snare: "....x.......x...", hat: "x.x.x.x.x.x.x.xx", perc: "...........x...." },
    bass: { sound: "sub", notes: "0:D2 10:D2 14:E2 16:G1 26:G1 30:A1 32:C2 42:C2 46:B1 48:A1 58:A1 62:C#2" },
    chords: { sound: "keys", notes: "0:D3+F3+A3+C4+E4 16:G2+F3+B3+D4 32:C3+E3+G3+B3 48:A2+G3+C4+E4" },
    lead: { sound: "pluck", notes: "4:A4 6:C5 12:E5 22:D5 28:B4 36:G4 38:E4 44:B4 52:C5 54:A4 60:E4" },
    fx: { filter: 0.78, delay: 0.3, space: 0.45, pump: 0.25 } },
  { name: "Boom Bap", genre: "Hip hop", bpm: 90, swing: 0.22, kit: "lofi",
    steps: { kick: "x.....x...x.x...x.....x.x.....x.", snare: "....x.......x...", hat: "x.x.x.x.x.x.x.x.", perc: ".......x.........x...........x.." },
    bass: { sound: "sub", notes: "0:E1 6:E1 10:G1 12:A1 16:E1 22:E1 26:D1 32:A1 38:A1 42:C2 44:B1 48:A1 54:G1 58:E1" },
    chords: { sound: "keys", notes: "0:E3+G3+B3+D4 16:E3+G3+B3+D4 32:A2+C3+E3+G3 48:B2+D#3+F#3+A3" },
    lead: { sound: "bell", notes: "8:B4 24:D5 40:E5 56:F#5" },
    fx: { filter: 0.82, space: 0.35, pump: 0.2 } },
  { name: "Rollers", genre: "Drum & bass", bpm: 172, kit: "electro",
    steps: { kick: "x.........x.....x.........x..x..", snare: "....x.......x...", hat: "x.x.x.x.x.x.x.x.", openhat: "..............x.", perc: ".......x.......x" },
    bass: { sound: "reese", notes: "0:E1 10:E1 12:G1 16:D1 26:D1 28:E1 32:C1 42:C1 44:D1 48:B0 58:B0 60:D1" },
    chords: { sound: "pad", notes: "0:E3+G3+B3 16:D3+F#3+A3 32:C3+E3+G3 48:B2+D3+F#3" },
    lead: { sound: "pluck", notes: "0:B4 3:G4 6:E4 16:A4 19:F#4 22:D4 32:G4 35:E4 38:C4 48:F#4 51:D4 54:B3" },
    fx: { filter: 0.92, delay: 0.25, space: 0.35, pump: 0.3 } },
  { name: "Dembow", genre: "Reggaeton", bpm: 95, kit: "808",
    steps: { kick: "x...x...x...x...", snare: "...x..x....x..x.", hat: "x.x.x.x.x.x.x.x.", perc: "......x.......x." },
    bass: { sound: "808", notes: "0:G1 6:G1 8:G1 16:D#1 22:D#1 24:D#1 32:A#1 38:A#1 40:A#1 48:F1 54:F1 56:F1" },
    chords: { sound: "pluck", notes: "3:G3+A#3+D4 6:G3+A#3+D4 11:G3+A#3+D4 19:D#3+G3+A#3 22:D#3+G3+A#3 27:D#3+G3+A#3 35:A#3+D4+F4 38:A#3+D4+F4 43:A#3+D4+F4 51:F3+A3+C4 54:F3+A3+C4 59:F3+A3+C4" },
    lead: { sound: "keys", notes: "0:D5 4:A#4 8:G4 16:D#5 20:D5 24:A#4 32:F5 36:D5 40:A#4 48:C5 52:A4 56:F4" },
    fx: { delay: 0.2, space: 0.25, pump: 0.3 } },
  { name: "Lagos Groove", genre: "Afrobeats", bpm: 104, swing: 0.15, kit: "808",
    steps: { kick: "x..x..x...x..x..", clap: "....x.......x...", hat: "x.xxx.xxx.xxx.xx", perc: "..x..x...x..x..." },
    bass: { sound: "pluck", notes: "0:F1 3:F1 6:G#1 10:A#1 14:C2 16:C#2 19:C#2 22:C#2 26:D#2 30:C2 32:F1 35:F1 38:G#1 42:A#1 46:C2 48:D#2 51:D#2 54:C#2 58:C2" },
    chords: { sound: "keys", notes: "0:F3+G#3+C4 8:F3+G#3+C4 16:C#3+F3+G#3 24:C#3+F3+G#3 32:F3+G#3+C4 40:F3+G#3+C4 48:D#3+G3+A#3 56:D#3+G3+A#3" },
    lead: { sound: "bell", notes: "0:C5 3:G#4 6:A#4 16:C#5 19:C5 22:G#4 32:C5 35:G#4 38:A#4 44:C5 48:D#5 51:C5 54:A#4" },
    fx: { delay: 0.25, space: 0.3, pump: 0.35 } },
  { name: "Electro Funk", genre: "Electro", bpm: 118, kit: "electro",
    steps: { kick: "x..x..x...x.....", snare: "....x.......x...", clap: "............x...", hat: "xxxxxxxxxxxxxxxx", openhat: "......x........." },
    bass: { sound: "acid", notes: "0:C2 2:C2 4:D#2 6:C2 8:F2 10:D#2 12:C2 14:G1 16:A#1 18:A#1 20:D2 22:A#1 24:F2 26:D2 28:C2 30:A#1" },
    chords: { sound: "saw", notes: "4:C4+D#4+G4 12:C4+D#4+G4 20:A#3+D4+F4 28:A#3+D4+F4" },
    lead: { sound: "pluck", notes: "6:G4 14:A#4 22:F4 30:D4" },
    fx: { delay: 0.3, space: 0.25, pump: 0.4 } },
  { name: "Sing Along", genre: "Piano pop", bpm: 84, kit: "lofi",
    steps: { kick: "x.......x.......", clap: "....x.......x...", hat: "x.x.x.x.x.x.x.x." },
    bass: { sound: "sub", notes: "0:C2 10:C2 16:G1 26:G1 32:A1 42:A1 48:F1 58:F1 64:C2 74:C2 80:G1 90:G1 96:A1 106:A1 112:F1 122:F1" },
    chords: { sound: "piano", notes: "0:C4+E4+G4 8:C4+E4+G4 16:B3+D4+G4 24:B3+D4+G4 32:A3+C4+E4 40:A3+C4+E4 48:A3+C4+F4 56:A3+C4+F4 64:C4+E4+G4 72:C4+E4+G4 80:B3+D4+G4 88:B3+D4+G4 96:A3+C4+E4 104:A3+C4+E4 112:A3+C4+F4 120:A3+C4+F4" },
    lead: { sound: "epiano", notes: "0:E4 4:E4 6:D4 8:C4 12:D4 16:E4 20:G4 24:G4 32:A4 36:G4 40:E4 44:D4 48:C4 52:D4 56:C4 64:E4 68:E4 70:D4 72:C4 76:D4 80:E4 84:G4 88:C5 96:A4 100:G4 104:E4 108:G4 112:C4" },
    lyrics: ["[C] Walking home through the evening rain", "[G] every window glowing gold", "[Am] I keep humming the same old line", "[F] till it feels like home",
      "[C] Walking home and the night is kind", "[G] all the streets I used to know", "[Am] sing it louder, it's yours and mine", "[F] and we're never alone"],
    fx: { delay: 0.15, space: 0.4, pump: 0.1 } }
].map(function (p) { return normalizeSong(p); });

function clone(value) { return JSON.parse(JSON.stringify(value)); }
function voiceKey(song) { return [song.kit, song.bass.sound, song.chords.sound, song.lead.sound].join("/"); }
function safely(fn) { try { fn(); } catch (e) {} }

function makeVoices(song, e) {
  var k = KITS[song.kit], b = BASSES[song.bass.sound], c = SYNTHS[song.chords.sound], l = SYNTHS[song.lead.sound];
  var nodes = [];
  function keep(node, to, volume) {
    nodes.push(node);
    if (to) [].concat(to).forEach(function (t) { node.connect(t); });
    if (volume !== undefined) node.volume.value = volume;
    return node;
  }
  var drums = keep(new Tone.Filter(k.tone, "lowpass"), e.mix);
  var drumVerb = keep(new Tone.Gain(0.18), e.verbIn);
  var kickDrive = keep(new Tone.Distortion({ distortion: k.kickDrive, oversample: "2x" }), drums);
  var clickF = keep(new Tone.Filter(3500, "highpass"), drums);
  var snareF = keep(new Tone.Filter(k.snareTone, "highpass"), [drums, drumVerb]);
  var clapF = keep(new Tone.Filter({ frequency: k.clapFreq, type: "bandpass", Q: 1.4 }), [drums, drumVerb]);
  var hatF = keep(new Tone.Filter(k.hatTone, "highpass"), drums);
  var bassDrive = keep(new Tone.Distortion({ distortion: b.drive, oversample: "2x" }), e.duck);
  function bus(def) {
    var out = keep(new Tone.Gain(1), e.duck);
    out.connect(keep(new Tone.Gain(def.space), e.verbIn));
    out.connect(keep(new Tone.Gain(def.echo), e.echoIn));
    return out;
  }
  function synth(def) { return keep(new Tone.PolySynth(def.fm ? Tone.FMSynth : Tone.Synth, def.options), bus(def), def.volume); }
  function metal(decay) { return { envelope: { attack: 0.001, decay: decay, release: 0.02 }, harmonicity: 5.1, modulationIndex: 32, resonance: 5000, octaves: 1.5 }; }
  return {
    kit: k, bassHold: b.hold, chordHold: c.hold, leadHold: l.hold,
    kick: keep(new Tone.MembraneSynth(k.kick), kickDrive, 0),
    click: keep(new Tone.NoiseSynth({ noise: { type: "white" }, envelope: { attack: 0.001, decay: 0.008, sustain: 0 } }), clickF, k.click),
    snare: keep(new Tone.NoiseSynth({ noise: { type: "white" }, envelope: { attack: 0.001, decay: k.snareDecay, sustain: 0 } }), snareF, -5),
    body: keep(new Tone.MembraneSynth({ pitchDecay: 0.015, octaves: 1.5, envelope: { attack: 0.001, decay: 0.1, sustain: 0 } }), drums, -6),
    burst: keep(new Tone.NoiseSynth({ noise: { type: "white" }, envelope: { attack: 0.001, decay: 0.012, sustain: 0 } }), clapF, 0),
    tail: keep(new Tone.NoiseSynth({ noise: { type: "pink" }, envelope: { attack: 0.002, decay: k.clapDecay, sustain: 0 } }), clapF, 0),
    hat: keep(new Tone.MetalSynth(metal(k.hatDecay)), hatF, -24),
    open: keep(new Tone.MetalSynth(metal(k.openDecay)), hatF, -27),
    perc: keep(new Tone.MembraneSynth({ pitchDecay: 0.01, octaves: 2, envelope: { attack: 0.001, decay: 0.08, sustain: 0 } }), [drums, drumVerb], -10),
    bass: keep(new Tone.MonoSynth(b.options), bassDrive, b.volume),
    chords: synth(c),
    lead: synth(l),
    dispose: function () { nodes.forEach(function (node) { safely(function () { node.dispose(); }); }); }
  };
}

function hitDrum(v, d, time, vel) {
  if (d === "kick") { v.kick.triggerAttackRelease(v.kit.kickNote, "8n", time, vel); v.click.triggerAttackRelease("64n", time, vel); }
  else if (d === "snare") { v.snare.triggerAttackRelease("16n", time, vel); v.body.triggerAttackRelease(v.kit.snareBody, "16n", time, vel); }
  else if (d === "clap") {
    v.burst.triggerAttackRelease("64n", time, vel);
    v.burst.triggerAttackRelease("64n", time + 0.011, vel * 0.9);
    v.burst.triggerAttackRelease("64n", time + 0.022, vel * 0.8);
    v.tail.triggerAttackRelease("16n", time + 0.03, vel);
  }
  else if (d === "hat") { v.open.triggerRelease(time); v.hat.triggerAttackRelease(320, "32n", time, vel); }
  else if (d === "openhat") v.open.triggerAttackRelease(320, "8n", time, vel);
  else if (d === "perc") v.perc.triggerAttackRelease(v.kit.percNote, "32n", time, vel);
}

/** How many steps a note rings: until the next note, at most "hold" steps. */
function ringSteps(notes, i, hold) {
  for (var j = 1; j < hold; j++) if (notes[(i + j) % notes.length]) return j;
  return hold;
}

function applyParams(e, song, volume) {
  var t = Tone.getTransport();
  t.bpm.value = song.bpm;
  t.swing = song.swing;
  t.swingSubdivision = "16n";
  e.filter.frequency.rampTo(song.fx.filter >= 0.99 ? 20000 : 200 * Math.pow(80, song.fx.filter), 0.05);
  e.echoIn.gain.rampTo(song.fx.delay * 1.2, 0.05);
  e.verbIn.gain.rampTo(song.fx.space * 1.6, 0.05);
  e.master.volume.rampTo(volume <= 0.01 ? -60 : Tone.gainToDb(volume), 0.05);
}

function nearbyNote(original, current, i, fallback) {
  if (original[i]) return original[i];
  for (var j = 1; j < current.length; j++) {
    var k = (i - j + current.length) % current.length;
    if (current[k] || original[k]) return current[k] || original[k];
  }
  return fallback;
}

function Chips(props) {
  return h("div", { className: "flex flex-wrap items-center gap-2" },
    h("span", { className: "w-14 shrink-0 text-sm text-neutral-400" }, props.label),
    props.names.map(function (name) {
      var on = name === props.value;
      return h("button", { key: name, type: "button", onClick: function () { props.onPick(name); }, "aria-pressed": on,
        className: "h-11 rounded-full px-4 text-sm font-medium " + (on ? "bg-white text-neutral-950" : "bg-white/10 text-neutral-200") }, props.labels[name].label);
    }));
}

function Slider(props) {
  return h("label", { className: "flex min-h-[44px] items-center gap-3" },
    h("span", { className: "w-14 shrink-0 text-sm text-neutral-400" }, props.label),
    h("input", { type: "range", min: props.min, max: props.max, step: props.step, value: props.value,
      onChange: function (ev) { props.onChange(Number(ev.target.value)); }, className: "h-8 min-w-0 flex-1 accent-emerald-400" }),
    h("span", { className: "w-16 shrink-0 text-right text-sm tabular-nums" }, props.show(props.value)));
}

/** The line for the bar that is playing, big enough to sing from, with the next line under it. */
function Lyrics(props) {
  var at = props.bar % props.lines.length;
  var line = props.lines[at] || "", next = props.lines[(at + 1) % props.lines.length] || "";
  return h("section", { className: "shrink-0 border-b border-white/10 bg-white/5 px-4 py-3", "aria-live": "polite" },
    h("p", { className: "min-h-[2rem] text-xl font-semibold leading-snug text-white sm:text-2xl" }, line || "…"),
    props.lines.length > 1 ? h("p", { className: "mt-1 truncate text-sm text-neutral-400" }, next) : null);
}

function pct(v) { return Math.round(v * 100) + "%"; }

function BeatStudio(props) {
  var given = props.songs || (props.song ? [props.song] : []);
  var libraryState = useState(function () {
    return given.map(function (s, i) { return normalizeSong(s, i ? "Beat " + (i + 1) : "Tara's beat"); }).concat(PRESETS);
  });
  var library = libraryState[0];
  var indexState = useState(0), index = indexState[0], setIndex = indexState[1];
  var songState = useState(function () { return clone(library[0]); }), song = songState[0], setSongState = songState[1];
  var playingState = useState(false), playing = playingState[0], setPlaying = playingState[1];
  var stepState = useState(-1), step = stepState[0], setStep = stepState[1];
  var mutedState = useState({}), muted = mutedState[0], setMutedState = mutedState[1];
  var pageState = useState(0), page = pageState[0], setPage = pageState[1];
  var barState = useState(0), bar = barState[0], setBar = barState[1];
  var followState = useState(true), follow = followState[0], setFollow = followState[1];
  var volumeState = useState(0.8), volume = volumeState[0], setVolume = volumeState[1];
  var noteState = useState(""), note = noteState[0], setNote = noteState[1];
  var songRef = useRef(song), mutedRef = useRef(muted), volumeRef = useRef(volume), engine = useRef(null);

  function setSong(next) { songRef.current = next; setSongState(next); }
  function update(patch) { setSong(Object.assign({}, songRef.current, patch)); }
  function updateFx(patch) { update({ fx: Object.assign({}, songRef.current.fx, patch) }); }

  function ensureEngine() {
    if (engine.current) return engine.current;
    var e = {};
    e.limiter = new Tone.Limiter(-1);
    e.master = new Tone.Volume(-2);
    e.comp = new Tone.Compressor({ threshold: -16, ratio: 3, attack: 0.01, release: 0.18, knee: 6 });
    e.filter = new Tone.Filter(20000, "lowpass");
    e.filter.chain(e.comp, e.master, e.limiter, Tone.getDestination());
    e.mix = new Tone.Gain(1); e.mix.connect(e.filter);
    // Everything but the drums goes through the duck, which dips on each kick (the sidechain pump).
    e.duck = new Tone.Gain(1); e.duck.connect(e.mix);
    e.verbIn = new Tone.Gain(0.5);
    e.reverb = new Tone.Reverb({ decay: 2.2, preDelay: 0.015, wet: 1 });
    e.verbIn.connect(e.reverb); e.reverb.connect(e.filter);
    e.echoIn = new Tone.Gain(0.3);
    e.delay = new Tone.FeedbackDelay({ delayTime: "8n.", feedback: 0.32, wet: 1 });
    e.echoTone = new Tone.Filter(3500, "lowpass");
    e.echoIn.chain(e.delay, e.echoTone, e.filter);
    e.voices = makeVoices(songRef.current, e);
    e.voiceKey = voiceKey(songRef.current);
    e.seq = new Tone.Sequence(function (time, n) {
      var s = songRef.current, v = e.voices, m = mutedRef.current, i = n % (s.bars * 16);
      var sixteenth = 60 / s.bpm / 4;
      DRUMS.forEach(function (d) {
        var on = s.tracks[d][i];
        if (!on || m[d]) return;
        // A little human feel: hats vary in loudness and land a hair off the grid.
        var loose = d === "hat" || d === "openhat" || d === "perc";
        var vel = (on === 2 ? 1 : 0.78) * (loose ? 0.8 + Math.random() * 0.25 : 0.95 + Math.random() * 0.05);
        var at = loose ? time + Math.random() * 0.006 : time;
        safely(function () { hitDrum(v, d, at, Math.min(1, vel)); });
        if (d === "kick" && s.fx.pump > 0) {
          e.duck.gain.cancelScheduledValues(time);
          e.duck.gain.setValueAtTime(1 - s.fx.pump * 0.75, time);
          e.duck.gain.linearRampToValueAtTime(1, time + Math.min(0.28, sixteenth * 3));
        }
      });
      var bn = s.bass.notes[i], cn = s.chords.notes[i], ln = s.lead.notes[i];
      if (bn && !m.bass) safely(function () { v.bass.triggerAttackRelease(bn.split("+")[0], ringSteps(s.bass.notes, i, v.bassHold) * sixteenth * 0.92, time, 0.9); });
      if (cn && !m.chords) safely(function () { v.chords.triggerAttackRelease(cn.split("+"), ringSteps(s.chords.notes, i, v.chordHold) * sixteenth * 0.95, time, 0.7); });
      if (ln && !m.lead) safely(function () { v.lead.triggerAttackRelease(ln.split("+"), ringSteps(s.lead.notes, i, v.leadHold) * sixteenth * 0.9, time, 0.75); });
      Tone.getDraw().schedule(function () { setStep(i); }, time);
    }, ALL, "16n");
    e.seq.start(0);
    engine.current = e;
    applyParams(e, songRef.current, volumeRef.current);
    return e;
  }

  useEffect(function () { volumeRef.current = volume; if (engine.current) applyParams(engine.current, song, volume); }, [song, volume]);
  useEffect(function () {
    var e = engine.current;
    if (!e || e.voiceKey === voiceKey(song)) return;
    var old = e.voices;
    e.voices = makeVoices(song, e);
    e.voiceKey = voiceKey(song);
    setTimeout(function () { old.dispose(); }, 2500);
  }, [song.kit, song.bass.sound, song.chords.sound, song.lead.sound]);
  useEffect(function () {
    return function () {
      var e = engine.current;
      if (!e) return;
      var t = Tone.getTransport();
      safely(function () { t.stop(); t.cancel(); });
      safely(function () { e.seq.dispose(); });
      e.voices.dispose();
      [e.filter, e.comp, e.master, e.limiter, e.mix, e.duck, e.verbIn, e.reverb, e.echoIn, e.delay, e.echoTone].forEach(function (node) { safely(function () { node.dispose(); }); });
    };
  }, []);

  function play() {
    Tone.start().then(function () {
      ensureEngine();
      var t = Tone.getTransport();
      if (t.state === "started") { t.pause(); setPlaying(false); }
      else { t.start("+0.05"); setPlaying(true); setFollow(true); }
      setNote(Tone.getContext().state === "running" ? "" : "Your browser held the sound back. Tap Play again.");
    }).catch(function (err) { setNote("Sound could not start: " + ((err && err.message) || err)); });
  }
  function stop() {
    if (engine.current) Tone.getTransport().stop();
    setPlaying(false); setStep(-1);
  }
  function load(i) {
    setIndex(i); setSong(clone(library[i])); setBar(0);
    // A new beat starts from its first bar.
    if (engine.current && Tone.getTransport().state === "started") Tone.getTransport().position = 0;
  }
  function preview(id, value) {
    var e = engine.current;
    if (!e || !value) return;
    var v = e.voices, at = Tone.now() + 0.02;
    safely(function () {
      if (id === "bass") v.bass.triggerAttackRelease(String(value).split("+")[0], 0.3, at, 0.9);
      else if (id === "chords" || id === "lead") v[id].triggerAttackRelease(String(value).split("+"), 0.4, at, 0.7);
      else hitDrum(v, id, at, 0.85);
    });
  }
  function toggle(id, i) {
    var s = clone(songRef.current), value;
    if (PARTS.indexOf(id) >= 0) {
      var fallback = id === "bass" ? "C2" : id === "chords" ? "C4+E4+G4" : "C5";
      value = s[id].notes[i] ? null : nearbyNote(library[index][id].notes, s[id].notes, i, fallback);
      s[id].notes[i] = value;
    } else {
      value = s.tracks[id][i] ? 0 : 1;
      s.tracks[id][i] = value;
    }
    setSong(s);
    if (!playing) preview(id, value);
  }
  function toggleMute(id) {
    var m = Object.assign({}, mutedRef.current);
    m[id] = !m[id];
    mutedRef.current = m; setMutedState(m);
  }
  function vary() {
    var s = clone(songRef.current), orig = library[index];
    s.tracks.hat.forEach(function (_, i) {
      if (Math.random() < 0.2) s.tracks.hat[i] = s.tracks.hat[i] ? 0 : 1;
      if (Math.random() < 0.08) s.tracks.perc[i] = s.tracks.perc[i] ? 0 : 1;
      if (i % 4 !== 0 && Math.random() < 0.06) s.tracks.kick[i] = s.tracks.kick[i] ? 0 : 1;
      if (s.lead.notes[i] && Math.random() < 0.2) s.lead.notes[i] = null;
    });
    // A fill in the last beat of the loop: a snare or hat roll.
    var end = s.bars * 16;
    var roll = s.tracks.snare.some(Boolean) ? "snare" : "hat";
    for (var i = end - 4; i < end; i++) if (Math.random() < 0.7) s.tracks[roll][i] = i === end - 1 ? 2 : 1;
    s.bass.notes = s.bass.notes.map(function (v, j) { return v || Math.random() > 0.08 ? v : nearbyNote(orig.bass.notes, s.bass.notes, j, "C2"); });
    setSong(s);
  }
  function clear() {
    var s = clone(songRef.current), length = s.bars * 16;
    DRUMS.forEach(function (d) { s.tracks[d] = fill([], length, 0, hit); });
    PARTS.forEach(function (p) { s[p].notes = fill([], length, null, function () { return null; }); });
    setSong(s);
  }

  var viewBar = follow && playing && step >= 0 ? Math.floor(step / 16) : Math.min(bar, song.bars - 1);

  function cell(t, i) {
    var idx = viewBar * 16 + i;
    var isNote = PARTS.indexOf(t.id) >= 0;
    var value = isNote ? song[t.id].notes[idx] : song.tracks[t.id][idx];
    var on = !!value, now = playing && step === idx;
    var shown = (i < 8) === (page === 0);
    var text = isNote && value ? String(value).split("+")[0] + (String(value).indexOf("+") > 0 ? "+" : "") : "";
    return h("button", {
      key: i, type: "button", onClick: function () { toggle(t.id, idx); },
      "aria-label": t.label + " step " + (idx + 1) + (on ? " on" : " off"), "aria-pressed": on,
      className: "h-11 min-w-0 items-center justify-center overflow-hidden rounded-md text-[10px] font-semibold text-neutral-950 " + (shown ? "flex" : "hidden sm:flex") + (now ? " ring-2 ring-white" : ""),
      style: { background: on ? t.color : i % 4 === 0 ? "rgba(255,255,255,0.13)" : "rgba(255,255,255,0.06)", opacity: on && !isNote && value === 1 ? 0.85 : 1, filter: now && on ? "brightness(1.35)" : "none" }
    }, text);
  }

  var small = "h-11 rounded-full bg-white/10 px-3 text-sm font-medium text-neutral-100 sm:px-4";
  var barList = [];
  for (var b = 0; b < song.bars; b++) barList.push(b);
  return h("div", { className: "flex h-full min-h-full flex-col bg-neutral-950 text-neutral-100" },
    h("div", { className: "flex flex-wrap items-center gap-2 border-b border-white/10 p-3" },
      h("button", { type: "button", onClick: play, className: "flex h-12 min-w-[7.5rem] items-center justify-center rounded-full px-5 text-base font-semibold " + (playing ? "bg-rose-500 text-white" : "bg-emerald-400 text-neutral-950") }, playing ? "❚❚ Pause" : "▶ Play"),
      h("button", { type: "button", onClick: stop, "aria-label": "Stop", className: "h-12 w-12 rounded-full bg-white/10 text-lg" }, "■"),
      h("div", { className: "min-w-0 flex-1 px-1" },
        h("div", { className: "truncate text-base font-semibold" }, song.name),
        h("div", { className: "truncate text-xs text-neutral-400" }, [song.genre, KITS[song.kit].label + " kit", song.bars + (song.bars > 1 ? " bars" : " bar")].filter(Boolean).join(" · "))),
      h("div", { className: "flex items-center gap-1 rounded-full bg-white/5 p-1" },
        h("button", { type: "button", "aria-label": "Slower", onClick: function () { update({ bpm: Math.max(60, song.bpm - 1) }); }, className: "h-11 w-11 rounded-full bg-white/10 text-lg" }, "−"),
        h("div", { className: "w-14 text-center" },
          h("div", { className: "text-base font-semibold tabular-nums leading-tight" }, song.bpm),
          h("div", { className: "text-[11px] text-neutral-400" }, "BPM")),
        h("button", { type: "button", "aria-label": "Faster", onClick: function () { update({ bpm: Math.min(200, song.bpm + 1) }); }, className: "h-11 w-11 rounded-full bg-white/10 text-lg" }, "+"))),
    song.lyrics.some(Boolean) ? h(Lyrics, { lines: song.lyrics, bar: viewBar }) : null,
    h("div", { className: "min-h-0 flex-1 space-y-5 overflow-y-auto p-3" },
      h("section", null,
        h("h2", { className: "mb-2 text-xs font-semibold uppercase tracking-wide text-neutral-400" }, "Beats"),
        h("div", { className: "-mx-3 flex gap-2 overflow-x-auto px-3 pb-1 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0", style: { scrollbarWidth: "none" } }, library.map(function (s, i) {
          return h("button", { key: i, type: "button", onClick: function () { load(i); }, "aria-pressed": i === index,
            className: "h-11 shrink-0 whitespace-nowrap rounded-full px-4 text-sm font-medium " + (i === index ? "bg-white text-neutral-950" : "bg-white/10 text-neutral-200") }, s.name);
        }))),
      h("section", null,
        h("div", { className: "mb-2 flex flex-wrap items-center justify-end gap-1.5 sm:gap-2" },
          h("h2", { className: "mr-auto hidden text-xs font-semibold uppercase tracking-wide text-neutral-400 sm:block" }, "Pattern"),
          h("div", { className: "mr-auto flex rounded-full bg-white/5 p-1 sm:hidden" }, ["1–8", "9–16"].map(function (label, p) {
            return h("button", { key: label, type: "button", onClick: function () { setPage(p); }, "aria-pressed": page === p,
              className: "h-9 rounded-full px-3 text-xs font-medium " + (page === p ? "bg-white text-neutral-950" : "text-neutral-300") }, label);
          })),
          h("button", { type: "button", onClick: vary, className: small }, "Vary"),
          h("button", { type: "button", onClick: function () { load(index); }, className: small }, "Reset"),
          h("button", { type: "button", onClick: clear, className: small }, "Clear")),
        song.bars > 1 ? h("div", { className: "mb-2 flex items-center gap-1.5" },
          h("span", { className: "w-14 shrink-0 text-xs text-neutral-400 sm:w-20" }, "Bar"),
          barList.map(function (bi) {
            var on = bi === viewBar, live = playing && step >= 0 && Math.floor(step / 16) === bi;
            return h("button", { key: bi, type: "button", onClick: function () { setBar(bi); setFollow(false); }, "aria-pressed": on,
              className: "relative h-9 flex-1 rounded-lg text-xs font-semibold sm:max-w-[6rem] " + (on ? "bg-white text-neutral-950" : "bg-white/10 text-neutral-300") },
              bi + 1, live ? h("span", { className: "absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-emerald-400" }) : null);
          })) : null,
        h("div", { className: "space-y-1.5" }, TRACKS.map(function (t) {
          var off = !!muted[t.id];
          return h("div", { key: t.id, className: "flex items-center gap-1.5" },
            h("button", { type: "button", onClick: function () { toggleMute(t.id); }, "aria-pressed": off, "aria-label": (off ? "Unmute " : "Mute ") + t.label,
              className: "h-11 w-14 shrink-0 rounded-lg text-xs font-semibold sm:w-20 " + (off ? "bg-white/5 text-neutral-600 line-through" : "bg-white/10"), style: off ? undefined : { color: t.color } }, t.label),
            h("div", { className: "grid min-w-0 flex-1 grid-cols-8 gap-1 sm:grid-cols-[repeat(16,minmax(0,1fr))]" }, BAR.map(function (i) { return cell(t, i); })));
        }))),
      h("section", { className: "space-y-2" },
        h("h2", { className: "text-xs font-semibold uppercase tracking-wide text-neutral-400" }, "Sounds"),
        h(Chips, { label: "Kit", names: KIT_NAMES, labels: KITS, value: song.kit, onPick: function (v) { update({ kit: v }); } }),
        h(Chips, { label: "Bass", names: BASS_NAMES, labels: BASSES, value: song.bass.sound, onPick: function (v) { update({ bass: Object.assign({}, song.bass, { sound: v }) }); } }),
        h(Chips, { label: "Chords", names: SYNTH_NAMES, labels: SYNTHS, value: song.chords.sound, onPick: function (v) { update({ chords: Object.assign({}, song.chords, { sound: v }) }); } }),
        h(Chips, { label: "Lead", names: SYNTH_NAMES, labels: SYNTHS, value: song.lead.sound, onPick: function (v) { update({ lead: Object.assign({}, song.lead, { sound: v }) }); } })),
      h("section", null,
        h("h2", { className: "mb-1 text-xs font-semibold uppercase tracking-wide text-neutral-400" }, "Mix"),
        h("div", { className: "grid gap-x-6 sm:grid-cols-2" },
          h(Slider, { label: "Tempo", min: 60, max: 200, step: 1, value: song.bpm, onChange: function (v) { update({ bpm: v }); }, show: function (v) { return v + " BPM"; } }),
          h(Slider, { label: "Swing", min: 0, max: 0.6, step: 0.01, value: song.swing, onChange: function (v) { update({ swing: v }); }, show: pct }),
          h(Slider, { label: "Pump", min: 0, max: 1, step: 0.01, value: song.fx.pump, onChange: function (v) { updateFx({ pump: v }); }, show: pct }),
          h(Slider, { label: "Space", min: 0, max: 1, step: 0.01, value: song.fx.space, onChange: function (v) { updateFx({ space: v }); }, show: pct }),
          h(Slider, { label: "Echo", min: 0, max: 1, step: 0.01, value: song.fx.delay, onChange: function (v) { updateFx({ delay: v }); }, show: pct }),
          h(Slider, { label: "Filter", min: 0, max: 1, step: 0.01, value: song.fx.filter, onChange: function (v) { updateFx({ filter: v }); }, show: function (v) { return v >= 0.99 ? "Open" : Math.round(200 * Math.pow(80, v)) + " Hz"; } }),
          h(Slider, { label: "Volume", min: 0, max: 1, step: 0.01, value: volume, onChange: setVolume, show: pct }))),
      note ? h("p", { className: "text-sm text-amber-300" }, note) : null,
      h("p", { className: "pb-2 text-xs text-neutral-500" }, "Tap a square to add or remove a hit, and a name to mute it. On an iPhone, turn off silent mode to hear it.")));
}

exports.BeatStudio = BeatStudio;
exports.default = BeatStudio;
exports.normalizeSong = normalizeSong;
exports.PRESETS = PRESETS;
exports.KITS = KIT_NAMES;
exports.BASS_SOUNDS = BASS_NAMES;
exports.SYNTH_SOUNDS = SYNTH_NAMES;
`;
