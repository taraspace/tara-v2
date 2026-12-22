// The Tara body: a mesh, its skeleton and its shape sliders. No MetaHuman data or code.
import * as THREE from 'three'

export async function loadBody(base = './tara-body/') {
  const [spec, data] = await Promise.all([
    fetch(base + 'body.json').then(r => r.ok ? r.json() : Promise.reject(Error('No Tara body: run convert.mjs'))),
    fetch(base + 'body.bin').then(r => r.arrayBuffer()),
  ])
  const view = (Type, [at, length]) => new Type(data, at, length)
  const rest = view(Float32Array, spec.positions)
  const morphed = new Float32Array(rest)
  const targets = Object.fromEntries(Object.entries(spec.targets).map(([key, t]) =>
    [key, {index: view(Uint32Array, t.index), delta: view(Float32Array, t.delta)}]))

  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(rest.length), 3))
  geometry.setIndex(new THREE.BufferAttribute(view(Uint32Array, spec.triangles), 1))
  geometry.setAttribute('skinIndex', new THREE.BufferAttribute(view(Uint16Array, spec.joints), 4))
  geometry.setAttribute('skinWeight', new THREE.BufferAttribute(view(Float32Array, spec.weights), 4))
  const onBody = [...new Set(geometry.index.array)]

  const mesh = new THREE.SkinnedMesh(geometry, new THREE.MeshStandardMaterial({color: 0xc59a86, roughness: 0.62}))
  mesh.frustumCulled = false
  const bones = spec.bones.map(b => Object.assign(new THREE.Bone(), {name: b.name}))
  spec.bones.forEach((b, i) => (b.parent < 0 ? mesh : bones[b.parent]).add(bones[i]))
  mesh.bind(new THREE.Skeleton(bones), new THREE.Matrix4())

  // MakeHuman works in decimetres; the scene is in metres.
  const scale = 0.1
  const tails = spec.bones.map(() => new THREE.Vector3())
  const centre = (vertices, out) => {
    out.set(0, 0, 0)
    for (const v of vertices) out.x += morphed[v * 3], out.y += morphed[v * 3 + 1], out.z += morphed[v * 3 + 2]
    return out.multiplyScalar(scale / vertices.length)
  }

  /** Applies {target: amount} and moves the joints with the new shape. The pose is kept. */
  function shape(amounts) {
    morphed.set(rest)
    for (const [key, amount] of amounts) {
      const target = targets[key]
      if (!target || Math.abs(amount) < 1e-4) continue
      const {index, delta} = target
      for (let i = 0; i < index.length; i++) {
        const v = index[i] * 3
        morphed[v] += delta[i * 3] * amount
        morphed[v + 1] += delta[i * 3 + 1] * amount
        morphed[v + 2] += delta[i * 3 + 2] * amount
      }
    }
    let floor = Infinity, top = -Infinity
    for (const v of onBody) floor = Math.min(floor, morphed[v * 3 + 1]), top = Math.max(top, morphed[v * 3 + 1])
    const position = geometry.attributes.position.array
    for (let i = 0; i < morphed.length; i += 3) {
      position[i] = morphed[i] * scale
      position[i + 1] = (morphed[i + 1] - floor) * scale
      position[i + 2] = morphed[i + 2] * scale
    }
    geometry.attributes.position.needsUpdate = true
    geometry.computeVertexNormals()

    const heads = spec.bones.map(b => centre(b.head, new THREE.Vector3()).setY(centre(b.head, new THREE.Vector3()).y - floor * scale))
    spec.bones.forEach((b, i) => {
      centre(b.tail, tails[i]).y -= floor * scale
      tails[i].sub(heads[i])
      bones[i].position.copy(heads[i])
      if (b.parent >= 0) bones[i].position.sub(heads[b.parent])
      mesh.skeleton.boneInverses[i].makeTranslation(-heads[i].x, -heads[i].y, -heads[i].z)
    })
    return (top - floor) * scale
  }

  return {spec, mesh, bones, tails, shape}
}

const split = (value, low, high) => ({[low]: Math.max(0, 1 - 2 * value), [high]: Math.max(0, 2 * value - 1)})

/** Turns the slider values into target amounts. */
export function amounts(spec, values) {
  const {gender, age, muscle, weight, height, proportions, african, asian, caucasian} = values
  const races = african + asian + caucasian || 1
  const factors = {
    female: 1 - gender, male: gender, young: 1 - age, old: age,
    african: african / races, asian: asian / races, caucasian: caucasian / races,
    ...split(muscle, 'minmuscle', 'maxmuscle'), ...split(weight, 'minweight', 'maxweight'),
    ...split(height, 'minheight', 'maxheight'), ...split(proportions, 'uncommonproportions', 'idealproportions'),
  }
  factors.averagemuscle = 1 - factors.minmuscle - factors.maxmuscle
  factors.averageweight = 1 - factors.minweight - factors.maxweight
  const out = spec.macros.map(m => [m.target, m.factors.reduce((product, f) => product * factors[f], 1)])
  spec.details.forEach((detail, i) => {
    const value = values.details[i] ?? 0
    if (value) for (const key of value < 0 ? detail.low : detail.high) out.push([key, Math.abs(value)])
  })
  for (const unit of spec.expressions ?? []) {
    const value = values.expressions?.[unit.name] ?? 0
    if (value) for (const race of ['african', 'asian', 'caucasian']) out.push([unit.keys[race], value * factors[race]])
  }
  return out
}
