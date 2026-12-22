const LIMIT = 2 ** 48

const fail = message => { throw new Error(message) }

// Admissible rotations per parent, derived only from data both sides share
function plan(parents, baseIndex, headCount) {
  const isHead = p => baseIndex[p.center] < headCount
  const split = parents.findIndex(p => isHead(p) !== isHead(parents[0]))
  if (split < 0) fail('empty region')
  if (parents.slice(split).some(p => isHead(p) === isHead(parents[0]))) fail('regions are not consecutive')
  const seen = new Set()
  const choices = []
  for (const region of [parents.slice(0, split), parents.slice(split)]) {
    const welded = region.map(p => p.mids.map(mid => baseIndex[mid]))
    const fresh = [...new Set(welded.flat())].filter(id => !seen.has(id))
    if (!fresh.length || !fresh.every(Number.isInteger)) fail('unknown order')
    const lo = fresh.reduce((a, b) => Math.min(a, b))
    const hi = fresh.reduce((a, b) => Math.max(a, b))
    if (hi - lo + 1 !== fresh.length) fail('unknown order')
    const step = id => id === hi ? lo : id + 1
    let next
    for (const ids of welded) {
      const unseen = rotation => {
        const rotated = ids.map((_, k) => ids[(rotation + k) % ids.length])
        return [...new Set(rotated)].filter(id => !seen.has(id))
      }
      const added = unseen(0)
      if (next === undefined && added.length) next = Math.min(...added)
      const admissible = rotation => {
        let expected = next
        for (const id of unseen(rotation)) {
          if (id !== expected) return false
          expected = step(expected)
        }
        return true
      }
      const options = ids.map((_, rotation) => rotation).filter(admissible)
      if (!options.length) fail('inconsistent order')
      choices.push(options)
      for (const id of added) {
        seen.add(id)
        next = step(next)
      }
    }
  }
  return choices
}

// Split radices into groups whose product stays within LIMIT
function chunk(radices) {
  const groups = []
  let product = LIMIT
  for (const radix of radices) {
    if (product * radix > LIMIT) {
      groups.push([])
      product = 1
    }
    groups.at(-1).push(radix)
    product *= radix
  }
  return groups
}

function byteCount(product) {
  let count = 0
  for (let capacity = 1; capacity < product; capacity *= 256) count++
  return count
}

const radicesOf = choices => choices.map(c => c.length).filter(n => n > 1)

export function encodeOrder(parents, baseIndex, headCount, starts) {
  const choices = plan(parents, baseIndex, headCount)
  if (starts.length !== parents.length) fail('invalid starts')
  const ranks = choices.map((options, i) => options.indexOf(starts[i]))
  if (ranks.includes(-1)) fail('invalid starts')
  const digits = ranks.filter((_, i) => choices[i].length > 1)
  const bytes = []
  let at = 0
  for (const group of chunk(radicesOf(choices))) {
    let value = 0
    let product = 1
    for (const radix of group) {
      value += digits[at++] * product
      product *= radix
    }
    for (let n = byteCount(product); n > 0; n--) {
      bytes.push(value % 256)
      value = Math.floor(value / 256)
    }
  }
  return Uint8Array.from(bytes)
}

export function decodeOrder(parents, baseIndex, headCount, bytes) {
  const choices = plan(parents, baseIndex, headCount)
  const digits = []
  let at = 0
  for (const group of chunk(radicesOf(choices))) {
    const product = group.reduce((a, radix) => a * radix, 1)
    const size = byteCount(product)
    if (at + size > bytes.length) fail('truncated')
    let value = 0
    for (let k = size - 1; k >= 0; k--) value = value * 256 + bytes[at + k]
    at += size
    if (value >= product) fail('out of range')
    for (const radix of group) {
      digits.push(value % radix)
      value = Math.floor(value / radix)
    }
  }
  if (at !== bytes.length) fail('overlong')
  let used = 0
  return Uint8Array.from(choices, options => options[options.length > 1 ? digits[used++] : 0])
}
