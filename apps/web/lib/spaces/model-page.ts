import { THREE_ROOT } from "@tara/ui/artifacts/runner";

/** What the 3D frame and the page say to each other. */
export const MODEL_READY = "tara-model-ready";
export const MODEL_OPEN = "tara-model-open";
export const MODEL_SHOWN = "tara-model-shown";
export const MODEL_FAILED = "tara-model-failed";

/**
 * A page that shows one GLB file, to turn with a finger or the mouse. A model is a file from anywhere, so it is read only in
 * here: load it in an iframe with `sandbox="allow-scripts"` and never `allow-same-origin`, like an artifact. The CSP lets it
 * load the pinned three.js and nothing else, so a model cannot call home for a picture. The page sends the bytes in.
 * A material with `extras.plain` (Tara's garments) carries its fit as vertex colours, and gets a button to show them.
 */
export function modelPage(): string {
  const csp = `default-src 'none'; script-src 'unsafe-inline' ${THREE_ROOT}; style-src 'unsafe-inline'; img-src data: blob:; connect-src data: blob:; form-action 'none'; base-uri 'none'`;
  const imports = JSON.stringify({ imports: { three: `${THREE_ROOT}build/three.module.min.js`, "three/addons/": `${THREE_ROOT}examples/jsm/` } });
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${csp}"><script type="importmap">${imports}</script>
<style>html,body{height:100%;margin:0;overflow:hidden;background:#e9e4dc}canvas{display:block;touch-action:none}
button{position:fixed;left:50%;bottom:14px;transform:translateX(-50%);padding:8px 16px;border:0;border-radius:99px;background:#26221d;color:#fff;font:500 13px system-ui,sans-serif;cursor:pointer}
button:focus-visible{outline:2px solid #26221d;outline-offset:2px}button[hidden]{display:none}</style></head>
<body><button type="button" hidden aria-pressed="false">Show fit</button>
<script type="module">
const say = (type, message) => parent.postMessage({ type, message }, "*");
const fail = (error) => say("${MODEL_FAILED}", String((error && error.message) || error).slice(0, 300));
addEventListener("unhandledrejection", (event) => fail(event.reason));
try {
  const [THREE, { OrbitControls }, { GLTFLoader }, { RoomEnvironment }] = await Promise.all([import("three"), import("three/addons/controls/OrbitControls.js"), import("three/addons/loaders/GLTFLoader.js"), import("three/addons/environments/RoomEnvironment.js")]);
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  document.body.prepend(renderer.domElement);
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(32, 1, 0.01, 100), controls = new OrbitControls(camera, renderer.domElement);
  scene.background = new THREE.Color("#e9e4dc");
  scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.55;
  const sun = new THREE.DirectionalLight("#fff4e4", 1.3);
  scene.add(sun);
  controls.enableDamping = true;
  let playing = null, last = 0;
  const size = () => { renderer.setSize(innerWidth, innerHeight); camera.aspect = innerWidth / Math.max(1, innerHeight); camera.updateProjectionMatrix(); };
  addEventListener("resize", size);
  size();
  const button = document.querySelector("button");
  addEventListener("message", async (event) => {
    if (event.source !== parent || !event.data || event.data.type !== "${MODEL_OPEN}") return;
    try {
      const { scene: model, animations } = await new GLTFLoader().parseAsync(event.data.bytes, "");
      const box = new THREE.Box3().setFromObject(model);
      if (box.isEmpty()) throw new Error("There is nothing to see in this file.");
      const middle = box.getCenter(new THREE.Vector3()), radius = Math.max(box.getSize(new THREE.Vector3()).length() / 2, 1e-6);
      scene.add(model);
      controls.target.copy(middle);
      const far = radius / Math.sin((camera.fov * Math.PI) / 360) / Math.min(1, camera.aspect);
      camera.position.copy(middle).add(new THREE.Vector3(0.45, 0.15, 1).normalize().multiplyScalar(far));
      camera.near = radius / 100; camera.far = far * 20; camera.updateProjectionMatrix();
      controls.minDistance = radius * 0.2; controls.maxDistance = far * 4;
      sun.position.copy(middle).add(new THREE.Vector3(1, 2, 1.6).multiplyScalar(radius)); sun.target.position.copy(middle); scene.add(sun.target);
      const dressed = [];
      model.traverse((part) => { if (part.isMesh && !Array.isArray(part.material) && part.geometry.attributes.color && /^#[0-9a-f]{6}$/i.test(part.material.userData.plain)) dressed.push(part.material); });
      const pictures = dressed.map((cloth) => cloth.map);
      const fit = (on) => { for (const [i, cloth] of dressed.entries()) { cloth.vertexColors = on; cloth.map = on ? null : pictures[i]; cloth.color.set(on ? "#ffffff" : cloth.userData.plain); cloth.needsUpdate = true; } button.textContent = on ? "Show cloth" : "Show fit"; button.setAttribute("aria-pressed", String(on)); };
      if (dressed.length) { fit(false); button.hidden = false; button.onclick = () => fit(!dressed[0].vertexColors); }
      if (animations.length) { playing = new THREE.AnimationMixer(model); playing.clipAction(animations[0]).play(); }
      renderer.setAnimationLoop((now) => { if (playing) playing.update(Math.min(0.1, (now - last) / 1000)); last = now; controls.update(); renderer.render(scene, camera); });
      say("${MODEL_SHOWN}");
    } catch (error) { fail(error); }
  }, { once: true });
  say("${MODEL_READY}");
} catch (error) { fail(error); }
</script></body></html>`;
}
