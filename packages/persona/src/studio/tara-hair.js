// Tara's own hair: ribbons grown from the scalp of the Tara head. No assets and no MetaHuman data.
// It is built on the shaped head at rest, then carried rigidly by the head bone.
import * as T from 'three'

// lengths in head heights above the eyes (h); gravity bends each step towards the floor.
export const taraHairStyles = {
  buzz: {name: 'Buzz', strands: 16000, length: .09, points: 3, gravity: 0, width: .0007, lift: .0015},
  short: {name: 'Short', strands: 9000, length: .75, points: 7, gravity: .28, width: .0012, lift: .004},
  bob: {name: 'Bob', strands: 9000, length: 2, points: 12, gravity: .55, width: .0011, lift: .006},
  long: {name: 'Long', strands: 9000, length: 3.9, points: 18, gravity: .6, width: .0011, lift: .006},
}

const random = seed => () => ((seed = Math.imul(seed ^ seed >>> 15, 1 | seed) + 0x6d2b79f5 | 0) >>> 0) / 4294967296

// The head in rest space: its middle, size and the triangles that grow hair.
function scalp(body, m) {
  const head = body.jointNames.indexOf('head')
  const positions = m.restPositions
  const eyeY = body.eyes.flat().reduce((sum, v) => sum + positions[v * 3 + 1], 0) / body.eyes.flat().length
  const box = new T.Box3(), point = new T.Vector3()
  for (const v of body.triangles) if (positions[v * 3 + 1] > eyeY) box.expandByPoint(point.fromArray(positions, v * 3))
  const h = box.max.y - eyeY
  const centre = box.getCenter(new T.Vector3()).setY(eyeY + h * .1)
  const radii = new T.Vector3((box.max.x - box.min.x) / 2, box.max.y - centre.y, (box.max.z - box.min.z) / 2)
  // The hairline: high on the forehead, above the ears, low on the nape. Above it is positive.
  const above = v => {
    const x = positions[v * 3] - centre.x, y = positions[v * 3 + 1], z = positions[v * 3 + 2] - centre.z
    const front = z / (Math.hypot(x, z) || 1)
    const line = front > 0 ? .22 + .42 * front ** 2 : .22 + .78 * front
    return y - eyeY - h * line
  }
  // Skin triangles cut along the hairline, so it is a clean curve and not the edges of the mesh.
  // Each corner is a mix of two vertices: [first, second, share of the second].
  const triangles = []
  const t = body.triangles
  for (let i = 0; i < t.length; i += 3) {
    const corners = [t[i], t[i + 1], t[i + 2]], values = corners.map(above), kept = []
    for (let a = 0; a < 3; a++) {
      const b = (a + 1) % 3
      if (values[a] > 0) kept.push([corners[a], corners[a], 0])
      if (values[a] > 0 !== values[b] > 0) kept.push([corners[a], corners[b], values[a] / (values[a] - values[b])])
    }
    for (let k = 2; k < kept.length; k++) triangles.push(kept[0], kept[k - 1], kept[k])
  }
  return {head, eyeY, h, centre, radii, triangles}
}

function grow(body, m, style, length) {
  const s = scalp(body, m)
  const {centre, radii, h} = s
  const P = m.restPositions
  // The normals are posed ones; turn them back to the rest head.
  const back = new T.Quaternion().fromArray(m.rotations, s.head * 4).invert(), normalAt = new T.Vector3()
  const a = new T.Vector3(), b = new T.Vector3(), c = new T.Vector3(), cross = new T.Vector3(), other = new T.Vector3()
  const corner = (target, [first, second, share]) => target.fromArray(P, first * 3).lerp(other.fromArray(P, second * 3), share)
  const areas = []
  let total = 0
  for (let i = 0; i < s.triangles.length; i += 3) {
    corner(a, s.triangles[i]); corner(b, s.triangles[i + 1]); corner(c, s.triangles[i + 2])
    total += cross.subVectors(b, a).cross(c.sub(a)).length()
    areas.push(total)
  }
  const next = random(7)
  const {strands, points, gravity, lift} = style
  const width = style.width
  const position = [], normal = [], color = [], index = []
  const root = new T.Vector3(), out = new T.Vector3(), dir = new T.Vector3(), p = new T.Vector3(), side = new T.Vector3(), q = new T.Vector3()
  // Pushes a point out of the head, taken as an egg shape, with a little air above the skin.
  const collide = (v, air) => {
    q.subVectors(v, centre)
    const d = Math.hypot(q.x / (radii.x + air), q.y / (radii.y + air), q.z / (radii.z + air))
    if (d < 1 && q.y > -radii.y * .6) v.copy(q.divideScalar(d || 1).add(centre))
  }
  for (let n = 0; n < strands; n++) {
    const pick = next() * total
    let low = 0, high = areas.length - 1
    while (low < high) { const mid = low + high >> 1; if (areas[mid] < pick) low = mid + 1; else high = mid }
    let u = next(), v = next()
    if (u + v > 1) u = 1 - u, v = 1 - v
    const w = [1 - u - v, u, v]
    root.set(0, 0, 0)
    for (let slot = 0; slot < 3; slot++) root.addScaledVector(corner(a, s.triangles[low * 3 + slot]), w[slot])
    out.subVectors(root, centre).divide(a.copy(radii).multiply(radii)).normalize()
    // Combed away from a centre parting and back off the face.
    const front = Math.max(0, out.z)
    dir.set(Math.sign(root.x - centre.x) * (.5 + front), -.35, -.45 - front * .6)
    if (style.name === 'Buzz') dir.copy(out)
    else dir.addScaledVector(out, -dir.dot(out)).normalize().addScaledVector(out, .12)
    dir.x += (next() - .5) * .25; dir.y += (next() - .5) * .25; dir.z += (next() - .5) * .25
    dir.normalize()
    const step = h * length * (.82 + next() * .3) / (points - 1)
    const tone = .72 + next() * .55
    p.copy(root).addScaledVector(out, .0008)
    const first = position.length / 3
    for (let point = 0; point < points; point++) {
      const along = point / (points - 1)
      side.crossVectors(dir, out).normalize().multiplyScalar(width * (1 - .8 * along) / 2)
      q.subVectors(p, centre).normalize()
      for (const sign of [-1, 1]) {
        position.push(p.x + side.x * sign, p.y + side.y * sign, p.z + side.z * sign)
        normal.push(q.x, q.y + .15, q.z)
        color.push(tone, tone, tone)
      }
      if (point) {
        const at = first + point * 2
        index.push(at - 2, at - 1, at, at - 1, at + 1, at)
      }
      dir.y -= gravity * (style.name === 'Buzz' ? 0 : 1)
      dir.normalize()
      p.addScaledVector(dir, step)
      if (style.name !== 'Buzz') {
        collide(p, lift + along * .004)
        // Keep the face clear.
        if (p.z > centre.z + radii.z * .35 && p.y < s.eyeY + h * .55 && Math.abs(p.x - centre.x) < radii.x) p.x = centre.x + Math.sign(root.x - centre.x) * radii.x
        // Below the chin it hangs behind the shoulders' front.
        if (p.y < s.eyeY - h * 1.3) p.z = Math.min(p.z, centre.z - radii.z * .15)
        out.subVectors(p, centre).normalize()
      }
    }
  }
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.Float32BufferAttribute(position, 3))
  geometry.setAttribute('normal', new T.Float32BufferAttribute(normal, 3))
  geometry.setAttribute('color', new T.Float32BufferAttribute(color, 3))
  geometry.setIndex(index)
  // A dark layer under the strands so no skin shows through at the roots.
  const cap = []
  for (const point of s.triangles) {
    corner(a, point)
    normalAt.fromArray(m.normals, point[0] * 3).lerp(other.fromArray(m.normals, point[1] * 3), point[2]).applyQuaternion(back)
    a.addScaledVector(normalAt, .0012)
    cap.push(a.x, a.y, a.z)
  }
  const under = new T.BufferGeometry()
  under.setAttribute('position', new T.Float32BufferAttribute(cap, 3))
  under.computeVertexNormals()
  return {geometry, under, head: s.head}
}

export function taraHair(body) {
  const material = new T.MeshStandardMaterial({name: 'Tara hair', vertexColors: true, side: T.DoubleSide, roughness: .55})
  const base = new T.MeshStandardMaterial({name: 'Tara hair roots', roughness: .7})
  const group = new T.Group(), carried = new T.Group()
  group.name = 'Hair'
  const mesh = new T.Mesh(undefined, material), cap = new T.Mesh(undefined, base)
  for (const item of [mesh, cap]) item.frustumCulled = false
  carried.add(cap, mesh)
  group.add(carried)
  let built = '', grown = null
  const restHead = new T.Vector3()
  function update(m, look) {
    const style = taraHairStyles[look.taraHair]
    group.visible = !!style && look.showHair !== false && look.shade !== 'wire'
    if (!group.visible) return
    const scale = (look.taraHairLength ?? 100) / 100
    // A change of head shape moves these points; a pose does not.
    let mark = ''
    for (let v = 0; v < body.eyes.length; v++) for (let k = 0; k < 3; k++) mark += m.restPositions[body.eyes[v][0] * 3 + k].toFixed(4) + ','
    mark += m.height?.toFixed?.(4)
    const key = `${look.taraHair}|${scale}|${mark}`
    if (key !== built) {
      grown?.geometry.dispose(); grown?.under.dispose()
      grown = grow(body, m, style, style.length * scale)
      mesh.geometry = grown.geometry
      cap.geometry = grown.under
      restHead.fromArray(m.restJoints, grown.head * 3)
      built = key
    }
    material.color.set(look.hairColor)
    base.color.set(look.hairColor).multiplyScalar(.55)
    follow(m)
  }
  // Carries the built hair with the head of a new pose.
  function follow(m) {
    if (!grown) return
    // p' = joint + turn * (p - restJoint)
    carried.quaternion.fromArray(m.rotations, grown.head * 4)
    carried.position.copy(restHead).applyQuaternion(carried.quaternion).negate()
    carried.position.x += m.joints[grown.head * 3]
    carried.position.y += m.joints[grown.head * 3 + 1]
    carried.position.z += m.joints[grown.head * 3 + 2]
  }
  return {group, update, follow, dispose() { grown?.geometry.dispose(); grown?.under.dispose(); material.dispose(); base.dispose() }}
}
