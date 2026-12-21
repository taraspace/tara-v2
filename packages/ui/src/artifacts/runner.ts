import { BEAT_MODULE, BEAT_STUDIO_SOURCE } from "./beat-studio";

/**
 * Runs an artifact's files in a page of their own. What may be saved is decided by the core
 * (`crates/artifacts/src/rules.rs`); this only runs it, and refuses other imports again as a backstop.
 */
const ENTRY_FILE = "App.jsx";
/** Project files, path to source. */
export type ArtifactFiles = Record<string, string>;

/** Marks messages the runner sends to its parent page. */
export const RUNNER_ERROR = "tara-artifact-error";
export const RUNNER_READY = "tara-artifact-ready";

// Pinned third-party scripts. The page's CSP allows only these hosts.
const REACT = "https://cdnjs.cloudflare.com/ajax/libs/react/18.3.1/umd/react.production.min.js";
const REACT_DOM = "https://cdnjs.cloudflare.com/ajax/libs/react-dom/18.3.1/umd/react-dom.production.min.js";
const BABEL = "https://cdnjs.cloudflare.com/ajax/libs/babel-standalone/7.26.4/babel.min.js";
/** SHA-384 of each pinned script: the browser refuses a file that differs, so a changed CDN file cannot run. */
export const SRI: Record<string, string> = {
  react: "sha384-DGyLxAyjq0f9SPpVevD6IgztCFlnMF6oW/XQGmfe+IsZ8TqEiDrcHkMLKI6fiB/Z",
  reactDom: "sha384-gTGxhz21lVGYNMcdJOyq01Edg0jhn/c22nsx0kyqP0TxaV5WVdsSH1fSDUf5YJj1",
  babel: "sha384-x/ilTFv/u/eu6YSmkFDZl5V5Mm/pkxxcVv2cVJOrr1J0rvILhMvRBCy6yA75wYBj",
  propTypes: "sha384-/AfDwVDXNopzPvhxMPQ11y1OCpR6mVkWx47qzSwIiquvxkcMkZddEzDNtIOtfCpk",
  recharts: "sha384-FpBJU6DDrhjmE3UGbVOJBHvdEfJPoLMm1pqkadfiXCsxy7jvPvGGF2kFHKh6NO3+",
  tone: "sha384-95mmEsk1KEfrCbMjbIKZoTZGUnLGqAHjAcKKceYQa5Nr6JYEV7XtmTvx0O0xml1n",
};
const TAILWIND = "https://cdn.tailwindcss.com/3.4.17";
/** The same Tailwind 3.4.17 Play script, served from our own site (`public/runner`), so a blocked or slow CDN cannot leave an artifact unstyled. */
export const TAILWIND_PATH = "/runner/tailwind-3.4.17.js";
let warmed = false;
/**
 * Pulls the pinned runner scripts into the browser's cache before any artifact opens, so the sandboxed
 * frame's copies are cache hits instead of fresh downloads. Once per visit; safe to call often.
 */
export function warmRunnerScripts() {
  if (warmed || typeof document === "undefined") return;
  warmed = true;
  for (const src of [REACT, REACT_DOM, BABEL, TAILWIND]) {
    const link = document.createElement("link");
    link.rel = "prefetch";
    link.as = "script";
    link.href = src;
    link.crossOrigin = "anonymous";
    document.head.appendChild(link);
  }
}
/** Three.js for 3D and WebGL, loaded only when the code imports it. The CSP opens just this folder. */
export const THREE_ROOT = "https://cdn.jsdelivr.net/npm/three@0.170.0/";
/** Recharts for charts (needs prop-types first), loaded only when the code imports it. Same host as React above. */
export const PROP_TYPES = "https://cdnjs.cloudflare.com/ajax/libs/prop-types/15.8.1/prop-types.min.js";
export const RECHARTS = "https://cdnjs.cloudflare.com/ajax/libs/recharts/2.15.0/Recharts.min.js";
/**
 * builderstack animated icons and sounds: a prebuilt local bundle of `@builderstack/react` 1.0.0 (free icons and
 * flags, with its sound kit embedded and no worker or network), loaded only when an artifact imports it. The licence
 * is beside it in `public/runner/builderstack-LICENSE.md`.
 */
export const BUILDERSTACK_MODULE = "@builderstack/react";
export const BUILDERSTACK_PATH = "/runner/builderstack-1.0.0.js";
/** Microphone samples from the parent page: the frame itself has no origin and cannot ask for a device. */
export const MIC_MODULE = "tara/mic";
export const MIC_SOURCE = String.raw`
var callbacks = [];
window.addEventListener("message", function (e) {
  var d = e.data || {};
  if (d.type === "tara-mic-data" && d.samples) {
    var s = new Float32Array(d.samples);
    callbacks.slice().forEach(function (cb) { try { cb.onChunk && cb.onChunk(s); } catch (err) {} });
  } else if (d.type === "tara-mic-error") {
    callbacks.slice().forEach(function (cb) { try { cb.onError && cb.onError(String(d.message || "Microphone unavailable")); } catch (err) {} });
  }
});
exports.startMic = function (onChunk, onError) {
  var entry = { onChunk: onChunk, onError: onError };
  callbacks.push(entry);
  parent.postMessage({ type: "tara-artifact-mic", action: "start" }, "*");
  return function () { exports.stopMic(); };
};
exports.stopMic = function () {
  callbacks = [];
  parent.postMessage({ type: "tara-artifact-mic", action: "stop" }, "*");
};
`;
/** Tone.js for music (synths, drums, effects, a beat clock), loaded only when the code imports it. */
export const TONE = "https://cdnjs.cloudflare.com/ajax/libs/tone/15.5.73/Tone.js";
/** Physics for games, loaded only when the code imports them: Rapier (3D and 2D, the wasm is inside the file) and cannon-es. Pinned like three; the CSP opens just these folders. */
export const RAPIER_3D_ROOT = "https://cdn.jsdelivr.net/npm/@dimforge/rapier3d-compat@0.14.0/";
export const RAPIER_2D_ROOT = "https://cdn.jsdelivr.net/npm/@dimforge/rapier2d-compat@0.14.0/";
export const CANNON_ROOT = "https://cdn.jsdelivr.net/npm/cannon-es@0.20.0/";
const IMPORT_MAP = {
  imports: {
    three: `${THREE_ROOT}build/three.module.min.js`,
    "three/addons/": `${THREE_ROOT}examples/jsm/`,
    "@dimforge/rapier3d-compat": `${RAPIER_3D_ROOT}rapier.es.js`,
    "@dimforge/rapier2d-compat": `${RAPIER_2D_ROOT}rapier.es.js`,
    "cannon-es": `${CANNON_ROOT}dist/cannon-es.js`,
  },
};

/**
 * JSON that is safe inside an inline <script>: no closing tag, and no U+2028/U+2029 line separators
 * (written with fromCharCode so this source never contains a literal line separator).
 */
function scriptJson(value: unknown): string {
  const lineSeparator = (code: number) => new RegExp(String.fromCharCode(code), "g");
  const escapeSequence = (code: number) => `\\u${code.toString(16).padStart(4, "0")}`;
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(lineSeparator(0x2028), escapeSequence(0x2028))
    .replace(lineSeparator(0x2029), escapeSequence(0x2029));
}

/** Tailwind from our own site first; if that fails to load, the CDN. Without a site address, the CDN alone. */
function tailwindTag(own: string): string {
  if (!own) return `<script src="${TAILWIND}"></script>`;
  const fallback = `var s=document.createElement('script');s.src='${TAILWIND}';document.head.appendChild(s)`;
  return `<script src="${own}${TAILWIND_PATH}" onerror="${fallback}"></script>`;
}
/**
 * A complete HTML page that runs one artifact. Load it in an iframe with `sandbox="allow-scripts"` and never
 * `allow-same-origin`, so the code gets an opaque origin: it cannot read Tara's cookies or call its APIs.
 * The CSP also blocks every network request except the pinned scripts above, so an artifact cannot send data out.
 * Relative imports resolve between project files (with per-file error messages); every `*.css` file is loaded
 * as a global stylesheet. Imports of `three` resolve through the import map, `tone`, `recharts` and
 * `@builderstack/react` load as scripts and `tara/beat` (the Beat Studio, built on Tone) is inlined, all before the
 * code runs; nothing else can be imported.
 */
export function buildRunnerHtml(files: ArtifactFiles, siteOrigin = ""): string {
  // Only a plain origin is trusted into the page and its CSP; anything else falls back to the CDN alone.
  const own = /^https?:\/\/[A-Za-z0-9.-]+(:\d+)?$/.test(siteOrigin) ? siteOrigin : "";
  const paths = Object.keys(files);
  const cssFiles = paths.filter((path) => path.endsWith(".css"));
  const sources = Object.fromEntries(paths.filter((path) => !path.endsWith(".css")).map((path) => [path, files[path]]));
  const styles = cssFiles.map((path) => `<style>${files[path].replace(/<\/style/gi, "<\\/style")}</style>`).join("");
  // The Beat Studio source is sent only to artifacts that import it, in any file.
  const usesBeat = paths.some((path) => !path.endsWith(".css") && files[path].includes(BEAT_MODULE));
  const beatSource = usesBeat ? BEAT_STUDIO_SOURCE : "";
  const usesMic = paths.some((path) => !path.endsWith(".css") && files[path].includes(MIC_MODULE));
  const micSource = usesMic ? MIC_SOURCE : "";
  const usesBuilderstack = paths.some((path) => !path.endsWith(".css") && files[path].includes(BUILDERSTACK_MODULE));
  const builderstackSrc = usesBuilderstack ? `${own}${BUILDERSTACK_PATH}` : "";
  // The Tailwind Play CDN is the heaviest script in the frame; artifacts that style themselves
  // (own CSS, inline styles) never need it, so it is only sent where a class is actually written.
  // The Beat Studio is styled with Tailwind classes itself, so importing it needs Tailwind too.
  const usesTailwind = usesBeat || paths.some((path) => !path.endsWith(".css") && /class(Name)?\s*=/.test(files[path]));
  const csp = [
    "default-src 'none'",
    `script-src 'unsafe-inline' 'unsafe-eval' https://cdnjs.cloudflare.com https://cdn.tailwindcss.com${own ? ` ${own}` : ""} ${THREE_ROOT} ${RAPIER_3D_ROOT} ${RAPIER_2D_ROOT} ${CANNON_ROOT}`,
    "style-src 'unsafe-inline'",
    "img-src data: blob:",
    "media-src data: blob:",
    // Tone.js keeps its beat clock in a worker made from a blob; without this only the first note plays.
    "worker-src blob:",
    "font-src data:",
    "connect-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
  ].join("; ");
  return `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<script type="importmap">${scriptJson(IMPORT_MAP)}</script>
${usesTailwind ? tailwindTag(own) : ""}${styles}
<style>html,body,#root{height:100%;margin:0}body{font-family:system-ui,sans-serif}</style>
</head><body><div id="root"></div>
<script src="${REACT}" integrity="${SRI.react}" crossorigin="anonymous"></script><script src="${REACT_DOM}" integrity="${SRI.reactDom}" crossorigin="anonymous"></script><script src="${BABEL}" integrity="${SRI.babel}" crossorigin="anonymous"></script>
<script>
(function () {
  function report(message) { try { parent.postMessage({ type: ${scriptJson(RUNNER_ERROR)}, message: String(message).slice(0, 2000) }, "*"); } catch (e) {} }
  window.addEventListener("error", function (e) { report(e.message || "Script error"); });
  window.addEventListener("unhandledrejection", function (e) { report((e.reason && e.reason.message) || e.reason || "Unhandled promise rejection"); });
  function fail(error) {
    report(error && error.message ? error.message : error);
    document.getElementById("root").textContent = String(error && error.message ? error.message : error);
  }
  var BEAT = ${scriptJson(BEAT_MODULE)};
  var MIC = ${scriptJson(MIC_MODULE)};
  var BUILDERSTACK = ${scriptJson(BUILDERSTACK_MODULE)};
  var ENTRY = ${scriptJson(ENTRY_FILE)};
  var SOURCES = ${scriptJson(sources)};
  var tonePromise = null;
  var chartsPromise = null;
  var builderstackPromise = null;
  var ONLY = "Only react, react-dom, recharts, tone, tara/beat, tara/mic, @builderstack/react, three, three/addons/..., @dimforge/rapier3d-compat, @dimforge/rapier2d-compat and cannon-es are available.";
  function childDir(path) { var i = path.lastIndexOf("/"); return i < 0 ? "" : path.slice(0, i); }
  function resolveLocal(from, name) {
    if (name.slice(0, 2) !== "./" && name.slice(0, 3) !== "../") return null;
    var parts = [];
    var segs = (childDir(from) + "/" + name).split("/");
    for (var k = 0; k < segs.length; k++) {
      var s = segs[k];
      if (!s || s === ".") continue;
      if (s === "..") { if (!parts.length) return null; parts.pop(); continue; }
      parts.push(s);
    }
    var base = parts.join("/");
    var cands = [base, base + ".jsx", base + ".js", base + "/index.jsx", base + "/index.js"];
    for (var j = 0; j < cands.length; j++) { if (cands[j] in TRANSFORMED) return cands[j]; }
    return null;
  }
  function isRelative(name) { return name.slice(0, 2) === "./" || name.slice(0, 3) === "../"; }
  function loadBeat() {
    var mod = { exports: {} };
    new Function("require", "module", "exports", ${scriptJson(beatSource)})(function (name) { return name === "tone" ? window.Tone : React; }, mod, mod.exports);
    return mod.exports;
  }
  function loadMic() {
    var mod = { exports: {} };
    new Function("require", "module", "exports", ${scriptJson(micSource)})(function () { throw new Error("tara/mic imports nothing."); }, mod, mod.exports);
    return mod.exports;
  }
  function isThree(name) { return name === "three" || name === "@dimforge/rapier3d-compat" || name === "@dimforge/rapier2d-compat" || name === "cannon-es" || (name.indexOf("three/addons/") === 0 && name.indexOf("..") < 0 && /\\.js$/.test(name)); }
  try {
    if (!window.React || !window.ReactDOM || !window.Babel) throw new Error("The preview libraries did not load. Check your connection.");
    var TRANSFORMED = {};
    for (var p in SOURCES) {
      try {
        TRANSFORMED[p] = Babel.transform(SOURCES[p], { presets: ["react"], plugins: ["transform-modules-commonjs"], filename: p }).code;
      } catch (e) { throw new Error('File "' + p + '": ' + (e && e.message ? e.message : e)); }
    }
    // The Beat Studio is sent only to artifacts that import it, in any file.
    var usesBeat = ${usesBeat};
    var modules = { react: React, "react-dom": ReactDOM, "react-dom/client": ReactDOM };
    var wanted = [];
    var wantedByFile = {};
    for (var q in TRANSFORMED) {
      var found = [];
      TRANSFORMED[q].replace(/require\\("([^"]+)"\\)/g, function (_, name) { if (!(name in modules) && found.indexOf(name) < 0) found.push(name); return _; });
      wantedByFile[q] = found;
      for (var w = 0; w < found.length; w++) { if (wanted.indexOf(found[w]) < 0) wanted.push(found[w]); }
    }
    var bad = [];
    for (var f in wantedByFile) {
      var list = wantedByFile[f];
      for (var i = 0; i < list.length; i++) {
        var name = list[i];
        if (name === "tone" || name === "recharts" || name === BEAT || name === MIC || name === BUILDERSTACK || isThree(name)) continue;
        if (isRelative(name) ? !resolveLocal(f, name) : true) { if (bad.indexOf(name) < 0) bad.push(name); }
      }
    }
    if (bad.length) throw new Error('Cannot import "' + bad[0] + '". ' + ONLY);
    var registry = {};
    var makeRequire = function (from) {
      return function (name) {
        if (name in modules) return modules[name];
        var resolved = resolveLocal(from, name);
        if (!resolved) throw new Error('Cannot import "' + name + '" from "' + from + '". ' + ONLY);
        if (!(resolved in registry)) {
          var module = { exports: {} };
          registry[resolved] = module;
          new Function("require", "module", "exports", TRANSFORMED[resolved])(makeRequire(resolved), module, module.exports);
        }
        return registry[resolved].exports;
      };
    };
    // The Beat Studio is sent only to artifacts that import it, in any file.
    if (usesBeat && wanted.indexOf("tone") < 0) wanted.push("tone");
    Promise.all(wanted.map(function (name) {
      if (name === MIC) { modules[MIC] = loadMic(); return null; }
      if (name === BUILDERSTACK) return loadBuilderstack().then(function (m) { modules[BUILDERSTACK] = m; });
      if (name === "recharts") return loadCharts().then(function (m) { modules.recharts = m; });
      if (name === "tone" || name === BEAT) return loadTone().then(function (m) { modules.tone = m; if (name === BEAT) modules[BEAT] = loadBeat(); });
      // Project files load on require; only bare packages go through a dynamic import.
      if (name in modules || isRelative(name)) return null;
      return import(name).then(function (m) { modules[name] = m; });
    }))
      .then(function () { start(ENTRY, modules, makeRequire); }, function (error) { fail("Could not load " + wanted.join(", ") + ". Check your connection. " + (error && error.message ? error.message : "")); });
  } catch (error) {
    fail(error);
  }
  // iPhones play web audio as "ambient" sound, which the silent switch mutes; "playback" plays like a music app.
  try { if (navigator.audioSession) navigator.audioSession.type = "playback"; } catch (e) {}
  function addScript(src, hash, ready, what) {
    return new Promise(function (resolve, reject) {
      var tag = document.createElement("script");
      tag.src = src;
      tag.integrity = hash;
      tag.crossOrigin = "anonymous";
      tag.onload = function () { ready() ? resolve() : reject(new Error(what + " did not start.")); };
      tag.onerror = function () { reject(new Error(what + " did not load.")); };
      document.head.appendChild(tag);
    });
  }
  function loadCharts() {
    return chartsPromise || (chartsPromise = addScript(${scriptJson(PROP_TYPES)}, ${scriptJson(SRI.propTypes)}, function () { return !!window.PropTypes; }, "prop-types")
      .then(function () { return addScript(${scriptJson(RECHARTS)}, ${scriptJson(SRI.recharts)}, function () { return !!window.Recharts; }, "Recharts"); })
      .then(function () { return window.Recharts; }));
  }
  function loadTone() {
    return tonePromise || (tonePromise = new Promise(function (resolve, reject) {
      var tag = document.createElement("script");
      tag.src = ${scriptJson(TONE)};
      tag.integrity = ${scriptJson(SRI.tone)};
      tag.crossOrigin = "anonymous";
      tag.onload = function () { window.Tone ? resolve(window.Tone) : reject(new Error("Tone.js did not start.")); };
      tag.onerror = function () { reject(new Error("Tone.js did not load.")); };
      document.head.appendChild(tag);
    }));
  }
  function loadBuilderstack() {
    return builderstackPromise || (builderstackPromise = new Promise(function (resolve, reject) {
      var tag = document.createElement("script");
      tag.src = ${scriptJson(builderstackSrc)};
      tag.onload = function () { window.BuilderStack ? resolve(window.BuilderStack) : reject(new Error("builderstack did not start.")); };
      tag.onerror = function () { reject(new Error("builderstack did not load.")); };
      document.head.appendChild(tag);
    }));
  }
  function start(entry, modules, makeRequire) {
  try {
    var module = { exports: {} };
    new Function("require", "module", "exports", TRANSFORMED[entry])(makeRequire(entry), module, module.exports);
    var App = module.exports.default || module.exports.App;
    if (typeof App !== "function") throw new Error("Export a React component as the default export, like: export default function App() {...}");
    class Boundary extends React.Component {
      constructor(p) { super(p); this.state = { error: null }; }
      static getDerivedStateFromError(error) { return { error: error }; }
      componentDidCatch(error) { report(error && error.message ? error.message : error); }
      render() { return this.state.error ? React.createElement("pre", { style: { color: "#b91c1c", padding: 16, whiteSpace: "pre-wrap" } }, String(this.state.error.message || this.state.error)) : this.props.children; }
    }
    ReactDOM.createRoot(document.getElementById("root")).render(React.createElement(Boundary, null, React.createElement(App)));
    parent.postMessage({ type: ${scriptJson(RUNNER_READY)} }, "*");
  } catch (error) {
    fail(error);
  }
  }
})();
</script></body></html>`;
}
