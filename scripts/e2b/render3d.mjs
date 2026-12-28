#!/usr/bin/env node
/**
 * tara-render3d: draws a three.js scene to an MP4 (or one PNG) with no graphics card. In the medium and large sandbox
 * images (`scripts/e2b-templates.ts`); Tara is told how to use it in `services/core/src/guides.rs`.
 *
 *   tara-render3d scene.js out.mp4 [--seconds 5] [--fps 24] [--size 1280x720] [--loop 1] [--draft]
 *   tara-render3d scene.js out.png --at 1.5
 *
 * scene.js: `export default ({ THREE, scene, camera, renderer, width, height, seconds }) => (t) => { ... }`, where the
 * returned function puts everything where it is at second `t`. It may import `three` and `three/addons/...`, and files
 * beside it. Time is the frame's number, never a clock, so the same scene always gives the same video.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { basename, dirname, extname, join, resolve, sep } from "node:path";
import { parseArgs } from "node:util";

const THREE = process.env.TARA_THREE ?? "/opt/tara-render3d/node_modules/three";
const CHROME = process.env.TARA_CHROME ?? "chromium";
/** No frame may take longer: a scene that hangs ends with a message, not with the machine's time. */
const FRAME_MS = 60_000;

function fail(message) {
  console.error(`tara-render3d: ${message}`);
  process.exit(1);
}
function number(name, text, least, most) {
  const value = Number(text);
  if (!Number.isFinite(value) || value < least || value > most) fail(`--${name} must be from ${least} to ${most}`);
  return value;
}

let args;
try {
  args = parseArgs({
    allowPositionals: true,
    options: {
      seconds: { type: "string", default: "5" }, fps: { type: "string", default: "24" }, size: { type: "string", default: "1280x720" },
      loop: { type: "string", default: "1" }, at: { type: "string" }, draft: { type: "boolean", default: false },
    },
  });
} catch (error) {
  fail(error.message);
}
const [sceneFile, outFile] = args.positionals;
if (!sceneFile || !outFile) fail("use: tara-render3d scene.js out.mp4 [--seconds 5] [--fps 24] [--size 1280x720] [--loop 1] [--draft], or out.png --at 1.5");
if (!existsSync(sceneFile)) fail(`${sceneFile} is not there`);
const still = extname(outFile) === ".png";
if (!still && extname(outFile) !== ".mp4") fail("the result must end in .mp4 or .png");
const seconds = number("seconds", args.values.seconds, 0.1, 60);
const fps = Math.round(number("fps", args.values.fps, 1, 60));
const loop = Math.round(number("loop", args.values.loop, 1, 60));
const at = number("at", args.values.at ?? "0", 0, 60);
const size = /^(\d{2,4})x(\d{2,4})$/.exec(args.values.size);
if (!size) fail("--size is width x height, such as 1280x720 or 720x1280");
// H.264 takes even sizes only.
const [width, height] = [size[1], size[2]].map((side) => number("size", side, 64, 1920) & ~1);
const frames = still ? 1 : Math.max(1, Math.round(seconds * fps));

const page = `<!doctype html><meta charset="utf-8"><style>body{margin:0}</style>
<script type="importmap">{"imports":{"three":"/three/build/three.module.js","three/addons/":"/three/examples/jsm/"}}</script>
<script type="module">
const said = (error) => fetch("/failed", { method: "POST", body: String(error?.stack ?? error) });
addEventListener("error", (event) => said(event.error ?? event.message));
addEventListener("unhandledrejection", (event) => said(event.reason));
const warn = console.error;
console.error = (...all) => { warn(...all); fetch("/warned", { method: "POST", body: all.join(" ") }); };
try {
  const THREE = await import("three");
  const make = (await import(${JSON.stringify(`/scene/${encodeURIComponent(basename(sceneFile))}`)})).default;
  if (typeof make !== "function") throw new Error("scene.js must export default a function");
  const [width, height, draft] = ${JSON.stringify([width, height, args.values.draft])};
  const renderer = new THREE.WebGLRenderer({ antialias: !draft, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.setSize(width, height);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = draft ? THREE.BasicShadowMap : THREE.PCFSoftShadowMap;
  document.body.append(renderer.domElement);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 500);
  camera.position.set(0, 2, 8);
  const move = await make({ THREE, scene, camera, renderer, width, height, seconds: ${seconds} });
  const gl = renderer.getContext();
  const pixels = new Uint8Array(width * height * 4);
  for (let frame = 0; frame < ${frames}; frame++) {
    if (typeof move === "function") await move(${still ? at : `frame / ${fps}`});
    renderer.setRenderTarget(null);
    renderer.render(scene, camera);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    const answer = await fetch("/frame", { method: "POST", body: pixels });
    if (!answer.ok) throw new Error("The video could not be written");
  }
  await fetch("/finished", { method: "POST" });
} catch (error) {
  await said(error);
}
</script>`;

const profile = mkdtempSync(join(tmpdir(), "render3d-"));
const roots = { three: resolve(THREE), scene: resolve(dirname(sceneFile)) };
const types = { ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".wasm": "application/wasm", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg" };
// What WebGL reads starts at the bottom row, so it is turned over here.
const ffmpeg = spawn("ffmpeg", [
  "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgba", "-s", `${width}x${height}`, "-r", String(fps), "-i", "-", "-vf", "vflip",
  ...(still ? ["-frames:v", "1", "-update", "1"] : ["-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p", "-movflags", "+faststart"]),
  loop > 1 && !still ? join(profile, "once.mp4") : outFile,
], { stdio: ["pipe", "inherit", "inherit"] });
let chrome, watch, ended = false;
function end(message) {
  if (ended) return;
  ended = true;
  clearTimeout(watch);
  chrome?.kill("SIGKILL");
  if (message) {
    ffmpeg.kill("SIGKILL");
    clean();
    fail(message);
  }
}
function clean() {
  try {
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {}
}
const slow = () => {
  clearTimeout(watch);
  watch = setTimeout(() => end(`no frame in ${FRAME_MS / 1000} seconds: make the scene simpler or smaller`), FRAME_MS);
};
ffmpeg.on("error", (error) => end(`ffmpeg: ${error.message}`));
ffmpeg.stdin.on("error", () => end("ffmpeg stopped early"));

let done = 0, warned = 0;
const began = Date.now();
let first = began;
const server = createServer((request, response) => {
  const path = decodeURIComponent(new URL(request.url, "http://x").pathname);
  if (request.method === "POST") {
    const parts = [];
    request.on("data", (part) => parts.push(part)).on("end", () => {
      const body = Buffer.concat(parts);
      if (path === "/frame") {
        slow();
        done++;
        if (done === 1) first = Date.now();
        if (!still && (done === 5 || done % 24 === 0)) {
          const each = (Date.now() - first) / 1000 / (done - 1);
          console.log(`frame ${done} of ${frames}, ${each.toFixed(2)} s each, about ${Math.ceil(each * (frames - done))} s left`);
        }
        ffmpeg.stdin.write(body, () => response.end());
      } else {
        response.end();
        if (path === "/failed") end(`the scene failed: ${body}`);
        if (path === "/warned" && warned++ < 10) console.error(`scene: ${body.toString().slice(0, 2000)}`);
        if (path === "/finished") finish();
      }
    });
    return;
  }
  if (path === "/") return response.setHeader("content-type", "text/html").end(page);
  const [, root, ...rest] = path.split("/");
  const file = roots[root] && resolve(roots[root], rest.join("/"));
  if (!file?.startsWith(roots[root] + sep) || !existsSync(file) || !statSync(file).isFile()) return response.writeHead(404).end();
  response.setHeader("content-type", types[extname(file)] ?? "application/octet-stream").end(readFileSync(file));
});

function finish() {
  end();
  server.close();
  ffmpeg.once("close", (code) => {
    if (code) return clean(), fail("ffmpeg could not write the video");
    if (loop > 1 && !still) {
      const again = spawn("ffmpeg", ["-y", "-loglevel", "error", "-stream_loop", String(loop - 1), "-i", join(profile, "once.mp4"), "-c", "copy", "-movflags", "+faststart", outFile], { stdio: "inherit" });
      again.once("close", (bad) => (clean(), bad ? fail("the loop could not be written") : report()));
    } else {
      clean();
      report();
    }
  });
  ffmpeg.stdin.end();
}
function report() {
  const took = ((Date.now() - began) / 1000).toFixed(1);
  const what = still ? `one frame at ${at} s` : `${((frames / fps) * loop).toFixed(1)} s of video, ${frames} frames drawn`;
  console.log(`done: ${outFile}, ${width}x${height}, ${what}, ${(statSync(outFile).size / 1e6).toFixed(1)} MB, took ${took} s`);
  process.exit(0);
}

server.listen(0, "127.0.0.1", () => {
  slow();
  // --no-sandbox: it runs the person's own scene in a machine that is theirs alone and thrown away.
  chrome = spawn(CHROME, [
    "--headless=new", "--no-sandbox", "--no-first-run", "--disable-dev-shm-usage", "--disable-extensions", "--mute-audio",
    ...(process.env.TARA_GL ?? "--use-angle=swiftshader --enable-unsafe-swiftshader").split(" "), `--window-size=${width},${height}`,
    `--user-data-dir=${join(profile, "chrome")}`, `http://127.0.0.1:${server.address().port}/`,
  ], { stdio: "ignore" });
  chrome.on("error", (error) => end(`${CHROME}: ${error.message}`));
  chrome.on("exit", (code) => end(`Chrome stopped early (${code}); the machine may be out of memory`));
});
