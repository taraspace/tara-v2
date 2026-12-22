// The Tara body as an editor engine: the same shape of object as ../body/index.js, so the studio draws,
// poses and saves it with its own tools. Shape comes from ./body.js; posing is done here on the CPU.
import * as THREE from 'three';
import { loadBody, amounts } from './body.js';
import { taraPoses } from './joints.js';
import { presets, aimAt } from './poses.js';

// Slider ids are prefixed so they never meet `height` (the figure's height in cm) in the values.
const MACROS = [
  ['gender', 'Gender (female – male)', 0], ['age', 'Age (young – old)', 0], ['muscle', 'Muscle', 50],
  ['weight', 'Weight', 50], ['height', 'Height', 50], ['proportions', 'Proportions', 50],
  ['african', 'African', 33], ['asian', 'Asian', 33], ['caucasian', 'Caucasian', 33],
];
const GLOBAL = new Set(['gender', 'age', 'muscle', 'weight', 'height', 'proportions']);

const title = text => text.replace(/[-_]+/g, ' ').replace(/^./, c => c.toUpperCase());
// A few sliders share a name and differ only in direction (head trans up, forward, out).
const way = key => key.slice(key.lastIndexOf('-') + 1, -'.target'.length);

export async function loadTaraEngine() {
  const body = await loadBody(`${import.meta.env.BASE_URL}tara-body/`);
  const { spec, mesh, bones } = body;
  const geometry = mesh.geometry;
  const vertexCount = geometry.getAttribute('position').count;
  const triangles = Uint32Array.from(geometry.index.array);
  const skinIndices = geometry.getAttribute('skinIndex').array;
  const skinWeights = geometry.getAttribute('skinWeight').array;
  const jointNames = spec.bones.map(b => b.name);
  const parents = spec.bones.map(b => b.parent); // already indexes, -1 for the root
  const jointCount = jointNames.length;
  // Parents before children, whatever order the file has.
  const order = [];
  const seen = new Set();
  const visit = i => { if (seen.has(i)) return; if (parents[i] >= 0) visit(parents[i]); seen.add(i); order.push(i); };
  for (let i = 0; i < jointCount; i++) visit(i);

  const shared = d => spec.details.filter(o => o.group === d.group && o.name === d.name).length > 1;
  const label = d => shared(d) ? `${title(d.name)} (${way(d.high[0])})` : title(d.name);
  const controls = [
    ...MACROS.map(([id, label, start]) => ({ id: `m_${id}`, label, group: GLOBAL.has(id) ? 'Global' : 'Heritage', min: 0, max: 100, step: 1, default: start })),
    ...spec.details.map((d, i) => ({ id: `d_${i}`, label: label(d), group: title(d.group), min: -100, max: 100, step: 1, default: 0 })).filter((c, i) => !/genital/i.test(spec.details[i].group)),
  ];
  for (const unit of spec.expressions ?? []) controls.push({ id: `e_${unit.name}`, label: title(unit.name), group: 'Expression', min: 0, max: 100, step: 1, default: 0 });
  const defaults = Object.fromEntries(controls.map(c => [c.id, c.default]));
  defaults.height = 0;
  defaults.frame = 0;

  let shapedFor = null;
  let rest = null; // { positions, joints } in metres, floor at 0
  const shape = values => {
    const key = controls.map(c => values[c.id] ?? c.default).join();
    if (key === shapedFor) return;
    const read = id => (values[`m_${id}`] ?? defaults[`m_${id}`]) / 100;
    body.shape(amounts(spec, {
      ...Object.fromEntries(MACROS.map(([id]) => [id, read(id)])),
      african: read('african') || 1e-6, asian: read('asian') || 1e-6, caucasian: read('caucasian') || 1e-6,
      details: spec.details.map((_, i) => (values[`d_${i}`] ?? 0) / 100),
      expressions: Object.fromEntries((spec.expressions ?? []).map(u => [u.name, (values[`e_${u.name}`] ?? 0) / 100])),
    }));
    mesh.updateMatrixWorld(true);
    const joints = new Float32Array(jointCount * 3);
    const point = new THREE.Vector3();
    bones.forEach((bone, i) => bone.getWorldPosition(point).toArray(joints, i * 3));
    const positions = Float32Array.from(geometry.getAttribute('position').array);
    let top = 0;
    for (const v of triangles) top = Math.max(top, positions[v * 3 + 1]);
    rest = { positions, joints, height: top * 100 };
    shapedFor = key;
  };

  const euler = new THREE.Euler();
  const local = new THREE.Quaternion();
  const world = Array.from({ length: jointCount }, () => new THREE.Quaternion());
  const offset = new THREE.Vector3();

  const normalsFor = positions => {
    const normals = new Float32Array(vertexCount * 3);
    for (let t = 0; t < triangles.length; t += 3) {
      const a = triangles[t] * 3, b = triangles[t + 1] * 3, c = triangles[t + 2] * 3;
      const ux = positions[b] - positions[a], uy = positions[b + 1] - positions[a + 1], uz = positions[b + 2] - positions[a + 2];
      const vx = positions[c] - positions[a], vy = positions[c + 1] - positions[a + 1], vz = positions[c + 2] - positions[a + 2];
      const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
      for (const i of [a, b, c]) { normals[i] += x; normals[i + 1] += y; normals[i + 2] += z; }
    }
    for (let i = 0; i < normals.length; i += 3) {
      const length = Math.hypot(normals[i], normals[i + 1], normals[i + 2]) || 1;
      normals[i] /= length; normals[i + 1] /= length; normals[i + 2] /= length;
    }
    return normals;
  };

  const index = Object.fromEntries(jointNames.map((name, i) => [name, i]));
  const from3 = new THREE.Vector3(), to3 = new THREE.Vector3(), inverse = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  // The bone's local rotation in one preset, given where its parent ended up.
  const presetLocal = (preset, i, out) => {
    const name = jointNames[i], aim = preset.aim?.[name], turn = preset.turn?.[name], yaw = preset.flat?.[name];
    if (yaw !== undefined) {
      const p = parents[i];
      out.setFromAxisAngle(up, THREE.MathUtils.degToRad(yaw));
      return p >= 0 ? out.premultiply(inverse.copy(world[p]).invert()) : out;
    }
    if (aim) {
      const child = index[aimAt[name]], p = parents[i];
      from3.fromArray(rest.joints, child * 3).sub(to3.fromArray(rest.joints, i * 3)).normalize();
      to3.fromArray(aim).normalize();
      if (p >= 0) to3.applyQuaternion(inverse.copy(world[p]).invert());
      return out.setFromUnitVectors(from3, to3);
    }
    if (turn) return out.setFromEuler(euler.set(...turn.map(THREE.MathUtils.degToRad), 'ZYX'));
    return out.identity();
  };
  const blended = new THREE.Quaternion(), identity = new THREE.Quaternion();

  // pose: a preset id. angles: extra degrees per bone, over the preset. translations: metres per bone.
  // mix: { to, t } blends towards a second preset, for animation.
  const evaluate = (values, pose = 'rest', { angles = {}, translations = {}, amount = 1, mix = null } = {}) => {
    shape(values);
    const preset = presets[pose] ?? {};
    const next = mix && presets[mix.to];
    const joints = new Float32Array(jointCount * 3);
    const rotations = new Float32Array(jointCount * 4);
    const poseEuler = new Float32Array(jointCount * 3);
    for (const i of order) {
      const name = jointNames[i], p = parents[i];
      presetLocal(preset, i, local);
      if (next) local.slerp(presetLocal(next, i, blended), mix.t);
      if (amount !== 1) local.slerp(identity, 1 - amount);
      euler.setFromQuaternion(local, 'ZYX');
      // Angles are offsets added to the preset, as in the other engines.
      const extra = angles[name];
      poseEuler.set([euler.x, euler.y, euler.z].map((v, k) => v + (Array.isArray(extra) ? THREE.MathUtils.degToRad(extra[k]) : 0)), i * 3);
      local.setFromEuler(euler.set(poseEuler[i * 3], poseEuler[i * 3 + 1], poseEuler[i * 3 + 2], 'ZYX'));
      offset.fromArray(rest.joints, i * 3);
      if (p >= 0) {
        world[i].multiplyQuaternions(world[p], local);
        offset.x -= rest.joints[p * 3]; offset.y -= rest.joints[p * 3 + 1]; offset.z -= rest.joints[p * 3 + 2];
        offset.applyQuaternion(world[p]);
        offset.x += joints[p * 3]; offset.y += joints[p * 3 + 1]; offset.z += joints[p * 3 + 2];
      } else world[i].copy(local);
      const move = translations[name];
      if (move) { offset.x += move[0]; offset.y += move[1]; offset.z += move[2]; }
      offset.toArray(joints, i * 3);
      world[i].toArray(rotations, i * 4);
    }

    const positions = new Float32Array(vertexCount * 3);
    const from = rest.positions;
    for (let v = 0; v < vertexCount; v++) {
      let x = 0, y = 0, z = 0, total = 0;
      for (let k = 0; k < 4; k++) {
        const w = skinWeights[v * 4 + k];
        if (!w) continue;
        const j = skinIndices[v * 4 + k];
        offset.set(from[v * 3] - rest.joints[j * 3], from[v * 3 + 1] - rest.joints[j * 3 + 1], from[v * 3 + 2] - rest.joints[j * 3 + 2]).applyQuaternion(world[j]);
        x += w * (offset.x + joints[j * 3]); y += w * (offset.y + joints[j * 3 + 1]); z += w * (offset.z + joints[j * 3 + 2]);
        total += w;
      }
      if (total) { positions[v * 3] = x / total; positions[v * 3 + 1] = y / total; positions[v * 3 + 2] = z / total; }
      else positions.set(from.subarray(v * 3, v * 3 + 3), v * 3);
    }

    // Keep the lowest point on the floor, as the other engines do.
    let floor = Infinity;
    for (const v of triangles) floor = Math.min(floor, positions[v * 3 + 1]);
    for (const a of [positions, joints]) for (let i = 1; i < a.length; i += 3) a[i] -= floor;

    const restRotations = new Float32Array(jointCount * 4);
    for (let i = 0; i < jointCount; i++) restRotations[i * 4 + 3] = 1;
    return {
      positions, normals: normalsFor(positions), restPositions: from.slice(), joints, rotations, poseEuler,
      restJoints: rest.joints.slice(), restRotations, scales: new Float32Array(jointCount).fill(1), restScales: new Float32Array(jointCount).fill(1),
      height: rest.height,
    };
  };

  const { positions: anchor, joints: anchorJoints } = evaluate(defaults);

  // Named vertex sets by the bone that carries most of each vertex.
  const main = new Int32Array(vertexCount);
  for (let v = 0; v < vertexCount; v++) {
    let best = 0;
    for (let k = 1; k < 4; k++) if (skinWeights[v * 4 + k] > skinWeights[v * 4 + best]) best = k;
    main[v] = skinIndices[v * 4 + best];
  }
  const region = pattern => {
    const set = new Uint8Array(vertexCount);
    for (let v = 0; v < vertexCount; v++) set[v] = pattern.test(jointNames[main[v]]) ? 1 : 0;
    return set;
  };

  return {
    engine: 'tara', eyes: spec.eyes ?? [], vertexCount, triangles, indices: triangles, baseIndex: Uint32Array.from({ length: vertexCount }, (_, i) => i),
    anchor, anchorJoints, uv: new Float32Array(vertexCount * 2), skinIndices, skinWeights, jointNames, parents,
    parameterNames: controls.map(c => c.id), limits: controls.map(c => [c.min, c.max]), rigControls: [],
    regions: { bicep: region(/^upperarm/), elbow: region(/^lowerarm01/), forearm: region(/^lowerarm02/), wrist: region(/^wrist/), hand: region(/^(finger|metacarpal)/) },
    landmarks: {}, controls, defaults, presets: {}, poses: taraPoses, evaluate,
  };
}
