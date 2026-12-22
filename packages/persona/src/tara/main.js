import * as THREE from 'three'
import {OrbitControls} from 'three/addons/controls/OrbitControls.js'
import {loadBody, amounts} from './body.js'

const $ = id => document.getElementById(id)
const renderer = new THREE.WebGLRenderer({canvas: $('view'), antialias: true})
renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
const scene = new THREE.Scene()
scene.background = new THREE.Color(0x17181b)
const camera = new THREE.PerspectiveCamera(30, 1, 0.05, 50)
camera.position.set(0, 1.1, 5)
const controls = new OrbitControls(camera, renderer.domElement)
controls.target.set(0, 0.95, 0)
scene.add(new THREE.HemisphereLight(0xffffff, 0x30303a, 1.6), new THREE.GridHelper(4, 16, 0x3a3b40, 0x26272b))
const sun = new THREE.DirectionalLight(0xffffff, 1.6)
sun.position.set(1.5, 3, 2.5)
scene.add(sun)

const body = await loadBody().catch(error => { $('status').textContent = error.message; throw error })
const skeleton = new THREE.SkeletonHelper(body.mesh)
skeleton.visible = false
skeleton.material.depthTest = false
scene.add(body.mesh, skeleton)

const defaults = {gender: 0, age: 0, muscle: 0.5, weight: 0.5, height: 0.5, proportions: 0.5, african: 1 / 3, asian: 1 / 3, caucasian: 1 / 3}
const values = {...defaults, details: {}}
const sliders = []
let pending = false
const reshape = () => {
  if (pending) return
  pending = true
  requestAnimationFrame(() => {
    pending = false
    const tall = body.shape(amounts(body.spec, values))
    $('status').textContent = `${Math.round(tall * 100)} cm`
  })
}

function slider(parent, label, min, max, value, change) {
  const row = document.createElement('label')
  row.textContent = label
  const input = Object.assign(document.createElement('input'), {type: 'range', min, max, step: 0.01, value})
  input.addEventListener('input', () => change(Number(input.value)))
  row.append(input)
  parent.append(row)
  return input
}
const section = (title, open) => {
  const box = Object.assign(document.createElement('details'), {open})
  box.append(Object.assign(document.createElement('summary'), {textContent: title}))
  $('panel').append(box)
  return box
}

const broad = section('Body', true)
const labels = {gender: 'Female to male', age: 'Young to old', muscle: 'Muscle', weight: 'Weight', height: 'Height',
  proportions: 'Proportions', african: 'African', asian: 'Asian', caucasian: 'Caucasian'}
for (const [key, label] of Object.entries(labels))
  sliders.push([slider(broad, label, 0, 1, defaults[key], v => { values[key] = v; reshape() }), defaults[key]])

// Pose: turn one joint at a time, or take a preset. Angles are in degrees around the body's own axes.
const pose = section('Pose', false)
const angles = {}
const named = new Map(body.spec.bones.map((b, i) => [b.name, body.bones[i]]))
const apply = () => {
  for (const [name, bone] of named) {
    const [x, y, z] = angles[name] ?? [0, 0, 0]
    bone.rotation.set(THREE.MathUtils.degToRad(x), THREE.MathUtils.degToRad(y), THREE.MathUtils.degToRad(z))
  }
}
const presets = {
  Rest: {},
  'Arms down': {'upperarm01.L': [0, 0, -35], 'upperarm01.R': [0, 0, 35]},
  Wave: {'upperarm01.R': [0, 0, -40], 'lowerarm01.R': [0, 0, -70], head: [0, 0, 8]},
  Step: {'upperleg01.L': [-30, 0, 0], 'lowerleg01.L': [30, 0, 0], 'upperleg01.R': [18, 0, 0], 'upperarm01.L': [20, 0, -35], 'upperarm01.R': [-20, 0, 35]},
}
for (const [name, preset] of Object.entries(presets)) {
  const button = Object.assign(document.createElement('button'), {textContent: name})
  button.onclick = () => { for (const key in angles) delete angles[key]; Object.assign(angles, structuredClone(preset)); apply(); showJoint() }
  pose.append(button)
}
const pick = document.createElement('select')
pick.setAttribute('aria-label', 'Joint')
for (const b of body.spec.bones) pick.append(new Option(b.name, b.name))
pick.value = 'upperarm01.L'
pose.append(pick)
const turns = ['Turn X', 'Turn Y', 'Turn Z'].map((label, axis) => slider(pose, label, -180, 180, 0, v => {
  (angles[pick.value] ??= [0, 0, 0])[axis] = v
  apply()
}))
const showJoint = () => turns.forEach((input, axis) => { input.value = angles[pick.value]?.[axis] ?? 0 })
pick.onchange = showJoint
const bonesRow = document.createElement('label')
const show = Object.assign(document.createElement('input'), {type: 'checkbox'})
show.onchange = () => { skeleton.visible = show.checked }
bonesRow.append(show, ' Show skeleton')
pose.append(bonesRow)

const groups = new Map()
body.spec.details.forEach((detail, i) => {
  if (!groups.has(detail.group)) groups.set(detail.group, section(detail.group, false))
  const input = slider(groups.get(detail.group), detail.name.replaceAll('-', ' '), -1, 1, 0, v => { values.details[i] = v; reshape() })
  sliders.push([input, 0])
})

$('reset').onclick = () => {
  Object.assign(values, defaults, {details: {}})
  for (const [input, value] of sliders) input.value = value
  for (const key in angles) delete angles[key]
  apply(); showJoint(); reshape()
}

const resize = () => {
  const {clientWidth: width, clientHeight: height} = renderer.domElement
  renderer.setSize(width, height, false)
  camera.aspect = width / height
  camera.updateProjectionMatrix()
}
new ResizeObserver(resize).observe(renderer.domElement)
reshape()
renderer.setAnimationLoop(() => { controls.update(); renderer.render(scene, camera) })
window.taraBody = {body, values, reshape, camera, controls}
