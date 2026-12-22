import { frame, add, sub, mul, unit, dot, point } from './slices.js'
const horizontal = (v) => [v[0], 0, v[2]]
const deg = 180 / Math.PI
export function measureFoot(group, m, J) {
  const p = m.positions
  const second = J('indextoe_02_l'),
    ankle = J('foot_l')
  const aim = unit(horizontal(sub(second, ankle)))
  const transverse = unit([aim[2], 0, -aim[0]])
  let heel = null,
    tip = null,
    back = Infinity,
    front = -Infinity
  for (const i of group.vertices) {
    const q = point(p, i)
    const t = dot(q, aim)
    if (q[1] < ankle[1] && t < back) {
      back = t
      heel = q
    }
    if (Math.abs(dot(sub(q, second), transverse)) < 8 && t > front) {
      front = t
      tip = q
    }
  }
  const axis = unit(horizontal(sub(tip, heel)))
  const f = frame(group, p, heel, axis, transverse)
  const length = Math.max(...f.s)
  const heelSection = f.cut(0.16 * length)
  const medial = dot(sub(J('bigtoe_01_l'), heel), axis)
  const lateral = dot(sub(J('littletoe_01_l'), heel), axis)
  let a = medial,
    b = lateral,
    x = Infinity,
    y = -Infinity
  for (let i = 0; i < f.s.length; i++) {
    // Search over the metatarsal heads immediately proximal to each MTP
    // pivot. Including the phalanges can make a fifth toe look like a joint.
    if (f.s[i] < medial && f.s[i] > medial - 0.125 * length && f.u[i] < x) {
      x = f.u[i]
      a = f.s[i]
    }
    if (f.s[i] < lateral && f.s[i] > lateral - 0.125 * length && f.u[i] > y) {
      y = f.u[i]
      b = f.s[i]
    }
  }
  const width = y - x,
    slant = a - b
  const normal = add(mul(f.x, slant), mul(axis, width))
  const ball = frame(group, p, add(heel, add(mul(axis, a), mul(f.x, x))), normal, f.x).cut(0)
  let inside = Infinity,
    outside = -Infinity
  for (let i = 0; i < f.s.length; i++) {
    if (f.s[i] - a > 0.089 * length) inside = Math.min(inside, (f.u[i] - x) / (f.s[i] - a))
    if (f.s[i] - b > 0.085 * length && f.s[i] < 0.88 * length)
      outside = Math.max(outside, (f.u[i] - y) / (f.s[i] - b))
  }
  return {
    77: length,
    84: heelSection.width,
    86: a,
    74: b,
    68: width,
    75: Math.hypot(width, slant),
    76: ball.girth,
    67: deg * Math.atan2(width, Math.abs(slant)),
    96: deg * Math.abs(Math.atan(inside) - Math.atan2(x - heelSection.left, a - 0.16 * length)),
    97: deg * Math.abs(Math.atan(outside) - Math.atan2(y - heelSection.right, b - 0.16 * length)),
  }
}
