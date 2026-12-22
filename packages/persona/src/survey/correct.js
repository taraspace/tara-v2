import {profileField} from './profile.js'
import { shapeNeck } from './neck.js'
// Apply optional measurement offsets to the skeleton and skin before posing.
// Displacements are in millimetres.
import { smooth, extent, normals } from '../math/mesh.js'
import { tapeSamples, readMeasures } from '../epic/tapes.js'
import { point, unit, sub, cross } from './slices.js'

const bell = (x, c, r) => smooth(r, 0, Math.abs(x - c))
function handFrame(data, rest, suffix) {
  const joint = (key) => point(rest.joints, data.jointNames.indexOf(key + suffix))
  const wrist = joint('hand'),
    palm = joint('middle_01')
  const along = unit(sub(palm, wrist)),
    normal = unit(cross(sub(joint('index_01'), joint('pinky_01')), along))
  return { wrist, palm, along, normal, ankle: joint('foot') }
}

export function applySurveyCorrection(data, rest, detail, remeasure = true, neckFit) {
  const config = detail?.survey ?? {}
  if (!neckFit?.length && !neckFit?.width && !Object.values(config).some(Boolean)) return rest
  const {
    calfLength = 0,
    pelvisLift = 0,
    shoulderLevel = 0,
    headDepth = 0,
    headWidth = 0,
    headHeight = 0,
    palmDepth = 0,
    heelWidth = 0,
    innerAnkle = 0,
    outerAnkle = 0,
    forefoot = 0,
    ballDepth = 0,
    shoulderSpan = 0,
    pelvicSpan = 0,
    neckLift = 0,
    sternalDrop = 0,
  } = config
  const frames = [handFrame(data, rest, '_l'), handFrame(data, rest, '_r')]
  const p = rest.positions.slice(),
    joints = rest.joints.slice()
  const { anchor } = data
  const profile=profileField(data,rest,config)
  function move(out, i, ax, ay, armJoint = false, joint = false) {
    const x = out[i] * 1000,
      y = out[i + 1] * 1000,
      z = out[i + 2] * 1000
    const sign = ax < 0 ? -1 : 1,
      lateral = Math.abs(ax)
    const f = frames[sign > 0 ? 0 : 1]
    let dx = 0,
      dy = 0,
      dz = 0
    if (y < 153) {
      const d = z - f.ankle[2],
        u = sign * (x - f.ankle[0]) - 0.151 * d
      const heel = bell(d, -10, 66) * smooth(99, 20, y)
      dx += ((sign * u * heelWidth) / 66) * heel
      const ankle = bell(d, 0, 42) * smooth(6, 22, Math.abs(u))
      dy += ankle * (u > 0 ? outerAnkle * bell(y, 61, 36) : innerAnkle * bell(y, 70, 39))
      const ball = smooth(16, 99, d) * smooth(179, 127, d) * smooth(92, 46, y)
      dz += forefoot * ball
      dx += sign * 0.15 * forefoot * ball
      dy += (ballDepth * ball * y) / 40
    }
    // Changing tape 21 alone can inflate the rear deltoid. Spread the
    // added clavicle span through the upper back, translating each arm as a unit.
    const shaft = armJoint
      ? 1
      : smooth(0.162, 0.246, lateral) * Math.max(smooth(1.1, 1.25, ay), smooth(0.207, 0.303, lateral))
    const yoke = smooth(0.025, 0.179, lateral) * smooth(1.171, 1.401, ay) * smooth(1.515, 1.432, ay)
    const arm = shaft + (1 - shaft) * yoke
    if(profile)dz+=profile(y,z,arm,lateral,ay,joint)
    dx += sign * 0.5 * shoulderSpan * arm
    let rise = calfLength * smooth(108, 414, y)
    rise += (pelvisLift - calfLength) * smooth(430, 797, y)
    rise += (shoulderLevel - pelvisLift) * smooth(828, 1245, y)
    dy += rise + (shoulderLevel - rise) * arm
    if (y > 695 && y < 1060 && lateral < 0.28) {
      const iliac = smooth(30, 100, Math.abs(x)) * bell(y, 850, 186)
      dy += pelvicSpan * iliac * (smooth(838, 910, y) - 0.5)
    }
    if (ay > 1.245 && ay < 1.53 && lateral < 0.11) {
      dy -= sternalDrop * bell(y, 1272, 82) * bell(x, 0, 91) * smooth(-9, 24, z)
    }
    if (ay > 1.378 && lateral < (config.neckTransition ? .158 : .134)) {
      // Keep neck length adjustments off the upper trapezius and clavicle.
      const full = smooth(1.38, 1.482, ay) * smooth(0.134, 0.1, lateral)
      const neck = smooth(1.385, 1.488, ay) * smooth(.158, .034, lateral)
      const head = full + (neck - full) * (config.neckTransition || 0) * smooth(1.542, 1.46, ay)
      dx += ((x * headWidth) / 150) * head
      dz += (((z - 8) * headDepth) / 180) * head
      dy += (((y - 1325) * headHeight) / 220 - 0.5 * shoulderLevel + neckLift) * head
    }
    if (neckFit && ay > 1.37 && lateral < .16) {
      // Translate the jaw and skull rigidly, easing into the neck without
      // dragging the shoulder line down. Use the same field for bind joints.
      const az = joint ? z * .001 : anchor[i+2]
      const front = smooth(-.052,.06,az)
      const seat = smooth(1.427-.042*front,1.568-.078*front,ay) * smooth(.143,.102,lateral)
      dy += (neckFit.length ?? 0) * seat
      if (neckFit.width) {
        const w = smooth(1.405-.032*front,1.484-.034*front,ay) *
          smooth(1.544,1.468,ay) * smooth(.117,.054,lateral) * smooth(.06,.02,az)
        dx += x * .01 * neckFit.width * w
        dz += (z - 4) * .005 * neckFit.width * w
      }
    }
    if (lateral > 0.329 && palmDepth) {
      const w =
        (x - f.wrist[0]) * f.along[0] + (y - f.wrist[1]) * f.along[1] + (z - f.wrist[2]) * f.along[2]
      const d =
        (x - f.palm[0]) * f.normal[0] + (y - f.palm[1]) * f.normal[1] + (z - f.palm[2]) * f.normal[2]
      const t = (palmDepth / 29) * smooth(7, 55, w) * smooth(137, 79, w) * d
      dx += t * f.normal[0]
      dy += t * f.normal[1]
      dz += t * f.normal[2]
    }
    out[i] += dx * 0.001
    out[i + 1] += dy * 0.001
    out[i + 2] += dz * 0.001
  }
  for (let i = 0; i < p.length; i += 3) move(p, i, anchor[i], anchor[i + 1])
  shapeNeck(anchor, p, config)
  const anchorScale = 1.72 / extent(rest.positions)[1]
  for (let i = 1; i < data.jointNames.length; i++) {
    const name = data.jointNames[i]
    const arm = /^(upperarm|lowerarm|wrist|hand|middle|index|ring|pinky|thumb|elbow)_/.test(name)
    move(joints, i * 3, rest.joints[i * 3] * anchorScale, rest.joints[i * 3 + 1] * anchorScale, arm, true)
  }
  if (!remeasure) return {...rest, positions:p, joints, surveyCorrection:true}
  const n = normals(p, data.triangles),
    cm = Float32Array.from(p, (v) => 100 * v)
  const samples = tapeSamples(data, cm, n),
    values = readMeasures(data, samples, cm, rest.raw)
  const [floor, crown] = extent(p)
  return {
    ...rest,
    positions: p,
    joints,
    normals: n,
    samples,
    values,
    stature: 100 * (crown - floor),
    surveyCorrection: true,
  }
}
