export function pack(rects, size = 4096, gutter = 3) {
  const n = rects.length
  if (!n) return { scale: 1, placements: [] }
  const g2 = 2 * gutter
  const inner = size - g2
  if (!(inner > 0)) throw new Error('pack: gutter too large for size')
  // Deterministic order: short side (the lying-flat height) descending, then long side, then index
  const order = new Uint32Array(n)
  let area = 0
  let maxSide = 0
  for (let i = 0; i < n; i++) {
    const r = rects[i]
    order[i] = i
    area += r.w * r.h
    maxSide = Math.max(maxSide, r.w, r.h)
  }
  order.sort((p, q) => {
    const a = rects[p]
    const b = rects[q]
    return Math.min(b.w, b.h) - Math.min(a.w, a.h) || Math.max(b.w, b.h) - Math.max(a.w, a.h) || p - q
  })
  // Skyline bottom-left packing at scale s, returns null when something does not fit
  const attempt = s => {
    const sx = [0]
    const sy = [0]
    const sw = [size]
    const px = new Int32Array(n)
    const py = new Int32Array(n)
    const rot = new Uint8Array(n)
    for (let o = 0; o < n; o++) {
      const id = order[o]
      const a = Math.ceil(s * rects[id].w) + g2
      const b = Math.ceil(s * rects[id].h) + g2
      let bi = -1
      let bt = Infinity
      let by = 0
      let br = 0
      const turns = a === b ? 1 : 2
      for (let t = 0; t < turns; t++) {
        const pw = t ? b : a
        const ph = t ? a : b
        if (ph > size) continue
        for (let i = 0; i < sx.length && sx[i] + pw <= size; i++) {
          let y = sy[i]
          let rem = pw - sw[i]
          for (let k = i + 1; rem > 0 && y + ph < bt; k++) {
            if (sy[k] > y) y = sy[k]
            rem -= sw[k]
          }
          if (y + ph < bt && y + ph <= size) {
            bt = y + ph
            bi = i
            by = y
            br = t
          }
        }
      }
      if (bi < 0) return null
      const pw = br ? b : a
      const x = sx[bi]
      const end = x + pw
      let j = bi
      while (j < sx.length && sx[j] + sw[j] <= end) j++
      if (j < sx.length && sx[j] < end) {
        sw[j] -= end - sx[j]
        sx[j] = end
      }
      sx.splice(bi, j - bi, x)
      sy.splice(bi, j - bi, bt)
      sw.splice(bi, j - bi, pw)
      if (bi + 1 < sx.length && sy[bi + 1] === bt) {
        sw[bi] += sw[bi + 1]
        sx.splice(bi + 1, 1)
        sy.splice(bi + 1, 1)
        sw.splice(bi + 1, 1)
      }
      if (bi > 0 && sy[bi - 1] === bt) {
        sw[bi - 1] += sw[bi]
        sx.splice(bi, 1)
        sy.splice(bi, 1)
        sw.splice(bi, 1)
      }
      px[id] = x
      py[id] = by
      rot[id] = br
    }
    return { px, py, rot }
  }
  // Upper bound: total area must fit and the longest side must fit along one axis
  let lo = 0
  let hi = Math.min(inner / maxSide, size / Math.sqrt(area))
  let best = null
  for (let it = 0; it < 48 && hi - lo > hi * 1e-4; it++) {
    const mid = (lo + hi) / 2
    const res = attempt(mid)
    if (res) {
      best = res
      lo = mid
    } else hi = mid
  }
  if (!best) throw new Error('pack: rects cannot fit, even at minimal scale')
  const placements = new Array(n)
  for (let i = 0; i < n; i++) {
    placements[i] = { x: best.px[i] + gutter, y: best.py[i] + gutter, rotated: best.rot[i] === 1 }
  }
  return { scale: lo, placements }
}
