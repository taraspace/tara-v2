export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
export const mul = (v, s) => [v[0] * s, v[1] * s, v[2] * s]
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
export const length = (v) => Math.sqrt(dot(v, v))
export const unit = (v) => mul(v, 1 / Math.max(1e-10, length(v)))
export const dist = (a, b) => length(sub(a, b))
export const mid = (a, b) => mul(add(a, b), 0.5)
export const point = (p, id) => [p[3 * id] * 1000, p[3 * id + 1] * 1000, p[3 * id + 2] * 1000]
const X = [1, 0, 0],
  Y = [0, 1, 0],
  zero = [0, 0, 0]
const registry = new WeakMap()
export function sections(b) {
  if (registry.has(b)) return registry.get(b)
  const { anchor, triangles, jointIds, offsets, jointNames } = b
  const ids = ['torso', 'leg', 'foot', 'arm', 'hand', 'head']
  const n = anchor.length / 3
  const result = Object.fromEntries(ids.map((k) => [k, { vertices: [], edges: [] }]))
  const flags = new Uint8Array(n)
  for (let i = 0; i < n; i++) {
    const x = anchor[3 * i],
      y = anchor[3 * i + 1]
    const name = jointNames[jointIds[offsets[i]]]
    const arm = /^(upperarm|lowerarm|elbow|wrist|hand|thumb|index|middle|ring|pinky)_/.test(name)
    const f = [
      y > 0.69 && y < 1.38 && Math.abs(x) < 0.265 && !arm,
      x > 0 && y < 0.91 && x < 0.26,
      x > 0 && y < 0.155,
      x > 0 && arm,
      x > 0 && y < 1.11 && x > 0.31 && arm && !name.startsWith('thumb'),
      y > 1.4 && Math.abs(x) < 0.125,
    ]
    for (let c = 0; c < f.length; c++)
      if (f[c]) {
        flags[i] |= 1 << c
        result[ids[c]].vertices.push(i)
      }
  }
  for (let i = 0; i < triangles.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const a = triangles[i + k],
        c = triangles[i + ((k + 1) % 3)]
      if (a >= c) continue
      const mask = flags[a] & flags[c]
      for (let j = 0; j < ids.length; j++) if (mask & (1 << j)) result[ids[j]].edges.push(a, c)
    }
  }
  for (const group of Object.values(result)) {
    const remap = new Int32Array(n)
    group.vertices.forEach((v, i) => (remap[v] = i))
    group.edges = Uint32Array.from(group.edges, (i) => remap[i])
    group.vertices = Uint32Array.from(group.vertices)
  }
  registry.set(b, result)
  return result
}
function turn(a, b, c) {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
}
function profile(points, level) {
  if (points.length < 3) return null
  points.sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const hull = []
  let lo = Infinity,
    hi = -Infinity
  for (const p of points) {
    if (p[1] < lo) lo = p[1]
    if (p[1] > hi) hi = p[1]
    while (hull.length >= 2 && turn(hull.at(-2), hull.at(-1), p) <= 0) hull.pop()
    hull.push(p)
  }
  const pivot = hull.length
  for (let k = points.length - 2; k >= 0; k--) {
    const p = points[k]
    while (hull.length > pivot && turn(hull.at(-2), hull.at(-1), p) <= 0) hull.pop()
    hull.push(p)
  }
  let girth = 0
  for (let i = 1; i < hull.length; i++)
    girth += Math.hypot(hull[i][0] - hull[i - 1][0], hull[i][1] - hull[i - 1][1])
  const left = points[0][0],
    right = points.at(-1)[0]
  return { level, left, right, lo, hi, width: right - left, depth: hi - lo, girth, hull }
}
export function frame(group, p, origin = zero, n = Y, across = X) {
  const normal = unit(n),
    y = unit(cross(across, normal)),
    x = unit(cross(normal, y))
  const N = group.vertices.length
  const u = new Float64Array(N),
    v = new Float64Array(N),
    s = new Float64Array(N)
  for (let i = 0; i < N; i++) {
    const k = group.vertices[i] * 3,
      a = p[k] * 1000 - origin[0],
      b = p[k + 1] * 1000 - origin[1],
      c = p[k + 2] * 1000 - origin[2]
    u[i] = a * x[0] + b * x[1] + c * x[2]
    v[i] = a * y[0] + b * y[1] + c * y[2]
    s[i] = a * normal[0] + b * normal[1] + c * normal[2]
  }
  function sweep(levels) {
    const order = [...levels].sort((a, b) => a - b)
    const cuts = order.map(() => []),
      e = group.edges
    for (let k = 0; k < e.length; k += 2) {
      const a = e[k],
        b = e[k + 1],
        low = Math.min(s[a], s[b]),
        high = Math.max(s[a], s[b])
      if (high <= order[0] || low > order[order.length - 1]) continue
      let first = 0,
        end = order.length
      while (first < end) {
        const mid = (first + end) >> 1
        if (order[mid] < low) first = mid + 1
        else end = mid
      }
      for (let i = first; i < order.length && order[i] < high; i++) {
        const t = (order[i] - s[a]) / (s[b] - s[a])
        cuts[i].push([u[a] + (u[b] - u[a]) * t, v[a] + (v[b] - v[a]) * t])
      }
    }
    return cuts.map((pts, i) => profile(pts, order[i])).filter(Boolean)
  }
  function cut(level) {
    return sweep([level])[0]
  }
  function run(a, b, N = 24) {
    return sweep(Array.from({ length: N + 1 }, (_, i) => a + ((b - a) * i) / N))
  }
  return { u, v, s, x, y, normal, sweep, cut, run }
}
export function extremum(rows, field, sign = 1) {
  return rows.reduce((a, b) => (sign * b[field] > sign * a[field] ? b : a))
}
