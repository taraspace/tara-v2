"use client";

import { useEffect, useState, type CSSProperties } from "react";
import {
  Pause,
  Play,
  RefreshCw,
  TrendingUp,
} from "lucide-react";
import {
  enableAudio,
  startSignal,
  stopSignal,
} from "@/lib/audio-engine";

export type ArtifactProps = {
  active?: boolean;
  soundEnabled?: boolean;
  onRequestSound?: () => void;
};

export function OrbitArtifact() {
  const [paused, setPaused] = useState(false);

  return (
    <div className={`artifact-canvas orbit-canvas ${paused ? "is-paused" : ""}`}>
      <button
        className="artifact-hit"
        type="button"
        aria-label={paused ? "Resume orbit animation" : "Pause orbit animation"}
        onClick={() => setPaused((value) => !value)}
      />

      <div className="orbit-stars" aria-hidden="true" />
      <div className="orbit-system" aria-hidden="true">
        <div className="orbit-sun" />
        <div className="orbit-ring orbit-ring-one">
          <span className="orbit-planet planet-one" />
        </div>
        <div className="orbit-ring orbit-ring-two">
          <span className="orbit-planet planet-two" />
        </div>
        <div className="orbit-ring orbit-ring-three">
          <span className="orbit-planet planet-three" />
        </div>
      </div>

      <div className="orbit-hud">
        <span className="artifact-kicker">ORBIT / 001</span>
        <span className="artifact-status">
          <span className="status-dot" />
          {paused ? "Paused" : "Live"}
        </span>
      </div>

      <span className="orbit-hint">
        {paused ? "Tap to resume" : "Tap to pause"}
      </span>
    </div>
  );
}

export function LiquidArtifact() {
  const [pressed, setPressed] = useState(false);
  const [presses, setPresses] = useState(0);

  return (
    <div className={`artifact-canvas liquid-canvas ${pressed ? "is-pressed" : ""}`}>
      <div className="liquid-blob liquid-blob-a" aria-hidden="true" />
      <div className="liquid-blob liquid-blob-b" aria-hidden="true" />

      <div className="liquid-panel">
        <span className="artifact-kicker">TACTILE / 002</span>
        <div className="liquid-content">
          <p className="liquid-headline">
            Soft interfaces.
            <br />
            Sharp intent.
          </p>
          <button
            className="liquid-button"
            type="button"
            onPointerDown={() => setPressed(true)}
            onPointerUp={() => setPressed(false)}
            onPointerLeave={() => setPressed(false)}
            onClick={() => setPresses((value) => value + 1)}
          >
            <span className="liquid-button-dot" />
            {pressed ? "Morphing" : presses ? `Pressed ${presses}×` : "Hold me"}
          </button>
          <span className="liquid-caption">A button with a pulse.</span>
        </div>
      </div>
    </div>
  );
}

const waveBars = [
  34, 58, 42, 76, 54, 92, 61, 38, 72, 48, 84, 56, 98, 64, 44, 78, 52, 88,
  36, 68, 46, 82, 58, 94, 50, 74, 40, 86, 62, 96, 54, 80, 42, 70, 48, 90,
  60, 76, 38, 66, 52, 88,
];

export function WaveArtifact({
  active = true,
  soundEnabled = false,
  onRequestSound,
}: ArtifactProps) {
  const [playing, setPlaying] = useState(true);

  useEffect(() => {
    if (active && soundEnabled && playing) {
      startSignal();

      return () => {
        stopSignal();
      };
    }

    stopSignal();
    return undefined;
  }, [active, playing, soundEnabled]);

  async function togglePlayback() {
    if (!soundEnabled) {
      onRequestSound?.();
      await enableAudio();
      setPlaying(true);
      return;
    }

    setPlaying((value) => !value);
  }

  const isAudible = soundEnabled && playing;

  return (
    <div className={`artifact-canvas wave-canvas ${playing ? "is-playing" : ""}`}>
      <div className="wave-aurora" aria-hidden="true" />

      <div className="wave-top">
        <span className="artifact-kicker">SIGNAL / 003</span>
        <span className="wave-time">00:42</span>
      </div>

      <div className="wave-track" aria-hidden="true">
        {waveBars.map((height, index) => (
          <span
            key={`${height}-${index}`}
            style={
              {
                "--bar-height": `${height}%`,
                "--bar-index": index,
              } as CSSProperties
            }
          />
        ))}
      </div>

      <button
        className="wave-play wave-play-center"
        type="button"
        aria-label={
          !soundEnabled
            ? "Enable sound and play the signal"
            : playing
              ? "Pause the signal"
              : "Play the signal"
        }
        onClick={togglePlayback}
      >
        {isAudible ? (
          <Pause size={22} fill="currentColor" />
        ) : (
          <Play size={22} fill="currentColor" />
        )}
      </button>
    </div>
  );
}

const chartData = {
  "7D": {
    value: "$42,860",
    path: "M0 108 C 30 88, 46 112, 76 82 S 122 44, 152 70 S 196 96, 228 58 S 278 28, 320 42",
  },
  "30D": {
    value: "$118,400",
    path: "M0 116 C 28 100, 50 104, 78 92 S 118 76, 148 88 S 190 54, 224 66 S 280 20, 320 30",
  },
};

export function DashboardArtifact() {
  const [range, setRange] = useState<"7D" | "30D">("7D");
  const data = chartData[range];

  return (
    <div className="artifact-canvas dashboard-canvas">
      <div className="dash-shell">
        <div className="dash-header">
          <span className="artifact-kicker">PULSE / 004</span>
          <span className="dash-live">
            <span className="status-dot" />
            live
          </span>
        </div>

        <div className="dash-metric">
          <span className="dash-label">Net volume</span>
          <strong>{data.value}</strong>
          <span className="dash-change">
            <TrendingUp size={13} />
            +18.4%
          </span>
        </div>

        <div className="dash-footer">
          <div className="dash-tabs" aria-label="Chart range">
            {(["7D", "30D"] as const).map((option) => (
              <button
                key={option}
                type="button"
                className={range === option ? "is-active" : ""}
                onClick={() => setRange(option)}
              >
                {option}
              </button>
            ))}
          </div>
          <span className="dash-updated">updated now</span>
        </div>

        <svg
          className="dash-chart"
          viewBox="0 0 320 140"
          role="img"
          aria-label="Sparkline chart showing net volume growth"
        >
          <defs>
            <linearGradient id="dash-fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="rgb(104 241 185 / 32%)" />
              <stop offset="100%" stopColor="rgb(104 241 185 / 0%)" />
            </linearGradient>
          </defs>
          <path
            className="dash-area"
            d={`${data.path} L320 140 L0 140 Z`}
            fill="url(#dash-fill)"
          />
          <path className="dash-line" d={data.path} />
        </svg>
      </div>
    </div>
  );
}

const typeSets = [
  {
    word: "MAKE IT MOVE",
    note: "motion study 01",
    background: "#f3e8d6",
    color: "#ff5c35",
  },
  {
    word: "RENDER THE IDEA",
    note: "artifact study 02",
    background: "#dff4e8",
    color: "#1f5f46",
  },
  {
    word: "SHIP THE FEELING",
    note: "interface study 03",
    background: "#e9e2ff",
    color: "#5530a5",
  },
  {
    word: "NO CODE. JUST ARTIFACTS.",
    note: "swarmgg study 04",
    background: "#ffe3eb",
    color: "#9d214d",
  },
];

export function TypeArtifact() {
  const [index, setIndex] = useState(0);
  const current = typeSets[index];

  return (
    <button
      type="button"
      className="artifact-canvas type-canvas"
      style={
        {
          "--type-background": current.background,
          "--type-color": current.color,
        } as CSSProperties
      }
      onClick={() => setIndex((value) => (value + 1) % typeSets.length)}
      aria-label="Shuffle kinetic type poster"
    >
      <span className="type-kicker">KINETIC TYPE / 005</span>
      <span className="type-word" key={current.word}>
        {current.word}
      </span>
      <span className="type-footer">
        <span>{current.note}</span>
        <span className="type-shuffle">
          <RefreshCw size={13} />
          tap to shuffle
        </span>
      </span>
    </button>
  );
}
