// The standing measurements of ./index.js on the Tara body. Its mesh never changes topology, so a
// landmark is picked once on the default shape and the same vertex then follows every shape and pose.
import { frame, point, sub, mid, mul, dot, unit, dist, extremum } from './slices.js'
import { measureFoot } from './foot.js'

// Said in place of the MetaHuman wording where the landmark is found differently here.
export const taraMethods = {
  93: 'Height of the inner end of the collar bone, at the base of the neck.',
  73: 'Estimated from the hip hinge and neck base; no bone is modelled.',
  103: 'Acromial surface landmark to elbow pivot.',
  87: 'Height of the outermost surface point beside the knee pivot.',
}

const ARM = /^(shoulder01|upperarm|lowerarm|wrist|finger|metacarpal)/
const HAND = /^(wrist|finger[2-5]|metacarpal)/
const cache = new WeakMap()

function prepare(b) {
  if (cache.has(b)) return cache.get(b)
  const p = b.anchor,
    n = p.length / 3
  const J = (name) => point(b.anchorJoints, b.jointNames.indexOf(name))
  const used = [...new Set(b.triangles)].sort((x, y) => x - y)

  // The bone that carries most of each vertex, and whether it hangs off the head.
  const bone = new Int32Array(n)
  for (let v = 0; v < n; v++) {
    let best = 0
    for (let k = 1; k < 4; k++)
      if (b.skinWeights[v * 4 + k] > b.skinWeights[v * 4 + best]) best = k
    bone[v] = b.skinIndices[v * 4 + best]
  }
  const head = b.jointNames.indexOf('head')
  const onHead = b.jointNames.map((_, i) => {
    for (let j = i; j >= 0; j = b.parents[j]) if (j === head) return true
    return false
  })
  const named = (v, pattern) => pattern.test(b.jointNames[bone[v]])

  const hip = J('upperleg01.L'),
    neck = J('clavicle.L'),
    knee = J('lowerleg01.L'),
    ankle = J('foot.L'),
    shoulder = J('upperarm01.L'),
    wrist = J('wrist.L'),
    eye = J('eye.L')

  const group = (test) => {
    const vertices = used.filter((v) => {
      const q = point(p, v)
      return test(v, q)
    })
    const remap = new Int32Array(n).fill(-1)
    vertices.forEach((v, i) => (remap[v] = i))
    const edges = []
    for (let i = 0; i < b.triangles.length; i += 3)
      for (let k = 0; k < 3; k++) {
        const x = b.triangles[i + k],
          y = b.triangles[i + ((k + 1) % 3)]
        if (x < y && remap[x] >= 0 && remap[y] >= 0) edges.push(remap[x], remap[y])
      }
    return { vertices: Uint32Array.from(vertices), edges: Uint32Array.from(edges) }
  }
  const groups = {
    torso: group(
      (v, q) =>
        !named(v, ARM) && !onHead[bone[v]] && q[1] > hip[1] - 130 && q[1] < neck[1] + 100
    ),
    leg: group((v, q) => q[0] > 0 && !named(v, ARM) && q[1] < hip[1] + 100),
    foot: group((v, q) => q[0] > 0 && !named(v, ARM) && q[1] < ankle[1] + 85),
    arm: group((v, q) => q[0] > 0 && named(v, ARM)),
    hand: group((v, q) => q[0] > 0 && named(v, HAND)),
    head: group((v) => onHead[bone[v]]),
  }

  // The vertex of a group that scores highest among those the filter keeps.
  const pick = (from, keep, score) => {
    let best = -1,
      high = -Infinity
    for (const v of from.vertices) {
      const q = point(p, v)
      if (!keep(q)) continue
      const s = score(q)
      if (s > high) {
        high = s
        best = v
      }
    }
    if (best < 0) throw new Error('A Tara measurement landmark was not found')
    return best
  }
  const all = { vertices: used }
  const side = (s) => {
    const x = (q) => s * q[0]
    return {
      acromion: pick(
        all,
        (q) => x(q) > shoulder[0] + 12 && x(q) < shoulder[0] + 24 && q[1] > shoulder[1] - 20 && q[1] < neck[1] + 80,
        (q) => q[1]
      ),
    }
  }
  const along = unit(sub(wrist, J('lowerarm01.L')))
  const level = (y, within) => (q) => Math.abs(q[1] - y) < within
  const lower = level(hip[1], 120)
  const marks = {
    left: side(1),
    right: side(-1),
    crotch: pick(groups.torso, (q) => lower(q) && Math.abs(q[0]) < 6, (q) => -q[1]),
    asis: pick(groups.torso, (q) => level(hip[1] + 36, 12)(q) && q[0] > hip[0] - 25 && q[0] < hip[0] + 25, (q) => q[2]),
    symphysis: pick(groups.torso, (q) => level(hip[1] - 25, 12)(q) && Math.abs(q[0]) < 12, (q) => q[2]),
    trochanter: pick(groups.leg, level(hip[1] - 13, 15), (q) => q[0]),
    kneeLateral: pick(groups.leg, level(knee[1], 15), (q) => q[0]),
    ankleInner: pick(groups.foot, level(ankle[1] + 8, 12), (q) => -q[0]),
    ankleOuter: pick(groups.foot, level(ankle[1] - 5, 12), (q) => q[0]),
    bust: pick(
      groups.torso,
      (q) => q[0] > 30 && q[0] < 130 && q[1] > neck[1] - 220 && q[1] < neck[1] - 40,
      (q) => q[2]
    ),
    // Thumb side of the arm just above the wrist pivot.
    styloid: pick(
      groups.arm,
      (q) => dist(q, wrist) < 55 && Math.abs(dot(sub(q, wrist), along) + 9) < 7,
      (q) => dot(sub(q, wrist), unit(sub(J('finger1-1.L'), wrist)))
    ),
    tip: pick(groups.hand, () => true, (q) => dist(q, wrist)),
    glabella: pick(groups.head, (q) => Math.abs(q[0]) < 4 && level(eye[1] + 18, 8)(q), (q) => q[2]),
    throat: J('neck01')[2] + 40,
  }
  const result = { groups, marks }
  cache.set(b, result)
  return result
}

export function measureTara(b, m, ids) {
  if (m.positions.length !== b.anchor.length || m.joints.length !== 3 * b.jointNames.length)
    throw new RangeError('Expected a Tara mesh with its matching skeleton')
  const { groups, marks } = prepare(b)
  const p = m.positions
  const P = (v) => point(p, v)
  const J = (name) => point(m.joints, b.jointNames.indexOf(name))
  const values = Object.fromEntries(ids.map((id) => [id, null]))

  let floor = Infinity,
    crown = -Infinity
  for (const v of b.triangles) floor = Math.min(floor, p[3 * v + 1] * 1000)
  for (const v of groups.head.vertices) crown = Math.max(crown, p[3 * v + 1] * 1000)

  const torso = frame(groups.torso, p)
  const acro = P(marks.left.acromion),
    elbow = J('lowerarm01.L'),
    wrist = J('wrist.L'),
    styloid = P(marks.styloid),
    tip = P(marks.tip)
  const hip = J('upperleg01.L'),
    neck = J('clavicle.L'),
    knee = J('lowerleg01.L'),
    ankle = J('foot.L')
  const crestY = hip[1] + 0.28 * (neck[1] - hip[1])
  const ribY = J('spine02')[1]
  const waistY = (crestY + ribY) / 2
  const crotch = P(marks.crotch)[1]
  const buttock = extremum(torso.run(crotch + 2, crestY, 36), 'lo', -1)
  const waist = extremum(torso.run(crestY, ribY, 24), 'girth', -1)
  const leg = frame(groups.leg, p)
  const calf = extremum(leg.run(ankle[1] + 25, knee[1] - 0.11 * (knee[1] - ankle[1]), 28), 'girth')
  // As for the MetaHuman body: average the levels tied for the most medial thigh section.
  const span = crotch - knee[1]
  const shelves = leg.run(knee[1] + 0.48 * span, knee[1] + 0.913 * span, 68)
  const inner = extremum(shelves, 'left', -1)
  let weight = 0,
    levelSum = 0
  for (const section of shelves) {
    const w = Math.exp(
      -(((section.left - inner.left) / 0.045) ** 2) - ((section.level - inner.level) / 27) ** 4
    )
    weight += w
    levelSum += w * section.level
  }
  const thigh = leg.cut(levelSum / weight)
  const kneeSection = leg.cut(knee[1])

  const upper = frame(groups.arm, p, acro, sub(elbow, acro))
  const fore = frame(groups.arm, p, elbow, sub(wrist, elbow))
  const midarm = dist(acro, elbow) / 2
  const foreLength = dist(wrist, elbow)
  const foreMax = extremum(fore.run(0.12 * foreLength, 0.8 * foreLength, 24), 'girth')
  const palm = J('finger3-1.L'),
    across = sub(J('finger2-1.L'), J('finger5-1.L'))
  const hand = frame(groups.hand, p, palm, sub(palm, wrist), across)
  const metacarpal = hand.cut(0)
  const x = unit(across),
    direction = sub(hand.normal, mul(x, dot(hand.normal, x)))
  const knuckles = frame(groups.hand, p, mid(J('finger2-1.L'), J('finger5-1.L')), direction, x).cut(0)
  const depths = []
  for (let i = 1; i < (metacarpal?.hull.length ?? 0); i++) {
    const [x0, y0] = metacarpal.hull[i - 1],
      [x1, y1] = metacarpal.hull[i]
    if (x0 <= 0 !== x1 <= 0) depths.push(y0 - (x0 * (y1 - y0)) / (x1 - x0))
  }

  const glabella = P(marks.glabella),
    headJoint = J('head'),
    midline = mid(J('upperleg01.L'), J('upperleg01.R'))[0]
  let skull = 0,
    occiput = 0,
    chin = Infinity
  for (const v of groups.head.vertices) {
    const q = P(v),
      offset = Math.abs(q[0] - midline)
    if (q[1] > glabella[1] + 6) skull = Math.max(skull, offset)
    if (offset < 4 && q[1] > headJoint[1] && q[2] < headJoint[2])
      occiput = Math.max(occiput, dist(glabella, q))
    if (offset < 5 && q[2] > marks.throat && q[1] < glabella[1]) chin = Math.min(chin, q[1])
  }

  const names = {
    foot_l: 'foot.L',
    indextoe_02_l: 'toe2-2.L',
    bigtoe_01_l: 'toe1-1.L',
    littletoe_01_l: 'toe5-1.L',
  }
  Object.assign(values, {
    12: crown - floor,
    93: neck[1] - floor,
    73: crestY - floor,
    106: waistY - floor,
    16: P(marks.asis)[1] - floor,
    94: P(marks.symphysis)[1] - floor,
    100: P(marks.trochanter)[1] - floor,
    87: P(marks.kneeLateral)[1] - floor,
    104: dist(acro, tip),
    103: dist(acro, elbow),
    79: dist(elbow, styloid),
    30: dist(acro, P(marks.right.acromion)),
    105: waist.width,
    71: torso.cut(crestY)?.width ?? null,
    70: fore.cut(0)?.width ?? null,
    69: kneeSection?.width ?? null,
    62: torso.cut(P(marks.bust)[1])?.girth ?? null,
    63: torso.cut(waistY)?.girth ?? null,
    85: buttock.girth,
    95: thigh?.girth ?? null,
    66: calf.girth,
    101: upper.cut(midarm)?.girth ?? null,
    78: foreMax.girth,
    48: occiput,
    49: skull * 2,
    98: crown - chin,
    81: dist(wrist, tip),
    82: dist(styloid, tip),
    80: knuckles?.width ?? null,
    83: depths.length ? Math.max(...depths) - Math.min(...depths) : null,
    90: P(marks.ankleInner)[1] - floor,
    88: P(marks.ankleOuter)[1] - floor,
    ...measureFoot(groups.foot, m, (name) => J(names[name])),
  })
  return values
}
