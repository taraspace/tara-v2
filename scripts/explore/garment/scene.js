import data from "./dress.data.js";
const heat = false; // true: colours by stretch
const raw = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0)).buffer;
export default ({ THREE, scene, camera, seconds }) => {
  scene.background = new THREE.Color("#e9e4dc");
  scene.add(new THREE.HemisphereLight("#ffffff", "#b9a996", 1.3));
  const sun = new THREE.DirectionalLight("#fff4e4", 2.6); sun.position.set(1.4, 3, 2.4); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -1.3, right: 1.3, top: 2, bottom: -1.3 }); sun.shadow.normalBias = .01; scene.add(sun);
  const floor = new THREE.Mesh(new THREE.CircleGeometry(6, 64), new THREE.MeshStandardMaterial({ color: "#e9e4dc", roughness: 1 })); floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; scene.add(floor);
  const bg = new THREE.BufferGeometry(); bg.setAttribute("position", new THREE.BufferAttribute(new Float32Array(raw(data.bv)), 3)); bg.setIndex(new THREE.BufferAttribute(new Uint32Array(raw(data.bi)), 1)); bg.computeVertexNormals();
  const man = new THREE.Mesh(bg, new THREE.MeshStandardMaterial({ color: "#c9b8a6", roughness: .75 })); man.castShadow = man.receiveShadow = true;
  const all = new Float32Array(raw(data.frames)), weld = new Int32Array(raw(data.weld)), strain = new Float32Array(raw(data.strain)), n = data.n;
  const g = new THREE.BufferGeometry(), p = new Float32Array(n * 3), c = new Float32Array(n * 3), k = new THREE.Color();
  for (let i = 0; i < n; i++) { const s = Math.max(0, Math.min(1, strain[i] / .12)); heat ? k.setHSL(.6 * (1 - s), .75, .5) : k.set(i < data.front ? "#e0705a" : "#d8664f"); c.set([k.r, k.g, k.b], i * 3); }
  g.setAttribute("position", new THREE.BufferAttribute(p, 3)); g.setAttribute("color", new THREE.BufferAttribute(c, 3)); g.setIndex(new THREE.BufferAttribute(new Uint32Array(raw(data.tris)), 1));
  const cloth = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .8, side: THREE.DoubleSide })); cloth.castShadow = cloth.receiveShadow = true; cloth.frustumCulled = false;
  const turn = new THREE.Group(); turn.add(man, cloth); scene.add(turn); camera.fov = 30; camera.updateProjectionMatrix();
  return (t) => {
    const at = Math.max(0, Math.min(data.total - 1, (t - .8) * 24)), a = Math.floor(at), b = Math.min(data.total - 1, a + 1), u = at - a;
    for (let i = 0; i < n * 3; i++) p[i] = all[a * n * 3 + i] * (1 - u) + all[b * n * 3 + i] * u;
    g.attributes.position.needsUpdate = true; g.computeVertexNormals();
    const N = g.attributes.normal; if (t > 2.3) for (let i = 0; i < n; i++) { const w = weld[i]; if (w !== i) { const v = [0, 1, 2].map((q) => N.array[i * 3 + q] + N.array[w * 3 + q]), l = Math.hypot(...v) || 1; v.forEach((x, q) => { N.array[i * 3 + q] = N.array[w * 3 + q] = x / l; }); } }
    turn.rotation.y = -.5 + .35 * t / seconds + (t > 5 ? (t - 5) / 3 * Math.PI * 2 : 0);
    camera.position.set(0, 1.15, 3.9); camera.lookAt(0, .88, 0);
  };
};
