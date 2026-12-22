import {packFetch} from '../platform/pack-reader.js'
// Humanoit v1. An aligned, compressed set of typed arrays. See scripts/body/pack.py.
const classes = { u8: Uint8Array, i16: Int16Array, u16: Uint16Array, u32: Uint32Array, f32: Float32Array }

function unpack(buffer) {
  const view = new DataView(buffer)
  if (view.getUint32(0) !== 0x464d5231) throw new Error('Invalid Humanoit model header')
  const headerSize = view.getUint32(4, true)
  if (headerSize > 1e6 || headerSize % 4 || headerSize + 8 >= view.byteLength)
    throw new Error('Invalid model table')
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 8, headerSize)))
  if (json.format !== 1) throw new Error('Unsupported Humanoit model version')
  const object = Object.create(null)
  Object.assign(object, {
    source: json.source,
    jointNames: json.jointNames,
    parameterNames: json.parameterNames,
  })
  for (const [name, [kind, offset, count]] of Object.entries(json.arrays)) {
    if (
      !Object.hasOwn(classes, kind) ||
      !Number.isSafeInteger(count) ||
      count < 0 ||
      !Number.isSafeInteger(offset) ||
      offset < 0
    )
      throw new Error('Malformed model table')
    object[name] = new classes[kind](buffer, 8 + headerSize + offset, count)
  }
  if (
    object.base.length !== 73639 * 3 ||
    object.weights.length !== 73639 * 8 ||
    object.indices.length !== 147274 * 3 ||
    object.poseScales.length !== 3000 ||
    object.shapesScales.length !== 117 ||
    object.parents.length !== 127 ||
    object.uv.length !== object.baseIndex.length * 2
  )
    throw new Error('Unexpected MHR topology')
  return object
}

export async function readArchive({ url, onProgress, signal, bytes } = {}) {
  onProgress?.(0)
  let source
  if (bytes) {
    source = new Response(bytes).body
  } else {
    const response = url ? await fetch(url, { signal }) : await packFetch(new URL('body/momentum.fmr', document.baseURI), { signal })
    if (!url && response.status===404) throw Error('This project requires the Momentum Human Rig package. See Settings → Packages.')
    if (!response.ok) throw new Error('Model unavailable (HTTP ' + response.status + ')')
    const total = Number(response.headers.get('Content-Length')) || 42592437
    let seen = 0,
      prior = -1
    source = response.body.pipeThrough(
      new TransformStream({
        transform(chunk, ctrl) {
          seen += chunk.length
          const part = Math.min(90, Math.floor((90 * seen) / total))
          if (part !== prior) {
            onProgress?.(part / 100)
            prior = part
          }
          ctrl.enqueue(chunk)
        },
      })
    )
  }
  // Native decompression also validates the gzip checksum.
  const data = await new Response(source.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
  onProgress?.(0.93)
  return unpack(data)
}
