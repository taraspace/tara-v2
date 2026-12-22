import { translatePose } from '../posing/translate.js'
import { makeFairing } from './creases.js'
import { readArchive } from './archive.js'
import { createRig } from './rig.js'
import { describeRig } from './rig-controls.js'
import { makeForefoot } from './forefoot.js'
import { makeLandmarks, makeRegions } from './regions.js'
import { configure, normalized } from './parameters.js'
import { sculpt } from './shape.js'
export { controls, defaults, presets, poses } from './parameters.js'

function expand(src, indices, out, scale = 1, dy = 0) {
  for (let j = 0, i = 0; j < indices.length; j++, i += 3) {
    const k = 3 * indices[j]
    out[i] = src[k] * scale
    out[i + 1] = src[k + 1] * scale + dy
    out[i + 2] = src[k + 2] * scale
  }
}
function normals(v, tri, n) {
  n.fill(0)
  for (let i = 0; i < tri.length; i += 3) {
    const a = tri[i] * 3,
      b = tri[i + 1] * 3,
      c = tri[i + 2] * 3
    const x = v[b] - v[a],
      y = v[b + 1] - v[a + 1],
      z = v[b + 2] - v[a + 2]
    const X = v[c] - v[a],
      Y = v[c + 1] - v[a + 1],
      Z = v[c + 2] - v[a + 2]
    const dx = y * Z - z * Y,
      dy = z * X - x * Z,
      dz = x * Y - y * X
    n[a] += dx
    n[a + 1] += dy
    n[a + 2] += dz
    n[b] += dx
    n[b + 1] += dy
    n[b + 2] += dz
    n[c] += dx
    n[c + 1] += dy
    n[c + 2] += dz
  }
  for (let i = 0; i < n.length; i += 3) {
    const k = 1 / (Math.sqrt(n[i] * n[i] + n[i + 1] * n[i + 1] + n[i + 2] * n[i + 2]) || 1)
    n[i] *= k
    n[i + 1] *= k
    n[i + 2] *= k
  }
}
function bounds(v, crownOnly = false, base = v) {
  let min = Infinity,
    max = -Infinity
  for (let i = 1; i < v.length; i += 3) {
    const y = v[i]
    if (y < min) min = y
    if (y > max && (!crownOnly || base[i] > 155)) max = y
  }
  return [min, max]
}
function resultBuffers(count) {
  return {
    positions: new Float32Array(3 * count),
    normals: new Float32Array(3 * count),
    restPositions: new Float32Array(3 * count),
    joints: new Float32Array(127 * 3),
    rotations: new Float32Array(127 * 4),
    poseEuler: new Float64Array(127 * 3),
    scales: new Float32Array(127),
    restJoints: new Float32Array(127 * 3),
    restRotations: new Float32Array(127 * 4),
    restScales: new Float32Array(127),
    identity: new Float32Array(45),
    parameters: new Float32Array(204),
  }
}
function storeState(input, j, r, s, scale, dy) {
  for (let i = 0; i < 127 * 3; i++) j[i] = input.joints[i] * scale + (i % 3 === 1 ? dy : 0)
  r.set(input.rotations)
  s.set(input.scales)
}
function checkCoefficients(values, length, name, partial = false) {
  if (
    (!Array.isArray(values) && !ArrayBuffer.isView(values)) ||
    !Number.isInteger(values?.length) ||
    (partial ? values.length > length : values.length !== length)
  )
    throw new RangeError('Expected ' + (partial ? 'up to ' : '') + length + ' ' + name + ' coefficients')
  for (let i = 0; i < values.length; i++) {
    if (!Number.isFinite(values[i]) || !Number.isFinite(Math.fround(values[i])))
      throw new RangeError('Invalid ' + name + ' coefficient at index ' + i)
  }
}

function createBody(data) {
  const { indices, base, baseIndex, uv, parents, jointNames, parameterNames, limits } = data
  const vertexCount = baseIndex.length
  const anchor = new Float32Array(vertexCount * 3)
  expand(base, baseIndex, anchor, 0.01)
  const weldedIndices = Uint32Array.from(indices, (i) => baseIndex[i])
  const skinIndices = new Uint16Array(4 * vertexCount)
  const skinWeights = new Float32Array(4 * vertexCount)
  for (let i = 0; i < vertexCount; i++) {
    const j = 8 * baseIndex[i]
    let sum = 0
    for (let q = 0; q < 4; q++) sum += data.weights[j + q]
    for (let q = 0; q < 4; q++) {
      skinIndices[i * 4 + q] = data.jointIds[j + q]
      skinWeights[i * 4 + q] = data.weights[j + q] / sum
    }
  }
  const { map, regions } = makeRegions(data)
  const forefoot = makeForefoot(base)
  regions.toeGrooves = Float32Array.from(baseIndex, (i) => forefoot.groove[i])
  regions.toenails = Float32Array.from(baseIndex, (i) => forefoot.nail[i])
  const landmarks = makeLandmarks(anchor)
  const rigControls = describeRig(data)
  const sole = []
  for (let i = 0; i < base.length; i += 3) if (base[i + 1] < 2) sole.push(i)
  const state = createRig(data)
  const { alignLips, fair } = makeFairing(data, weldedIndices)
  const m = resultBuffers(vertexCount)
  const p = new Float32Array(204),
    id = new Float32Array(45)
  const shape = new Float32Array(base.length),
    rest = new Float32Array(base.length),
    v = new Float32Array(base.length),
    n = new Float32Array(base.length)
  let cache = null,
    scale = 1,
    floor = 0
  const finish = (positions, rig, scale, dy, computeNormals = true) => {
    expand(positions, baseIndex, m.positions, scale, dy)
    if (computeNormals) {
      normals(positions, weldedIndices, n)
      expand(n, baseIndex, m.normals)
    }
    storeState(rig, m.joints, m.rotations, m.scales, scale, dy)
    return m
  }
  function evaluateRaw(
    identity = new Float32Array(45),
    parameters = new Float32Array(204),
    expressions,
    correctives = true
  ) {
    checkCoefficients(identity, 45, 'identity')
    checkCoefficients(parameters, 204, 'model')
    if (expressions) checkCoefficients(expressions, 72, 'face')
    cache = null
    m.identity.set(identity)
    m.parameters.set(parameters)
    state.blend(m.identity, expressions, shape)
    p.fill(0)
    p.set(m.parameters.subarray(130), 130)
    state.state(p, state.rest)
    state.skin(state.rest, shape, rest)
    expand(rest, baseIndex, m.restPositions, 0.01)
    storeState(state.rest, m.restJoints, m.restRotations, m.restScales, 0.01, 0)
    state.state(m.parameters, state.posed, correctives)
    state.skin(state.posed, shape, v, correctives)
    return finish(v, state.posed, 0.01, 0)
  }
  function evaluate(
    values,
    pose = 'a',
    { correctives = true, expressions, poseDeltas, angles, translations, posePreview, identityDelta, computeNormals = true } = {}
  ) {
    if (expressions) checkCoefficients(expressions, 72, 'face')
    if (identityDelta) checkCoefficients(identityDelta, 45, 'identity')
    if (poseDeltas) {
      checkCoefficients(poseDeltas, 130, 'pose', true)
      if (!poseDeltas.some(Boolean)) poseDeltas = undefined
    }
    const u = normalized(values)
    const headScale = 1 + 0.123 * u.headSize
    const key = [Object.values(u).join(','), correctives, expressions, identityDelta].join('|')
    if (cache !== key) {
      configure(u, 'a', p, id)
      m.identity.set(id)
      if (identityDelta) for (let i = 0; i < 45; i++) m.identity[i] += identityDelta[i]
      state.blend(m.identity, expressions, shape)
      sculpt(shape, base, map, u)
      forefoot.refine(shape)
      alignLips(shape)
      state.state(p, state.rest, correctives, headScale)
      state.skin(state.rest, shape, rest, correctives)
      fair(rest, p)
      const box = bounds(rest, true, base)
      floor = box[0]
      scale = (u.height * 0.01) / (box[1] - floor)
      expand(rest, baseIndex, m.restPositions, scale, -floor * scale)
      storeState(state.rest, m.restJoints, m.restRotations, m.restScales, scale, -floor * scale)
      cache = key
    }
    const manual = angles && Object.values(angles).some(Array.isArray)
    const moved = translations && Object.keys(translations).length
    if (pose === 'a' && !poseDeltas && !manual && !moved) {
      state.state(p, state.rest, false, headScale, null, m.poseEuler)
      m.parameters.set(p)
      return finish(rest, state.rest, scale, -floor * scale, computeNormals)
    }
    configure(u, pose, m.parameters, id)
    if (pose === 'contrapposto' || pose === 'reach') {
      // Solve the roll of the pelvis from the ankle centres of the shaped
      // skeleton. Preserve the foot orientation on each side of the body.
      const q = m.parameters
      state.state(q, state.posed, false, headScale)
      const j = state.posed.joints
      const roll = Math.atan2(j[20 * 3 + 1] - j[4 * 3 + 1], j[4 * 3] - j[20 * 3])
      q[5] += roll
      q[56] -= roll
      q[65] += roll
      if (pose === 'contrapposto') q[64] -= 0.016
    }
    if (poseDeltas) for (let i = 0; i < poseDeltas.length; i++) m.parameters[i] += poseDeltas[i]
    // Resolve the preset's support roll before applying joint edits. A
    // raised foot must not tilt the entire figure back onto the ground.
    const balance = !poseDeltas && (pose === 'contrapposto' || pose === 'reach')
    if (balance && posePreview?.roll == null) {
      state.state(m.parameters, state.posed, correctives, headScale)
      state.skin(state.posed, shape, v, correctives)
      let left = -1,
        right = -1
      for (const i of sole) {
        if (base[i] > 0) {
          if (left < 0 || v[left + 1] > v[i + 1]) left = i
        } else if (right < 0 || v[right + 1] > v[i + 1]) right = i
      }
      // The ankle solve leaves a residual proportional to foot width, arch
      // and heel height. Use the actual support points for the final roll.
      const angle = Math.atan2(v[right + 1] - v[left + 1], v[left] - v[right])
      const roll = Math.abs(angle) > 0.00015 ? angle : 0
      if (posePreview) posePreview.roll = roll
      m.parameters[5] += roll
    } else if (balance) m.parameters[5] += posePreview.roll
    // Keep all bone weights during interaction. Evaluate the full neural
    // corrective surface and crease smoothing once at the end of the drag.
    const refine = correctives && !posePreview
    state.state(m.parameters, state.posed, refine, headScale, angles, m.poseEuler)
    state.skin(state.posed, shape, v, refine)
    if (!posePreview) fair(v, m.parameters)
    const dy = -bounds(v)[0] * scale
    if (moved) translatePose(data, { ...state.posed, positions: v, skin: data }, translations, scale)
    return finish(v, state.posed, scale, dy, computeNormals)
  }
  return {
    vertexCount,
    baseIndex,
    anchor,
    indices,
    uv,
    skinIndices,
    skinWeights,
    jointNames,
    parents,
    parameterNames,
    limits,
    rigControls,
    regions,
    landmarks,
    evaluate,
    evaluateRaw,
  }
}

export async function loadBody(options = {}) {
  const data = await readArchive(options)
  const body = createBody(data)
  options.onProgress?.(1)
  return body
}
