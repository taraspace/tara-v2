import { survey, surveyTargets } from './targets.js'
import { sections, frame, point, sub, mid, mul, dot, unit, dist, extremum } from './slices.js'
import { measureFoot } from './foot.js'
import { measureTara, taraMethods } from './tara.js'
export { survey, surveyTargets, sources } from './targets.js'

export function measureSurvey(b, m, { space = 'posed', diagnostics } = {}) {
  if (space === 'bind') m = { positions: m.restPositions ?? m.positions, joints: m.restJoints ?? m.joints }
  else if (space !== 'posed') throw new RangeError('Use posed or bind space')
  if (
    b.engine !== 'epic' ||
    m.positions.length !== b.anchor.length ||
    m.joints.length !== 3 * b.jointNames.length
  )
    throw new RangeError('Expected a Humanoit Epic mesh with its matching skeleton')
  const group = sections(b),
    p = m.positions,
    j = m.joints
  const P = (id) => point(p, id)
  const J = (name) => point(j, b.jointNames.indexOf(name))
  const values = Object.fromEntries(survey.map((r) => [r.id, null]))
  let floor = Infinity,
    crown = -Infinity
  for (let i = 1; i < p.length; i += 3) {
    if (p[i] < floor) floor = p[i]
    if (p[i] > crown && b.anchor[i] > 1.44) crown = p[i]
  }
  floor *= 1000
  crown *= 1000
  const torso = frame(group.torso, p)
  const acro = P(46780),
    radial = J('lowerarm_l'),
    styloid = P(25553),
    tip = P(24306)
  const crest = P(41128),
    crestOther = P(33555)
  const crestY = mid(crest, crestOther)[1],
    ribY = mid(P(40880), P(33315))[1],
    waistY = (crestY + ribY) * 0.5
  const knee = J('calf_l'),
    ankle = J('foot_l')
  const thighTop = P(24096)[1]
  const hipRings = torso.run(thighTop + 2, crestY, 36)
  const buttock = extremum(hipRings, 'lo', -1)
  const waist = extremum(torso.run(crestY, ribY, 24), 'girth', -1)
  const leg = frame(group.leg, p)
  const calf = extremum(leg.run(ankle[1] + 25, knee[1] - 0.11 * (knee[1] - ankle[1]), 28), 'girth')
  // Contact can create a flat medial shelf. A single minimum in that shelf
  // switches triangles under sub-millimetre edits. Average the levels of
  // locally tied sections, then take a real cut at the resulting level.
  const thighSpan = thighTop - knee[1]
  const shelves = leg.run(knee[1] + 0.48 * thighSpan, knee[1] + 0.913 * thighSpan, 68)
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
  const upper = frame(group.arm, p, acro, sub(radial, acro))
  const fore = frame(group.arm, p, radial, sub(J('hand_l'), radial))
  const midarm = dot(sub(mid(acro, P(26964)), acro), upper.normal)
  const foreLen = dist(J('hand_l'), radial)
  const foreMax = extremum(fore.run(0.12 * foreLen, 0.8 * foreLen, 24), 'girth')
  const palm = J('middle_01_l'),
    across = sub(J('index_01_l'), J('pinky_01_l'))
  const hand = frame(group.hand, p, palm, sub(palm, J('hand_l')), across)
  const metacarpal = hand.cut(0)
  const x = unit(across),
    direction = sub(hand.normal, mul(x, dot(hand.normal, x)))
  const knuckles = frame(group.hand, p, mid(J('index_01_l'), J('pinky_01_l')), direction, x).cut(0)
  const depths = []
  for (let i = 1; i < metacarpal.hull.length; i++) {
    const [x0, y0] = metacarpal.hull[i - 1],
      [x1, y1] = metacarpal.hull[i]
    if (x0 <= 0 !== x1 <= 0) depths.push(y0 - (x0 * (y1 - y0)) / (x1 - x0))
  }
  const glabella = P(2945),
    headJoint = J('head'),
    throat = P(2982)
  const midline = mid(J('thigh_l'), J('thigh_r'))[0]
  let skull = 0,
    occiput = 0,
    chin = Infinity
  for (const i of group.head.vertices) {
    const q = P(i)
    const offset = Math.abs(q[0] - midline)
    if (q[1] > glabella[1] + 6) skull = Math.max(skull, offset)
    if (offset < 3 && q[1] > headJoint[1] && q[2] < headJoint[2])
      occiput = Math.max(occiput, dist(glabella, q))
    if (offset < 4 && q[2] > throat[2] && q[1] < glabella[1]) chin = Math.min(chin, q[1])
  }
  const chest = torso.cut(mid(P(46826), P(50629))[1])
  const trunk = torso.cut(waistY)
  const upperTape = upper.cut(midarm)
  if (diagnostics) {
    const properties = ({ level, left, right, lo, hi, width, depth, girth }) => ({
      level,
      left,
      right,
      lo,
      hi,
      width,
      depth,
      girth,
    })
    Object.assign(diagnostics, {
      space,
      floor,
      crown,
      chin,
      landmarks: {
        leftAcromion: acro,
        rightAcromion: P(39161),
        radialHead: radial,
        stylion: styloid,
        middleTip: tip,
        suprasternal: P(2990),
        leftCrest: crest,
        rightCrest: crestOther,
        iliacSpine: P(48089),
        symphysis: P(45500),
        trochanter: P(49417),
        kneeLateral: P(47818),
        kneeJoint: knee,
        ankleJoint: ankle,
        glabella,
        firstToeRoot: J('bigtoe_01_l'),
        fifthToeRoot: J('littletoe_01_l'),
      },
      horizontal: Object.fromEntries(
        Object.entries({
          chest,
          waist: trunk,
          minimumWaist: waist,
          hip: buttock,
          thigh,
          calf,
          knee: kneeSection,
        }).map(([k, v]) => [k, properties(v)])
      ),
      upperArm: { origin: acro, normal: upper.normal, ...properties(upperTape) },
      forearm: { origin: radial, normal: fore.normal, ...properties(foreMax) },
    })
  }
  Object.assign(values, {
    12: crown - floor,
    93: P(2990)[1] - floor,
    73: crestY - floor,
    106: waistY - floor,
    16: mid(P(48089), P(51892))[1] - floor,
    94: P(45500)[1] - floor,
    100: P(49417)[1] - floor,
    87: P(47818)[1] - floor,
    104: dist(acro, tip),
    103: dist(acro, radial),
    79: dist(radial, styloid),
    30: dist(acro, P(39161)),
    105: waist.width,
    71: dist(crest, crestOther),
    70: fore.cut(0).width,
    69: kneeSection.width,
    62: chest.girth,
    63: trunk.girth,
    85: buttock.girth,
    95: thigh.girth,
    66: calf.girth,
    101: upperTape.girth,
    78: foreMax.girth,
    48: occiput,
    49: skull * 2,
    98: crown - chin,
    81: dist(J('hand_l'), tip),
    82: dist(styloid, tip),
    80: knuckles.width,
    83: Math.max(...depths) - Math.min(...depths),
    90: P(42178)[1] - floor,
    88: P(26581)[1] - floor,
    ...measureFoot(group.foot, m, J),
  })
  return values
}
export function surveyReport(b, m, options = {}) {
  const tara = b.engine === 'tara'
  const values = tara ? measureTara(b, m, survey.map((r) => r.id)) : measureSurvey(b, m, options),
    targets = surveyTargets(options)
  return survey.map((r) => {
    const value = values[r.id],
      target = targets[r.id]
    const delta = value === null ? null : value - target
    return {
      ...r,
      method: (tara && taraMethods[r.id]) || r.method,
      value,
      target,
      delta,
      percent: delta === null || Math.abs(target) < 1e-9 ? null : (100 * delta) / Math.abs(target),
    }
  })
}
