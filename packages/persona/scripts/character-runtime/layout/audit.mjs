// auditLayout: validates a triangular texture-atlas UV layout
//
// uv      flat array of u,v pairs (Float32Array expected)
// indices flat array of vertex indices into uv, three per triangle
// returns {coverage, triangles, minArea}; coverage is the summed UV area, i.e. the fraction of the unit square
// throws  Error naming the offending triangle(s)
//
// Robustness: side() always evaluates an edge from its lexicographically smaller endpoint, so
// side(a,b,p) === -side(b,a,p) bit for bit, and it is exactly 0 when p equals a or b. A valid triangle
// is strictly positive on all three of its edges, so a neighbour across a fully shared edge always
// sees that edge as separating. Coordinate differences of float32 values are exact in doubles when
// nonzero coordinates are >= 2^-29; rounding of the products is monotone, so the sign is then
// never wrong, only (for extreme slivers) collapsed to 0, which counts as touching.

const side = (ax, ay, bx, by, px, py) =>
  ax < bx || (ax === bx && ay < by)
    ? (bx - ax) * (py - ay) - (by - ay) * (px - ax)
    : (ay - by) * (px - bx) - (ax - bx) * (py - by)

// true if some edge of triangle at offset a has every vertex of triangle at offset b on or outside it
const separates = (T, a, b) => {
  for (let e = 0; e < 6; e += 2) {
    const f = (e + 2) % 6
    const ax = T[a + e], ay = T[a + e + 1], bx = T[a + f], by = T[a + f + 1]
    if (
      side(ax, ay, bx, by, T[b], T[b + 1]) <= 0 &&
      side(ax, ay, bx, by, T[b + 2], T[b + 3]) <= 0 &&
      side(ax, ay, bx, by, T[b + 4], T[b + 5]) <= 0
    ) return true
  }
  return false
}

export function overlaps(coords,a,b){
  return !separates(coords,a,b)&&!separates(coords,b,a)
}

export function auditLayout(uv, indices) {
  const fail = m => { throw new Error('auditLayout: ' + m) }
  if (!uv || !Number.isInteger(uv.length) || uv.length % 2) fail('uv must be a flat array of u,v pairs')
  if (!indices || !Number.isInteger(indices.length) || indices.length % 3) fail('indices length must be a multiple of 3')
  const nv = uv.length / 2, n = indices.length / 3
  if (!n) return { coverage: 0, triangles: 0, minArea: 0 }

  // per-triangle validation, coordinates and bounding boxes
  const T = new Float64Array(n * 6), bb = new Float64Array(n * 4)
  let coverage = 0, minArea = Infinity
  for (let t = 0; t < n; t++) {
    const o = t * 6
    for (let k = 0; k < 3; k++) {
      const i = indices[t * 3 + k]
      if (!Number.isInteger(i) || i < 0 || i >= nv) fail(`triangle ${t} has invalid index ${i} (vertex count ${nv})`)
      const x = uv[2 * i], y = uv[2 * i + 1]
      if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1)) fail(`triangle ${t} vertex ${i} has uv (${x}, ${y}) outside [0,1]`)
      T[o + 2 * k] = x
      T[o + 2 * k + 1] = y
    }
    const ax = T[o], ay = T[o + 1], bx = T[o + 2], by = T[o + 3], cx = T[o + 4], cy = T[o + 5]
    const s0 = side(ax, ay, bx, by, cx, cy), s1 = side(bx, by, cx, cy, ax, ay), s2 = side(cx, cy, ax, ay, bx, by)
    const area = ((bx - ax) * (cy - ay) - (by - ay) * (cx - ax)) / 2
    if (!(s0 > 0 && s1 > 0 && s2 > 0 && area > 0)) {
      const tri = `triangle ${t} (indices ${indices[t * 3]}, ${indices[t * 3 + 1]}, ${indices[t * 3 + 2]})`
      fail(s0 < 0 && s1 < 0 && s2 < 0 ? `${tri} is clockwise in UV` : `${tri} has zero UV area`)
    }
    coverage += area
    if (area < minArea) minArea = area
    bb[t * 4] = Math.min(ax, bx, cx)
    bb[t * 4 + 1] = Math.min(ay, by, cy)
    bb[t * 4 + 2] = Math.max(ax, bx, cx)
    bb[t * 4 + 3] = Math.max(ay, by, cy)
  }

  // uniform grid, about one triangle per cell; coarsen if large bounding boxes would flood it
  let G = Math.min(4096, Math.ceil(Math.sqrt(n))), total
  const cell = v => Math.min(G - 1, (v * G) | 0)
  for (;;) {
    total = 0
    for (let t = 0; t < n; t++) {
      total += (cell(bb[t * 4 + 2]) - cell(bb[t * 4]) + 1) * (cell(bb[t * 4 + 3]) - cell(bb[t * 4 + 1]) + 1)
    }
    if (total <= 64 * n + 1024 || G === 1) break
    G >>= 1
  }

  // CSR cell lists: count, prefix-sum to cell ends, then fill backwards so start[c] ends as the cell begin
  const c0 = new Int32Array(n * 2), start = new Uint32Array(G * G + 1), items = new Uint32Array(total)
  for (let t = 0; t < n; t++) {
    const x0 = (c0[t * 2] = cell(bb[t * 4])), y0 = (c0[t * 2 + 1] = cell(bb[t * 4 + 1]))
    const x1 = cell(bb[t * 4 + 2]), y1 = cell(bb[t * 4 + 3])
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) start[y * G + x]++
  }
  for (let c = 0, s = 0; c <= G * G; c++) start[c] = s += start[c]
  for (let t = n - 1; t >= 0; t--) {
    const x0 = c0[t * 2], y0 = c0[t * 2 + 1], x1 = cell(bb[t * 4 + 2]), y1 = cell(bb[t * 4 + 3])
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) items[--start[y * G + x]] = t
  }

  // each candidate pair is tested once, in the cell holding the max of the two bbox min corners
  for (let cy = 0, c = 0; cy < G; cy++) {
    for (let cx = 0; cx < G; cx++, c++) {
      const end = start[c + 1]
      for (let p = start[c]; p < end; p++) {
        const i = items[p], ix0 = bb[i * 4], iy0 = bb[i * 4 + 1], ix1 = bb[i * 4 + 2], iy1 = bb[i * 4 + 3]
        const icx = c0[i * 2], icy = c0[i * 2 + 1]
        for (let q = p + 1; q < end; q++) {
          const j = items[q]
          if (Math.max(icx, c0[j * 2]) !== cx || Math.max(icy, c0[j * 2 + 1]) !== cy) continue
          if (bb[j * 4] >= ix1 || bb[j * 4 + 2] <= ix0 || bb[j * 4 + 1] >= iy1 || bb[j * 4 + 3] <= iy0) continue
          if (overlaps(T, i * 6, j * 6)) fail(`triangles ${i} and ${j} overlap in UV`)
        }
      }
    }
  }

  return { coverage, triangles: n, minArea }
}
