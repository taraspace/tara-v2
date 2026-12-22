// Builds the Tara body from MakeHuman's CC0 asset files (mesh, rig, weights, targets). No MakeHuman code is used.
// node convert.mjs <makehuman/data folder> <output folder>    The app serves public/tara-body; write there to update it.
import {readFileSync, readdirSync, writeFileSync, mkdirSync, existsSync} from 'node:fs'
import {join} from 'node:path'

const [source, out] = process.argv.slice(2)
if (!source || !out) throw Error('Usage: node convert.mjs <makehuman data folder> <output folder>')
const text = file => readFileSync(join(source, file), 'utf8')
const json = file => JSON.parse(text(file))
const chunks = []
let size = 0
const put = array => {
  const at = size, bytes = Buffer.from(array.buffer, array.byteOffset, array.byteLength)
  const pad = (4 - (bytes.length % 4)) % 4
  chunks.push(bytes, Buffer.alloc(pad)); size += bytes.length + pad
  return [at, array.length]
}

const positions = [], triangles = []
// The eyeballs are helper meshes: kept as point lists, the editor draws its own spheres there.
const eyes = {'helper-l-eye': new Set(), 'helper-r-eye': new Set()}
let group = ''
for (const line of text('3dobjs/base.obj').split('\n')) {
  const [kind, ...rest] = line.trim().split(/\s+/)
  if (kind === 'v') positions.push(...rest.map(Number))
  else if (kind === 'g') group = rest[0]
  else if (kind === 'f' && eyes[group]) for (const c of rest) eyes[group].add(parseInt(c, 10) - 1)
  else if (kind === 'f' && group === 'body') {
    const corners = rest.map(c => parseInt(c, 10) - 1)
    for (let i = 2; i < corners.length; i++) triangles.push(corners[0], corners[i - 1], corners[i])
  }
}
const count = positions.length / 3

const rig = json('rigs/default.mhskel')
const order = [], seen = new Set()
const visit = name => {
  if (seen.has(name)) return
  seen.add(name)
  if (rig.bones[name].parent) visit(rig.bones[name].parent)
  order.push(name)
}
Object.keys(rig.bones).forEach(visit)
const bones = order.map(name => ({name, parent: rig.bones[name].parent ? order.indexOf(rig.bones[name].parent) : -1,
  head: rig.joints[rig.bones[name].head], tail: rig.joints[rig.bones[name].tail]}))

const influences = Array.from({length: count}, () => [])
for (const [name, list] of Object.entries(json('rigs/default_weights.mhw').weights))
  for (const [vertex, weight] of list) if (order.includes(name)) influences[vertex].push([order.indexOf(name), weight])
const joints = new Uint16Array(count * 4), weights = new Float32Array(count * 4)
influences.forEach((list, vertex) => {
  const best = list.sort((a, b) => b[1] - a[1]).slice(0, 4)
  const total = best.reduce((sum, [, w]) => sum + w, 0)
  if (!total) { weights[vertex * 4] = 1; return }
  best.forEach(([bone, w], i) => { joints[vertex * 4 + i] = bone; weights[vertex * 4 + i] = w / total })
})

const targets = {}
const add = (key, file) => {
  if (targets[key] || !existsSync(join(source, file))) return Boolean(targets[key])
  const index = [], delta = []
  for (const line of text(file).split('\n')) {
    if (!line || line[0] === '#') continue
    const [vertex, x, y, z] = line.trim().split(/\s+/).map(Number)
    if (vertex < count) { index.push(vertex); delta.push(x, y, z) }
  }
  targets[key] = {index: put(Uint32Array.from(index)), delta: put(Float32Array.from(delta))}
  return true
}

// The broad sliders: each file is the product of the factors in its name. Adults only.
const macros = []
const macro = (file, factors) => { if (add(file, file)) macros.push({target: file, factors}) }
for (const gender of ['female', 'male']) for (const age of ['young', 'old']) {
  for (const race of ['african', 'asian', 'caucasian']) macro(`targets/macrodetails/${race}-${gender}-${age}.target`, [race, gender, age])
  for (const muscle of ['minmuscle', 'averagemuscle', 'maxmuscle']) for (const weight of ['minweight', 'averageweight', 'maxweight']) {
    const base = [gender, age, muscle, weight], name = base.join('-')
    macro(`targets/macrodetails/universal-${name}.target`, base)
    for (const height of ['minheight', 'maxheight']) macro(`targets/macrodetails/height/${name}-${height}.target`, [...base, height])
    for (const shape of ['idealproportions', 'uncommonproportions']) macro(`targets/macrodetails/proportions/${name}-${shape}.target`, [...base, shape])
  }
}

// The fine sliders: every decrease/increase style pair in the body folders.
const pairs = [['decr', 'incr'], ['down', 'up'], ['in', 'out'], ['backward', 'forward'], ['concave', 'convex'], ['compress', 'uncompress']]
const details = []
for (const folder of readdirSync(join(source, 'targets'), {withFileTypes: true})) {
  if (!folder.isDirectory() || ['macrodetails', 'expression', 'asym'].includes(folder.name)) continue
  const files = new Set(readdirSync(join(source, 'targets', folder.name)))
  for (const file of files) for (const [low, high] of pairs) {
    if (!file.endsWith(`-${low}.target`)) continue
    const stem = file.slice(0, -`-${low}.target`.length), other = `${stem}-${high}.target`
    if (!files.has(other)) continue
    const a = `targets/${folder.name}/${file}`, b = `targets/${folder.name}/${other}`
    add(a, a); add(b, b)
    // A left side drives its right side too.
    const mirror = stem.startsWith('l-') ? 'r-' + stem.slice(2) : null
    if (stem.startsWith('r-') && files.has(file.replace(/^r-/, 'l-'))) continue
    const low2 = mirror && `targets/${folder.name}/${mirror}-${low}.target`, high2 = mirror && `targets/${folder.name}/${mirror}-${high}.target`
    const sides = mirror && add(low2, low2) && add(high2, high2)
    details.push({group: folder.name, name: stem.replace(/^l-/, ''), low: sides ? [a, low2] : [a], high: sides ? [b, high2] : [b]})
  }
}

// Expression units (open mouth, closed eye...): one file for each heritage, blended like the body.
const expressions = []
const races = ['african', 'asian', 'caucasian']
for (const file of readdirSync(join(source, 'targets/expression/units/caucasian'))) {
  if (!file.endsWith('.target')) continue
  const keys = Object.fromEntries(races.map(race => [race, `targets/expression/units/${race}/${file}`]))
  if (races.every(race => add(keys[race], keys[race]))) expressions.push({name: file.slice(0, -'.target'.length), keys})
}

mkdirSync(out, {recursive: true})
const spec = {eyes: Object.values(eyes).map(set => [...set]), vertexCount: count, bones, positions: put(Float32Array.from(positions)), triangles: put(Uint32Array.from(triangles)),
  joints: put(joints), weights: put(weights), targets, macros, details, expressions}
writeFileSync(join(out, 'body.json'), JSON.stringify(spec))
writeFileSync(join(out, 'body.bin'), Buffer.concat(chunks))
console.log(`${count} vertices, ${triangles.length / 3} triangles, ${bones.length} bones, ${macros.length} broad and ${details.length} fine slider and ${expressions.length} expression entries, ${(size / 1e6).toFixed(1)} MB`)
