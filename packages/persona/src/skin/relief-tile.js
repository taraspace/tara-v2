// Seamless stylized skin microrelief tile, 55 mm wide.
// R,G: height slopes dh/dx, dh/dy, slope = (v - 128) / 254 (range about ±0.5)
// B: cavity (0 = no shadow), A: 255
const TILE_MM = 55, TAU = Math.PI * 2

function rng(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6D2B79F5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// Periodic low-frequency noise from integer-frequency waves, roughly in [-1, 1]
function lowNoise(r, n, waves, maxK) {
  const out = new Float32Array(n * n), cs = new Float32Array(n), sn = new Float32Array(n)
  let norm = 0
  for (let w = 0; w < waves; w++) {
    const kx = Math.round((r() * 2 - 1) * maxK), ky = Math.round((r() * 2 - 1) * maxK) || 1
    const ph = r() * TAU, amp = 1 / (1 + Math.hypot(kx, ky))
    norm += amp
    for (let x = 0; x < n; x++) {
      const a = TAU * kx * x / n
      cs[x] = Math.cos(a); sn[x] = Math.sin(a)
    }
    for (let y = 0, i = 0; y < n; y++) {
      const b = TAU * ky * y / n + ph, cb = Math.cos(b) * amp, sb = Math.sin(b) * amp
      for (let x = 0; x < n; x++, i++) out[i] += cs[x] * cb - sn[x] * sb
    }
  }
  for (let i = 0; i < out.length; i++) out[i] /= norm
  return out
}

export function reliefTile(index = 2, size = 512) {
  const n = size | 0, v = (((index | 0) % 9) + 9) % 9
  const r = rng(Math.imul(v + 1, 0x9E3779B9))
  const px = TILE_MM / n

  // Per-variation parameters (mm)
  const gx = 30 + Math.floor(r() * 16)
  const gy = Math.max(8, Math.round(gx * (0.75 + r() * 0.5)))
  const furrowW = 0.2 + r() * 0.14, furrowD = 0.018 + r() * 0.02
  const poreCount = 120 + Math.floor(r() * 300)
  const lowAmp = 0.006 + r() * 0.008

  const low = lowNoise(r, n, 6, 4), mod = lowNoise(r, n, 5, 6)

  // Jittered periodic feature points
  const pts = new Float32Array(gx * gy * 2)
  for (let i = 0; i < pts.length; i++) pts[i] = r()

  // Cellular furrow network: depth from F2 - F1
  const dep = new Float32Array(n * n)
  const sx = TILE_MM / gx, sy = TILE_MM / gy
  for (let y = 0, i = 0; y < n; y++) {
    const cv = y / n * gy, cy = Math.floor(cv)
    for (let x = 0; x < n; x++, i++) {
      const cu = x / n * gx, cx = Math.floor(cu)
      let f1 = 1e9, f2 = 1e9
      for (let oy = -1; oy <= 1; oy++) {
        const row = ((cy + oy + gy) % gy) * gx
        for (let ox = -1; ox <= 1; ox++) {
          const k = (row + (cx + ox + gx) % gx) * 2
          const dx = (cx + ox + pts[k] - cu) * sx, dy = (cy + oy + pts[k + 1] - cv) * sy
          const d = dx * dx + dy * dy
          if (d < f1) { f2 = f1; f1 = d; } else if (d < f2) f2 = d
        }
      }
      const t = (Math.sqrt(f2) - Math.sqrt(f1)) / furrowW
      if (t < 1) dep[i] = furrowD * (0.65 + 0.35 * mod[i]) * (1 - t) * (1 - t)
    }
  }

  // Variable pore pits, splatted with wraparound
  for (let p = 0; p < poreCount; p++) {
    const cx = r() * n, cy = r() * n
    const rad = (0.1 + r() * r() * 0.22) / px, d0 = 0.015 + r() * 0.045
    const span = Math.ceil(rad * 2.6), inv = 1 / (rad * rad)
    const x0 = Math.floor(cx), y0 = Math.floor(cy)
    for (let oy = -span; oy <= span; oy++) {
      const yy = y0 + oy, dy = yy - cy, row = (((yy % n) + n) % n) * n
      for (let ox = -span; ox <= span; ox++) {
        const xx = x0 + ox, dx = xx - cx
        dep[row + ((xx % n) + n) % n] += d0 * Math.exp(-(dx * dx + dy * dy) * inv)
      }
    }
  }

  // Height (mm) = low-frequency undulation minus furrows and pores
  const h = new Float32Array(n * n)
  for (let i = 0; i < h.length; i++) h[i] = low[i] * lowAmp - dep[i]

  // Tiled central differences, then encode
  const out = new Uint8Array(n * n * 4)
  const k = 254 / (2 * px), cav = 255 / 0.06
  for (let y = 0, i = 0, o = 0; y < n; y++) {
    const yu = ((y + n - 1) % n) * n, yd = ((y + 1) % n) * n, yr = y * n
    for (let x = 0; x < n; x++, i++, o += 4) {
      const sxv = 128 + (h[yr + (x + 1) % n] - h[yr + (x + n - 1) % n]) * k
      const syv = 128 + (h[yd + x] - h[yu + x]) * k
      const c = dep[i] * cav
      out[o] = sxv < 0 ? 0 : sxv > 255 ? 255 : sxv + 0.5
      out[o + 1] = syv < 0 ? 0 : syv > 255 ? 255 : syv + 0.5
      out[o + 2] = c > 255 ? 255 : c + 0.5
      out[o + 3] = 255
    }
  }
  return out
}
