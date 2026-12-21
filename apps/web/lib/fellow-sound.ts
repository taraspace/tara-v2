/** A small chime when a Fellow starts a scheduled run. No asset, no server call; sound is optional. */
export type FellowRun = { id: string; runs: number };

/** True when any Fellow has started a run since the previous list was read. */
export function newFellowRun(previous: ReadonlyMap<string, number> | null, fellows: readonly FellowRun[]): boolean {
  if (!previous) return false;
  return fellows.some((fellow) => {
    const before = previous.get(fellow.id);
    return before !== undefined && fellow.runs > before;
  });
}

let audio: AudioContext | null = null;

export function playFellowChime() {
  if (typeof window === "undefined") return;
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return;
  try {
    const context = (audio ??= new Ctor());
    const chime = () => {
      const now = context.currentTime;
      for (const [at, frequency, length] of [[0, 660, 0.12], [0.11, 880, 0.2]] as const) {
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        oscillator.type = "sine";
        oscillator.frequency.setValueAtTime(frequency, now + at);
        gain.gain.setValueAtTime(0.0001, now + at);
        gain.gain.exponentialRampToValueAtTime(0.08, now + at + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + at + length);
        oscillator.connect(gain);
        gain.connect(context.destination);
        oscillator.start(now + at);
        oscillator.stop(now + at + length + 0.02);
      }
    };
    if (context.state === "suspended") void context.resume().then(chime, () => {});
    else chime();
  } catch {
    // Autoplay rules or no audio device: the screen still updates.
  }
}
