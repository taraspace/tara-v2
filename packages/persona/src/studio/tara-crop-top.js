// The Sand crop top on the Tara body. The pattern is Humanoit's own (MIT, Copyright (c) 2026
// Avetis Zakharyan and Humanoit contributors): it is cut here on Tara's joints and skin, then
// each cloth point is tied to the skin under it so it follows every pose.
import * as T from 'three'
import {jacketBuilder} from '../clothing/jacket-builder.js'
import {sandTop} from '../clothing/sand-top.js'

// The pattern reads MetaHuman joint names.
const renamed = {neck01: 'neck_01', 'upperarm01.L': 'upperarm_l', 'upperarm01.R': 'upperarm_r',
  'lowerarm01.L': 'lowerarm_l', 'lowerarm01.R': 'lowerarm_r', 'wrist.L': 'hand_l', 'wrist.R': 'hand_r'}
const item = {type: 'sandTop', regions: {whole: {fit: {ease: 0, offset: 3, length: 100}},
  sleeves: {fit: {ease: 0, length: 100}}, cuffs: {fit: {length: 100}}}}

function cutOnTara(body, m) {
  const jointNames = body.jointNames.map(name => renamed[name] ?? name)
  const height = name => m.restJoints[body.jointNames.indexOf(name) * 3 + 1]
  const hip = height('upperleg01.L'), neck = height('neck01')
  const waist = hip + (neck - hip) * .27
  // The pattern expects the chest to be centred a little in front of z = 0.
  const chest = hip + (neck - hip) * .68
  let back = Infinity, front = -Infinity
  for (let v = 0; v < body.vertexCount; v++) {
    const x = m.restPositions[v * 3], y = m.restPositions[v * 3 + 1], z = m.restPositions[v * 3 + 2]
    if (Math.abs(x) > .05 || Math.abs(y - chest) > .03) continue
    back = Math.min(back, z)
    front = Math.max(front, z)
  }
  const shift = .049 * (neck - waist) / .405 - (front + back) / 2
  const moved = source => {
    const out = Float32Array.from(source)
    for (let i = 2; i < out.length; i += 3) out[i] += shift
    return out
  }
  const fitting = {jointNames, triangles: body.triangles}
  const frame = {joints: moved(m.restJoints), positions: moved(m.restPositions), stature: waist / .00615}
  const builder = jacketBuilder(frame)
  sandTop(builder, fitting, frame, item)
  const cut = builder.finish()
  for (let i = 2; i < cut.positions.length; i += 3) cut.positions[i] -= shift
  return {...cut, occlusion: builder.occlusion}
}

// The frame of a skin triangle: its first corner, then three axes that turn with the skin.
function axes(P, t, face, corner, out) {
  const a = t[face + corner] * 3, b = t[face + (corner + 1) % 3] * 3, c = t[face + (corner + 2) % 3] * 3
  const [o, u, v, n] = out
  o.fromArray(P, a)
  u.fromArray(P, b).sub(o).normalize()
  v.fromArray(P, c).sub(o)
  n.crossVectors(u, v).normalize()
  v.crossVectors(n, u)
}

const near = 4, cell = .04

// Ties every cloth point to the nearest skin points: sleeves to the arms, the body piece to the trunk.
function bind(body, m, cut, armness) {
  const P = m.restPositions, t = body.triangles
  const corners = new Map()
  for (let i = 0; i < t.length; i += 3) for (let k = 0; k < 3; k++) if (!corners.has(t[i + k])) corners.set(t[i + k], [i, k])
  const cells = new Map()
  for (const v of corners.keys()) {
    const key = [0, 1, 2].map(k => Math.floor(P[v * 3 + k] / cell)).join()
    let list = cells.get(key)
    if (!list) cells.set(key, list = [])
    list.push(v)
  }
  const count = cut.positions.length / 3
  const faces = new Uint32Array(count * near), turns = new Uint8Array(count * near)
  const local = new Float32Array(count * near * 3), weights = new Float32Array(count * near)
  const frame = [0, 1, 2, 3].map(() => new T.Vector3()), p = new T.Vector3()
  // Seams, hems and snaps belong to whichever cloth they are stitched on: sleeve or body piece.
  const cloth = []
  for (let i = 0; i < count; i++) if (['jersey', 'sleeves', 'cuffs'].includes(cut.regions[i])) cloth.push(i)
  const onSleeve = i => {
    let region = cut.regions[i]
    if (!['jersey', 'sleeves', 'cuffs'].includes(region)) {
      let best = Infinity
      for (const j of cloth) {
        const d = (cut.positions[j * 3] - cut.positions[i * 3]) ** 2 + (cut.positions[j * 3 + 1] - cut.positions[i * 3 + 1]) ** 2 +
          (cut.positions[j * 3 + 2] - cut.positions[i * 3 + 2]) ** 2
        if (d < best) {
          best = d
          region = cut.regions[j]
        }
      }
    }
    return region === 'sleeves' || region === 'cuffs'
  }
  // Points sewn together share a binding, so seams cannot open in a pose.
  const sewn = new Map()
  for (let i = 0; i < count; i++) {
    p.fromArray(cut.positions, i * 3)
    const key = [p.x, p.y, p.z].map(x => Math.round(x * 1e5)).join()
    const first = sewn.get(key)
    if (first !== undefined) {
      for (const array of [faces, turns, weights]) array.copyWithin(i * near, first * near, first * near + near)
      local.copyWithin(i * near * 3, first * near * 3, (first + 1) * near * 3)
      continue
    }
    sewn.set(key, i)
    const sleeve = onSleeve(i)
    const base = [p.x, p.y, p.z].map(x => Math.floor(x / cell))
    const found = []
    // A loose point with no skin of its own kind close by takes whatever skin is nearest.
    for (let reach = 1; reach <= 64 && found.length < near; reach += reach) {
      found.length = 0
      for (let x = -reach; x <= reach; x++) for (let y = -reach; y <= reach; y++) for (let z = -reach; z <= reach; z++) {
        for (const v of cells.get(`${base[0] + x},${base[1] + y},${base[2] + z}`) ?? []) {
          if (reach <= 4 && (sleeve ? armness[v] < .2 : armness[v] > .6)) continue
          found.push([(P[v * 3] - p.x) ** 2 + (P[v * 3 + 1] - p.y) ** 2 + (P[v * 3 + 2] - p.z) ** 2, v])
        }
      }
    }
    found.sort((a, b) => a[0] - b[0])
    let total = 0
    for (let k = 0; k < near && k < found.length; k++) {
      const [distance, v] = found[k], [face, corner] = corners.get(v), j = i * near + k
      axes(P, t, face, corner, frame)
      const offset = p.clone().sub(frame[0])
      faces[j] = face
      turns[j] = corner
      local.set([offset.dot(frame[1]), offset.dot(frame[2]), offset.dot(frame[3])], j * 3)
      weights[j] = 1 / (distance + 1e-4)
      total += weights[j]
    }
    for (let k = 0; k < near; k++) weights[i * near + k] /= total || 1
  }
  return {faces, turns, local, weights}
}

export function taraCropTop(body, m, armness) {
  const cut = cutOnTara(body, m)
  const ties = bind(body, m, cut, armness)
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.BufferAttribute(cut.positions, 3).setUsage(T.DynamicDrawUsage))
  // The pattern's own shading of folds and seams, painted onto the cloth.
  const colors = new Float32Array(cut.positions.length)
  for (let i = 0; i < colors.length; i++) colors[i] = 1 - .6 * (cut.occlusion[Math.floor(i / 3)] ?? 0)
  geometry.setAttribute('color', new T.BufferAttribute(colors, 3))
  geometry.setIndex(new T.BufferAttribute(cut.indices, 1))
  const frame = [0, 1, 2, 3].map(() => new T.Vector3())
  function follow(m) {
    const P = m.positions, t = body.triangles, position = geometry.attributes.position.array
    position.fill(0)
    for (let j = 0; j < ties.weights.length; j++) {
      const weight = ties.weights[j]
      if (!weight) continue
      axes(P, t, ties.faces[j], ties.turns[j], frame)
      const i = Math.floor(j / near) * 3, [o, u, v, n] = frame
      const a = ties.local[j * 3], b = ties.local[j * 3 + 1], c = ties.local[j * 3 + 2]
      position[i] += weight * (o.x + a * u.x + b * v.x + c * n.x)
      position[i + 1] += weight * (o.y + a * u.y + b * v.y + c * n.y)
      position[i + 2] += weight * (o.z + a * u.z + b * v.z + c * n.z)
    }
    geometry.attributes.position.needsUpdate = true
    geometry.computeVertexNormals()
  }
  return {geometry, follow}
}
