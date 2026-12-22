export function morph(rest, starts, channels, vectors, knobs, destination = new Float32Array(rest.length)) {
  const F = Math.fround

  for (let i = 0; i + 1 < starts.length; i++) {
    const base = 3 * i
    let x = 0
    let y = 0
    let z = 0

    for (let j = starts[i]; j < starts[i + 1]; j++) {
      const weight = knobs[channels[j]]
      const offset = 3 * j
      x = F(x + F(weight * vectors[offset]))
      y = F(y + F(weight * vectors[offset + 1]))
      z = F(z + F(weight * vectors[offset + 2]))
    }

    destination[base] = rest[base] + x
    destination[base + 1] = rest[base + 1] + y
    destination[base + 2] = rest[base + 2] + z
  }

  return destination
}
