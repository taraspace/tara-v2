// Tara's eyeballs: two painted spheres placed on MakeHuman's eye points, so they follow shape and pose.
import * as T from 'three'

// Angles from the line of sight, in degrees.
const PUPIL = 9, IRIS = 27, RIM = 31

function eyeball() {
  const geometry = new T.SphereGeometry(1, 48, 96).rotateX(Math.PI / 2)
  const position = geometry.getAttribute('position'), colors = new Float32Array(position.count * 3)
  const white = new T.Color('#d9d4ce'), rim = new T.Color('#241a15'), iris = new T.Color('#5a3a24'), pupil = new T.Color('#0a0807')
  for (let i = 0; i < position.count; i++) {
    const angle = T.MathUtils.radToDeg(Math.acos(T.MathUtils.clamp(position.getZ(i), -1, 1)))
    ;(angle < PUPIL ? pupil : angle < IRIS ? iris : angle < RIM ? rim : white).toArray(colors, i * 3)
  }
  geometry.setAttribute('color', new T.BufferAttribute(colors, 3))
  return geometry
}

export function taraEyes(body) {
  const geometry = eyeball()
  const material = new T.MeshStandardMaterial({name: 'Tara eyes', vertexColors: true, roughness: 0.18})
  const meshes = body.eyes.map(() => new T.Mesh(geometry, material))
  const group = new T.Group()
  group.name = 'Eyes'
  group.add(...meshes)
  // The bone that carries each eye gives it its gaze.
  const bones = body.eyes.map(points => body.skinIndices[points[0] * 4])
  const centre = new T.Vector3(), point = new T.Vector3()
  function update(m) {
    body.eyes.forEach((points, side) => {
      centre.set(0, 0, 0)
      for (const v of points) centre.add(point.fromArray(m.positions, v * 3))
      centre.divideScalar(points.length)
      let radius = 0
      for (const v of points) radius += centre.distanceTo(point.fromArray(m.positions, v * 3))
      const mesh = meshes[side]
      mesh.position.copy(centre)
      mesh.scale.setScalar(radius / points.length)
      mesh.quaternion.fromArray(m.rotations, bones[side] * 4)
    })
  }
  return {group, update, dispose() { geometry.dispose(); material.dispose() }}
}
