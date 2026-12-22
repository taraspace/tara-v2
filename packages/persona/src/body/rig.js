// JS evaluation of the Momentum Human Rig v1.2.2 (Meta Platforms, Apache-2.0).
// This port uses sparse rows, reduced-precision direction vectors, and an affine
// skinning palette. The raw solver operates in centimetres to match MHR units.
function states() {
  return {
    joints: new Float64Array(127 * 3),
    rotations: new Float64Array(127 * 4),
    scales: new Float64Array(127),
  }
}

function mulQ(a, b, c, d, x, y, z, w, r, i) {
  const s = d * x + a * w + b * z - c * y,
    t = d * y - a * z + b * w + c * x,
    u = d * z + a * y - b * x + c * w,
    v = d * w - a * x - b * y - c * z
  const norm = 1 / Math.sqrt(s * s + t * t + u * u + v * v)
  r[i] = s * norm
  r[i + 1] = t * norm
  r[i + 2] = u * norm
  r[i + 3] = v * norm
}

function jointState(archive, params, state, features, local, headScale, angles, poseEuler) {
  const { joints, rotations: r, scales } = state
  const { paramData, paramRow, paramCol, preRot, parents, offset } = archive
  local.fill(0)
  for (let i = 0; i < paramData.length; i++) local[paramRow[i]] += paramData[i] * params[paramCol[i]]
  // Keep face, jaw, tongue and eyes attached throughout proportional edits.
  if (headScale !== 1) local[113 * 7 + 6] += Math.log2(headScale)
  for (let j = 0; j < 127; j++) {
    const i = j * 7,
      k = j * 3,
      q = j * 4,
      parent = parents[j]
    const x = offset[k] + local[i],
      y = offset[k + 1] + local[i + 1],
      z = offset[k + 2] + local[i + 2]
    const manual = angles?.[archive.jointNames[j]]
    if (manual) for (let c = 0; c < 3; c++) local[i + 3 + c] += manual[c] * Math.PI / 180
    if (poseEuler) for (let c = 0; c < 3; c++) poseEuler[k + c] = local[i + 3 + c]
    const ax = local[i + 3],
      ay = local[i + 4],
      az = local[i + 5]
    const ar = Math.cos(ax * 0.5),
      br = Math.sin(ax * 0.5),
      ap = Math.cos(ay * 0.5),
      bp = Math.sin(ay * 0.5),
      aw = Math.cos(az * 0.5),
      bw = Math.sin(az * 0.5)
    mulQ(
      preRot[q],
      preRot[q + 1],
      preRot[q + 2],
      preRot[q + 3],
      br * ap * aw - ar * bp * bw,
      ar * bp * aw + br * ap * bw,
      ar * ap * bw - br * bp * aw,
      ar * ap * aw + br * bp * bw,
      r,
      q
    )
    const scale = 2 ** local[i + 6]
    if (parent < 0) {
      joints[k] = x
      joints[k + 1] = y
      joints[k + 2] = z
      scales[j] = scale
    } else {
      const q0 = parent * 4,
        k0 = parent * 3
      const a = r[q0],
        b = r[q0 + 1],
        c = r[q0 + 2],
        d = r[q0 + 3],
        s = scales[parent]
      const e = b * z - c * y,
        f = c * x - a * z,
        g = a * y - b * x
      joints[k] = joints[k0] + s * (x + 2 * (d * e + b * g - c * f))
      joints[k + 1] = joints[k0 + 1] + s * (y + 2 * (d * f + c * e - a * g))
      joints[k + 2] = joints[k0 + 2] + s * (z + 2 * (d * g + a * f - b * e))
      scales[j] = s * scale
      mulQ(a, b, c, d, r[q], r[q + 1], r[q + 2], r[q + 3], r, q)
    }
    // First two columns of Rz @ Ry @ Rx, centred at identity.
    if (features && j > 1) {
      const n = (j - 2) * 6
      const cx = Math.cos(ax),
        cy = Math.cos(ay),
        cz = Math.cos(az)
      const sx = Math.sin(ax),
        sy = Math.sin(ay),
        sz = Math.sin(az)
      features[n] = cy * cz - 1
      features[n + 1] = cy * sz
      features[n + 2] = -sy
      features[n + 3] = sx * sy * cz - cx * sz
      features[n + 4] = cx * cz + sx * sy * sz - 1
      features[n + 5] = sx * cy
    }
  }
}

function palette(state, inv, M) {
  const { joints, rotations: r, scales } = state
  for (let j = 0; j < 127; j++) {
    const i = j * 8,
      k = j * 3,
      q = j * 4,
      m = j * 12
    const x = inv[i],
      y = inv[i + 1],
      z = inv[i + 2],
      a = r[q],
      b = r[q + 1],
      c = r[q + 2],
      d = r[q + 3]
    const e = b * z - c * y,
      f = c * x - a * z,
      g = a * y - b * x,
      s = scales[j]
    mulQ(a, b, c, d, inv[i + 3], inv[i + 4], inv[i + 5], inv[i + 6], M, m)
    const u = M[m],
      v = M[m + 1],
      w = M[m + 2],
      h = M[m + 3],
      t = s * inv[i + 7]
    M[m] = (1 - 2 * (v * v + w * w)) * t
    M[m + 1] = 2 * (u * v - w * h) * t
    M[m + 2] = 2 * (u * w + v * h) * t
    M[m + 3] = joints[k] + s * (x + 2 * (d * e + b * g - c * f))
    M[m + 4] = 2 * (u * v + w * h) * t
    M[m + 5] = (1 - 2 * (u * u + w * w)) * t
    M[m + 6] = 2 * (v * w - u * h) * t
    M[m + 7] = joints[k + 1] + s * (y + 2 * (d * f + c * e - a * g))
    M[m + 8] = 2 * (u * w - v * h) * t
    M[m + 9] = 2 * (v * w + u * h) * t
    M[m + 10] = (1 - 2 * (u * u + v * v)) * t
    M[m + 11] = joints[k + 2] + s * (z + 2 * (d * g + a * f - b * e))
  }
}

function packed(data, key) {
  const ranges = data[key + 'Ranges'],
    offsets = data[key + 'Offsets'],
    scales = data[key + 'Scales'],
    values = data[key + 'Data']
  const start = new Uint32Array(scales.length)
  let p = 0
  for (let j = 0; j < scales.length; j++) {
    start[j] = p
    for (let i = offsets[j]; i < offsets[j + 1]; i += 2) p += ranges[i + 1] - ranges[i]
  }
  if (p !== values.length) throw new Error('Unexpected packed vector length')
  return function apply(coefficients, out, from = 0) {
    for (let row = 0; row < coefficients.length; row++) {
      const c = coefficients[row]
      if (!c) continue
      const j = row + from,
        weight = c * scales[j]
      let at = start[j]
      for (let i = offsets[j]; i < offsets[j + 1]; i += 2) {
        const end = ranges[i + 1]
        for (let q = ranges[i]; q < end; q++) out[q] += values[at++] * weight
      }
    }
  }
}

export function createRig(data) {
  const { base, weights, jointIds, inverse, nnRow, nnCol, nnData } = data
  const M = new Float64Array(127 * 12),
    local = new Float64Array(127 * 7)
  const features = new Float64Array(750),
    hidden = new Float64Array(3000)
  const applyShapes = packed(data, 'shapes'),
    applyPose = packed(data, 'pose')
  const corrected = new Float32Array(base.length)
  const rest = states(),
    posed = states()
  const identityMesh = new Float32Array(base.length),
    lastIdentity = new Float32Array(45)
  identityMesh.set(base)
  function blend(identity, expression, output) {
    // The 45 identity components are independent of movement and expression.
    let dirty = false
    for (let i = 0; i < 45; i++)
      if (lastIdentity[i] !== Math.fround(identity[i])) {
        dirty = true
        break
      }
    if (dirty) {
      lastIdentity.set(identity)
      identityMesh.set(base)
      applyShapes(lastIdentity, identityMesh)
    }
    output.set(identityMesh)
    if (expression) applyShapes(expression, output, 45)
  }
  function state(params, rig, correctives = false, headScale = 1, angles, poseEuler) {
    jointState(data, params, rig, correctives ? features : null, local, headScale, angles, poseEuler)
    if (correctives) {
      hidden.fill(0)
      for (let i = 0; i < nnData.length; i++) hidden[nnRow[i]] += features[nnCol[i]] * nnData[i]
      for (let i = 0; i < hidden.length; i++) if (hidden[i] < 0) hidden[i] = 0
    }
  }
  function skin(state, input, out, correctives = false, override = null) {
    if (correctives) {
      corrected.set(input)
      applyPose(hidden, corrected)
      input = corrected
    }
    palette(state, override || inverse, M)
    // Keep all up to eight original influences. Four-weight versions are
    // exported separately for renderers which implement only JOINTS_0.
    for (let v = 0, h = 0; v < input.length; v += 3, h += 8) {
      const x = input[v],
        y = input[v + 1],
        z = input[v + 2]
      let X = 0,
        Y = 0,
        Z = 0
      for (let i = h; i < h + 8; i++) {
        const w = weights[i]
        if (w <= 1e-5) break
        const m = jointIds[i] * 12
        X += w * (M[m] * x + M[m + 1] * y + M[m + 2] * z + M[m + 3])
        Y += w * (M[m + 4] * x + M[m + 5] * y + M[m + 6] * z + M[m + 7])
        Z += w * (M[m + 8] * x + M[m + 9] * y + M[m + 10] * z + M[m + 11])
      }
      out[v] = X
      out[v + 1] = Y
      out[v + 2] = Z
    }
  }
  return { rest, posed, blend, state, skin }
}
