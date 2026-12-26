import { type Light } from "./forest-pictures";

const HOW_MANY: Record<Light, number> = { morning: 60, autumn: 26, rain: 90, night: 34 };
type Mote = { x: number; y: number; size: number; turn: number; speed: number };

/** What floats in the air: pollen, leaves, rain or fireflies. With `moving` false it is drawn once. Returns how to stop it. */
export function drawAir(canvas: HTMLCanvasElement, light: Light, moving: boolean): () => void {
  const context = canvas.getContext("2d");
  if (!context) return () => {};
  const paint = context;
  let width = 0;
  let height = 0;
  const between = (from: number, to: number) => from + Math.random() * (to - from);
  const fit = () => { width = canvas.width = canvas.clientWidth; height = canvas.height = canvas.clientHeight; };
  fit();
  const motes: Mote[] = Array.from({ length: Math.round(HOW_MANY[light] * Math.min(1, width / 900 + 0.25)) }, () => ({ x: between(0, width), y: between(0, height * 0.86), size: between(0.4, 1), turn: between(0, 6.3), speed: between(0.5, 1) }));

  const step: Record<Light, (mote: Mote, time: number) => void> = {
    morning(mote, time) {
      mote.y -= 0.12 * time * mote.speed;
      mote.x += Math.sin(mote.turn) * 0.25 * time;
      paint.fillStyle = `rgba(255,248,205,${0.25 + 0.4 * Math.abs(Math.sin(mote.turn))})`;
      paint.beginPath();
      paint.arc(mote.x, mote.y, 1.1 + mote.size * 1.3, 0, 7);
      paint.fill();
    },
    autumn(mote, time) {
      mote.y += 0.7 * time * mote.speed;
      mote.x += Math.sin(mote.turn * 1.4) * 0.9 * time;
      const long = 7 + mote.size * 8;
      paint.save();
      paint.translate(mote.x, mote.y);
      paint.rotate(mote.turn * 1.6);
      paint.scale(1, Math.cos(mote.turn * 2.1));
      paint.fillStyle = mote.size > 0.7 ? "#E9A23B" : "#C4551D";
      paint.beginPath();
      paint.moveTo(-long, 0);
      paint.quadraticCurveTo(0, -long * 0.75, long, 0);
      paint.quadraticCurveTo(0, long * 0.75, -long, 0);
      paint.fill();
      paint.restore();
    },
    rain(mote, time) {
      mote.y += 11 * time * mote.speed;
      paint.strokeStyle = `rgba(214,240,240,${0.1 + 0.2 * mote.size})`;
      paint.beginPath();
      paint.moveTo(mote.x, mote.y);
      paint.lineTo(mote.x - 1.5, mote.y + 16 + 16 * mote.size);
      paint.stroke();
    },
    night(mote, time) {
      mote.x += Math.cos(mote.turn * 0.9) * 0.5 * time;
      mote.y += Math.sin(mote.turn * 1.3) * 0.4 * time;
      const bright = 0.25 + 0.75 * Math.abs(Math.sin(mote.turn * 1.1));
      const reach = 9 + 9 * mote.size;
      const glow = paint.createRadialGradient(mote.x, mote.y, 0, mote.x, mote.y, reach);
      glow.addColorStop(0, `rgba(255,244,190,${bright})`);
      glow.addColorStop(0.2, `rgba(255,206,92,${bright * 0.6})`);
      glow.addColorStop(1, "rgba(255,190,60,0)");
      paint.fillStyle = glow;
      paint.fillRect(mote.x - reach, mote.y - reach, reach * 2, reach * 2);
    },
  };

  let frame = 0;
  let last = 0;
  function draw(now: number) {
    const time = Math.min(50, now - last) / 16;
    last = now;
    paint.clearRect(0, 0, width, height);
    for (const mote of motes) {
      mote.turn += 0.02 * time * mote.speed;
      step[light](mote, time);
      if (mote.y > height * 0.9) mote.y = -20;
      if (mote.y < -24) mote.y = height * 0.85;
      if (mote.x > width + 20) mote.x = -10;
      if (mote.x < -20) mote.x = width + 10;
    }
  }
  draw(0);
  const loop = (now: number) => { draw(now); frame = requestAnimationFrame(loop); };
  // Only while the top of the page is on screen.
  const seen = new IntersectionObserver(([entry]) => {
    cancelAnimationFrame(frame);
    if (entry.isIntersecting && moving) frame = requestAnimationFrame(loop);
  });
  seen.observe(canvas);
  const resized = new ResizeObserver(() => { if (canvas.clientWidth !== width || canvas.clientHeight !== height) { fit(); draw(last); } });
  resized.observe(canvas);
  return () => { cancelAnimationFrame(frame); seen.disconnect(); resized.disconnect(); };
}
