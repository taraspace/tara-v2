// Tara's own clothes: garments cut from the skin of the Tara body and lifted a little off it.
// No assets and no MetaHuman data. The cut is made on the shaped body at rest; every new pose
// just moves the same points with the skin, so the clothes follow it without a rig of their own.
import * as T from 'three'
import {taraCropTop} from './tara-crop-top.js'

export const taraTops = {crop: 'Sand crop top', tank: 'Tank top', tee: 'T-shirt', long: 'Long sleeve'}
export const taraBottoms = {shorts: 'Shorts', trousers: 'Trousers'}

const arms = /^(upperarm|lowerarm|wrist|finger|metacarpal)/

// How far inside a garment each vertex is, in metres at rest. Above zero is inside.
function fields(body, m) {
  const P = m.restPositions, J = m.restJoints
  const joint = name => new T.Vector3().fromArray(J, body.jointNames.indexOf(name) * 3)
  const neck = joint('neck01'), hip = joint('upperleg01.L'), knee = joint('lowerleg01.L'), ankle = joint('foot.L')
  const sides = ['L', 'R'].map(side => {
    const shoulder = joint('upperarm01.' + side), along = joint('wrist.' + side).sub(shoulder)
    return {shoulder, along, length: along.length()}
  })
  const count = P.length / 3
  // How much of each vertex belongs to an arm. It changes gradually, so armholes cut cleanly.
  const armness = new Float32Array(count), side = new Uint8Array(count)
  for (let v = 0; v < count; v++) for (let k = 0; k < 4; k++) {
    const name = body.jointNames[body.skinIndices[v * 4 + k]]
    const weight = body.skinWeights[v * 4 + k]
    if (!weight || !arms.test(name)) continue
    armness[v] += weight
    side[v] = name.endsWith('.R') ? 1 : 0
  }
  const p = new T.Vector3()
  const top = (sleeve, v) => {
    p.fromArray(P, v * 3)
    const x = Math.abs(p.x), front = p.z > neck.z
    // A scoop at the front, high at the back.
    const scoop = front ? (sleeve === null ? .085 : .045) * Math.max(0, 1 - (x / .09) ** 2) + .012 : -.012
    let value = Math.min(neck.y - scoop - p.y, p.y - (hip.y + .045))
    if (sleeve === null) {
      // Sleeveless: no arm, and straps that narrow from the armpit up to the shoulder.
      const shoulder = sides[0].shoulder
      const up = T.MathUtils.smoothstep(p.y, shoulder.y - .11, shoulder.y)
      value = Math.min(value, (.5 - armness[v]) * .12, Math.abs(shoulder.x) + .03 - .08 * up - x)
    } else if (armness[v] > 0) {
      const arm = sides[side[v]]
      const t = p.clone().sub(arm.shoulder).dot(arm.along) / arm.length ** 2
      value = Math.min(value, (sleeve - t) * arm.length + Math.max(0, .5 - armness[v]) * .6)
    }
    return value
  }
  const bottom = (hem, v) => {
    const y = P[v * 3 + 1]
    return Math.min(hip.y + .085 - y, y - hem, (.5 - armness[v]) * .12)
  }
  return {
    armness,
    tank: v => top(null, v), tee: v => top(.27, v), long: v => top(.96, v),
    shorts: v => bottom(knee.y + (hip.y - knee.y) * .48, v), trousers: v => bottom(ankle.y + .015, v),
  }
}

// The skin triangles where value is above zero, cut along the edge so hems are clean lines.
// Each point of the result is a mix of two skin vertices: [first, second, share of the second].
function cut(body, value) {
  const points = [], ids = new Map(), index = [], t = body.triangles
  const values = new Float32Array(body.vertexCount)
  for (let v = 0; v < body.vertexCount; v++) values[v] = value(v)
  const id = (a, b) => {
    const key = a === b ? `${a}` : a < b ? `${a},${b}` : `${b},${a}`
    let i = ids.get(key)
    if (i === undefined) {
      i = points.length
      points.push([a, b, a === b ? 0 : values[a] / (values[a] - values[b])])
      ids.set(key, i)
    }
    return i
  }
  for (let i = 0; i < t.length; i += 3) {
    const corners = [t[i], t[i + 1], t[i + 2]], kept = []
    for (let k = 0; k < 3; k++) {
      const a = corners[k], b = corners[(k + 1) % 3]
      if (values[a] > 0) kept.push(id(a, a))
      if (values[a] > 0 !== values[b] > 0) kept.push(id(a, b))
    }
    for (let k = 2; k < kept.length; k++) index.push(kept[0], kept[k - 1], kept[k])
  }
  const near = points.map(() => new Set())
  for (let i = 0; i < index.length; i += 3) for (let k = 0; k < 3; k++) {
    const a = index[i + k], b = index[i + (k + 1) % 3]
    near[a].add(b)
    near[b].add(a)
  }
  return {points, index, near: near.map(set => [...set])}
}

// Lifts the cut skin along its normals, then fills the hollows the way stretched cloth does.
// Points only ever move outwards, so the garment cannot sink into the body.
function drape(geometry, {points, near}, m, lift) {
  const P = m.positions, N = m.normals
  const position = geometry.attributes.position.array
  const out = new Float32Array(position.length)
  for (let i = 0; i < points.length; i++) {
    const [a, b, s] = points[i]
    for (let k = 0; k < 3; k++) out[i * 3 + k] = N[a * 3 + k] * (1 - s) + N[b * 3 + k] * s
    const length = Math.hypot(out[i * 3], out[i * 3 + 1], out[i * 3 + 2]) || 1
    for (let k = 0; k < 3; k++) {
      out[i * 3 + k] /= length
      position[i * 3 + k] = P[a * 3 + k] * (1 - s) + P[b * 3 + k] * s + out[i * 3 + k] * lift
    }
  }
  for (let pass = 0; pass < 8; pass++) for (let i = 0; i < points.length; i++) {
    // Edge points stay put so hems stay clean.
    if (points[i][0] !== points[i][1]) continue
    let x = 0, y = 0, z = 0
    for (const j of near[i]) { x += position[j * 3]; y += position[j * 3 + 1]; z += position[j * 3 + 2] }
    const n = near[i].length
    if (!n) continue
    const push = (x / n - position[i * 3]) * out[i * 3] + (y / n - position[i * 3 + 1]) * out[i * 3 + 1] + (z / n - position[i * 3 + 2]) * out[i * 3 + 2]
    if (push > 0) for (let k = 0; k < 3; k++) position[i * 3 + k] += out[i * 3 + k] * push
  }
  geometry.attributes.position.needsUpdate = true
  geometry.computeVertexNormals()
}

export function taraClothes(body) {
  const group = new T.Group()
  group.name = 'Clothes'
  const slot = (look, color, lift) => {
    const material = new T.MeshStandardMaterial({name: 'Tara clothes', roughness: .9, side: T.DoubleSide})
    const mesh = new T.Mesh(undefined, material)
    mesh.frustumCulled = false
    mesh.castShadow = mesh.receiveShadow = true
    group.add(mesh)
    return {look, color, lift, mesh, material, shape: null, sewn: null, built: ''}
  }
  // The top lies over the waistband of the bottom.
  const slots = [slot('taraBottom', 'shorts', .0035), slot('taraTop', 'top', .0065)]
  function update(m, look) {
    group.visible = look.clothing !== false && look.shade !== 'wire'
    let mark = ''
    for (let i = 0; i < m.restJoints.length; i += 3) mark += m.restJoints[i + 1].toFixed(4) + m.restJoints[i].toFixed(4)
    let cuts = null
    for (const item of slots) {
      const id = look[item.look]
      const known = item.look === 'taraTop' ? taraTops[id] : taraBottoms[id]
      item.mesh.visible = !!known
      if (!known) continue
      const key = id + '|' + mark
      if (key !== item.built) {
        cuts ??= fields(body, m)
        item.mesh.geometry.dispose()
        // The crop top is a sewn pattern; the others are cut from the skin.
        item.sewn = id === 'crop' ? taraCropTop(body, m, cuts.armness) : null
        item.shape = item.sewn ? null : cut(body, cuts[id])
        item.material.vertexColors = !!item.sewn
        item.material.needsUpdate = true
        if (item.sewn) item.mesh.geometry = item.sewn.geometry
        else {
          const geometry = new T.BufferGeometry()
          geometry.setAttribute('position', new T.BufferAttribute(new Float32Array(item.shape.points.length * 3), 3).setUsage(T.DynamicDrawUsage))
          geometry.setIndex(item.shape.index)
          item.mesh.geometry = geometry
        }
        item.built = key
      }
      item.material.color.set(look[item.color])
    }
    follow(m)
  }
  // Moves the cut garments to a new pose.
  function follow(m) {
    if (!group.visible) return
    for (const item of slots) {
      if (!item.mesh.visible) continue
      if (item.sewn) item.sewn.follow(m)
      else if (item.shape) drape(item.mesh.geometry, item.shape, m, item.lift)
    }
  }
  return {group, update, follow, dispose() { for (const item of slots) { item.mesh.geometry.dispose(); item.material.dispose() } }}
}
