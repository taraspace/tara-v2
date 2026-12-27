"use client";

import { useEffect, useRef } from "react";

import { listening } from "@/lib/media/deck";
import { useMedia } from "@/lib/media/use-media";

/** Bars on each side of the middle. */
const HALF = 28;

/**
 * Bars that follow the music, low notes in the middle, with a reflection and a glow that follows the bass. Drawn only
 * while there is something to show. For someone who asked their computer for less motion it moves slower and less.
 * Its colour is the text colour it is given.
 */
export function Visualizer({ audio, className = "" }: { audio: HTMLAudioElement | null; className?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { playing } = useMedia(audio);

  useEffect(() => {
    const shown = canvas.current;
    const pen = shown?.getContext("2d");
    if (!shown || !pen) return;
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const bars = new Float32Array(HALF);
    let bytes = new Uint8Array(0);
    let frame = 0;
    let glow = 0;
    let colour = "";

    const draw = () => {
      const analyser = playing ? listening() : null;
      if (analyser) {
        if (bytes.length !== analyser.frequencyBinCount) bytes = new Uint8Array(analyser.frequencyBinCount);
        analyser.getByteFrequencyData(bytes);
      }
      const nyquist = (analyser?.context.sampleRate ?? 44100) / 2;
      let most = 0;
      for (let i = 0; i < HALF; i++) {
        let level = 0;
        if (analyser) {
          // 40 Hz to 12 kHz, each bar the same step to the ear.
          const [low, high] = [40 * 300 ** (i / HALF), 40 * 300 ** ((i + 1) / HALF)].map((hertz) => (hertz / nyquist) * bytes.length);
          for (let bin = Math.floor(low); bin <= Math.floor(high); bin++) level = Math.max(level, bytes[bin] ?? 0);
          // High notes are quieter in nearly all music: lift them a little, and leave out the floor.
          level = Math.max(0, level / 255 - 0.2) * (1.05 + (i / HALF) * 0.6);
          level = Math.min(1, level) * (calm ? 0.6 : 1);
        }
        bars[i] += (level - bars[i]) * (level > bars[i] ? (calm ? 0.08 : 0.45) : (calm ? 0.04 : 0.12));
        most = Math.max(most, bars[i]);
      }
      const bass = (bars[0] + bars[1] + bars[2] + bars[3]) / 4;
      glow += (bass - glow) * (calm ? 0.04 : 0.2);

      const { width, height } = shown;
      const [middle, floor] = [width / 2, height * 0.72];
      pen.clearRect(0, 0, width, height);
      pen.fillStyle = colour;
      const light = pen.createRadialGradient(middle, floor, 0, middle, floor, Math.max(1, width * 0.45));
      light.addColorStop(0, colour);
      light.addColorStop(1, "transparent");
      pen.globalAlpha = 0.06 + glow * 0.28;
      pen.fillStyle = light;
      pen.fillRect(0, 0, width, height);
      pen.fillStyle = colour;
      const step = width / (HALF * 2);
      const wide = Math.max(2, step * 0.56);
      for (let i = 0; i < HALF; i++) {
        const tall = Math.max(wide, bars[i] * floor * 0.94);
        for (const side of [-1, 1]) {
          const x = middle + side * (i + 0.5) * step - wide / 2;
          pen.globalAlpha = 1 - (i / HALF) * 0.55;
          pen.beginPath();
          pen.roundRect(x, floor - tall, wide, tall, wide / 2);
          pen.fill();
          pen.globalAlpha *= 0.2;
          pen.beginPath();
          pen.roundRect(x, floor + 4, wide, Math.min(tall * 0.38, height - floor - 4), wide / 2);
          pen.fill();
        }
      }
      pen.globalAlpha = 1;
      // Paused: the bars fall, then it rests.
      frame = playing ? requestAnimationFrame(draw) : most > 0.004 ? requestAnimationFrame(draw) : 0;
    };

    const fit = () => {
      const { width, height } = shown.getBoundingClientRect();
      const sharp = Math.min(2, window.devicePixelRatio || 1);
      shown.width = Math.max(1, Math.round(width * sharp));
      shown.height = Math.max(1, Math.round(height * sharp));
      colour = getComputedStyle(shown).color;
      cancelAnimationFrame(frame);
      draw();
    };
    const size = new ResizeObserver(fit);
    size.observe(shown);
    // Another theme has another colour.
    const look = new MutationObserver(fit);
    look.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style", "data-theme"] });
    return () => { size.disconnect(); look.disconnect(); cancelAnimationFrame(frame); };
  }, [playing]);

  return <canvas ref={canvas} aria-hidden="true" className={className} />;
}
