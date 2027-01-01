/**
 * Builds the E2B templates for the medium and large machine sizes (`crates/sandboxes`, `SIZES`). E2B fixes CPU and
 * memory when a template is built, so each size is its own template on the base image. Run once per E2B account:
 *
 *   bunx --bun -p e2b@^2.3 bun scripts/e2b-templates.ts
 *
 * with E2B_API_KEY set. Then put the names it prints in services/core/.env.local as E2B_TEMPLATE_SMALL,
 * E2B_TEMPLATE_MEDIUM, E2B_TEMPLATE_LARGE and E2B_TEMPLATE_WEB. Building costs nothing; machines started from them do.
 *
 * Every size carries, on top of E2B's base image:
 *  - `tara-ask`, a small curl script that asks one Tara model through the sandbox's own key (`. ~/.tara/env` is
 *    written by the core when Tara runs enable_sandbox_ai). It needs `curl` and `python3`, both in the base image.
 *  - `pdftotext` (poppler-utils) and the Python packages `pypdf` and `pymupdf`, so Tara can read a PDF book that a
 *    person attached (`attach_to_sandbox`) without installing anything first.
 *  - Bun, beside Node, for quick installs and TypeScript.
 *
 * Medium and large also carry `tara-render3d` (`scripts/e2b/render3d.mjs`): Chromium, ffmpeg and three.js, to draw a 3D
 * scene to an MP4 with no graphics card. Small has too little memory for it. They carry `tara-garment` too
 * (`scripts/e2b/garment.mjs`): body measurements to a printable sewing pattern and its drape. And `tara-tailor`
 * (`scripts/e2b/tailor.mjs`): FreeSewing's designs (MIT), draped by Blender (GPL-3.0; its Python build, about 1 GB, run as a program).
 */
import { readFileSync } from "node:fs";
import { Template, defaultBuildLogger, waitForURL } from "e2b";

const SIZES = [
  { name: "tara-small", cpuCount: 2, memoryMB: 1024, env: "E2B_TEMPLATE_SMALL" },
  { name: "tara-medium", cpuCount: 4, memoryMB: 4096, env: "E2B_TEMPLATE_MEDIUM" },
  { name: "tara-large", cpuCount: 8, memoryMB: 8192, env: "E2B_TEMPLATE_LARGE" },
  { name: "tara-web", cpuCount: 2, memoryMB: 2048, env: "E2B_TEMPLATE_WEB" },
];

if (!process.env.E2B_API_KEY) throw new Error("Set E2B_API_KEY first.");
const ASK = `#!/usr/bin/env bash
# tara-ask [-m model] "prompt": one question to a Tara model, billed to the person through this sandbox's key.
set -euo pipefail
[ -f "$HOME/.tara/env" ] && . "$HOME/.tara/env"
: "\${TARA_API_KEY:?No Tara key here: ask Tara to run enable_sandbox_ai first}"
model="\${TARA_MODEL:-}"
if [ "\${1:-}" = "-m" ]; then model="$2"; shift 2; fi
[ -n "$model" ] || { echo "Give a model: tara-ask -m MODEL 'prompt' (GET \$TARA_URL/models lists them)" >&2; exit 2; }
body=$(python3 -c 'import json,sys; print(json.dumps({"model": sys.argv[1], "messages": [{"role": "user", "content": sys.argv[2]}]}))' "$model" "$*")
curl -sS --fail-with-body "$TARA_URL/chat/completions" -H "Authorization: Bearer $TARA_API_KEY" -H "Content-Type: application/json" -d "$body" \
  | python3 -c 'import json,sys; print(json.load(sys.stdin)["choices"][0]["message"]["content"])'
`;
/** Git may check a file out with Windows line endings, and Linux cannot start a program whose first line ends in one. */
const program = (path: string) => Buffer.from(readFileSync(new URL(path, import.meta.url), "utf8").replaceAll("\r\n", "\n"));
const RENDER = program("./e2b/render3d.mjs");
const GARMENT = program("./e2b/garment.mjs");
const TAILOR = ["tailor.mjs", "drape.py", "tiles.py", "SKILL.md"].map((name) => ({ name, code: program(`./e2b/${name}`) }));
const FREESEWING = ["core", "collection", "models", "config", "i18n", "plugin-theme", "plugin-transform"].map((name) => `@freesewing/${name}@4.10.2`).join(" ");
/** The three.js artifacts use too (`THREE_ROOT` in `packages/ui/src/artifacts/runner.ts`), so a scene looks the same in both. */
const THREE = "0.170.0";
const base = () => Template()
  .fromBaseImage()
  .setUser("root")
  .runCmd(`echo ${Buffer.from(ASK).toString("base64")} | base64 -d > /usr/local/bin/tara-ask && chmod 0755 /usr/local/bin/tara-ask`)
  .runCmd("apt-get update && apt-get install -y --no-install-recommends poppler-utils python3-pip && rm -rf /var/lib/apt/lists/*")
  .runCmd("pip3 install --break-system-packages pypdf pymupdf")
  .runCmd("npm install -g bun@1.5.0 && bun --version");
const plain = base().setUser("user");
/**
 * A website's machine: the files every new website starts with (`crates/code/starter/nextjs`), installed, and their dev
 * server already running when the machine starts, so a page is live in a second or two. The mark in `node_modules`
 * is the one `serve` in `crates/code/src/machine.rs` looks for: change them together, and build this again after changing the starter.
 */
const STARTER = ["package.json", "bun.lock", "tsconfig.json", "next.config.ts", "postcss.config.mjs", ".gitignore", "app/globals.css", "app/layout.tsx", "app/page.tsx"];
const starter = (path: string) => program(`../crates/code/starter/nextjs/${path}`).toString("base64");
const PROJECT = "/home/user/project";
const web = base()
  // The base image's Node is 20.9, too old for some packages a site needs.
  .runCmd("npm install -g n@10 && n 24.24.0 && node --version")
  .setUser("user")
  .runCmd(`mkdir -p ${PROJECT}/app && cd ${PROJECT} && ` + STARTER.map((path) => `echo ${starter(path)} | base64 -d > ${path}`).join(" && "))
  .runCmd(`cd ${PROJECT} && bun install --frozen-lockfile && sha256sum package.json | cut -d' ' -f1 > node_modules/.tara`)
  .setStartCmd(`cd ${PROJECT} && PORT=3000 bun run dev > /tmp/tara-dev.log 2>&1`, waitForURL("http://localhost:3000"));
const render = base()
  .runCmd("apt-get update && apt-get install -y --no-install-recommends chromium ffmpeg fonts-noto-core && rm -rf /var/lib/apt/lists/*")
  .runCmd(`mkdir -p /opt/tara-render3d && cd /opt/tara-render3d && npm init -y > /dev/null && npm install --ignore-scripts three@${THREE}`)
  .runCmd(`echo ${RENDER.toString("base64")} | base64 -d > /opt/tara-render3d/render3d.mjs && chmod 0755 /opt/tara-render3d/render3d.mjs && ln -s /opt/tara-render3d/render3d.mjs /usr/local/bin/tara-render3d`)
  .runCmd("mkdir -p /opt/tara-garment && cd /opt/tara-garment && npm init -y > /dev/null && npm install --ignore-scripts delaunator@5.1.0")
  .runCmd(`echo ${GARMENT.toString("base64")} | base64 -d > /opt/tara-garment/garment.mjs && chmod 0755 /opt/tara-garment/garment.mjs && ln -s /opt/tara-garment/garment.mjs /usr/local/bin/tara-garment`)
  .runCmd(`cd /opt/tara-garment && npm install --ignore-scripts ${FREESEWING}`)
  // Blender's own Python version is newer than the image's, so uv brings one along, where every user can read it.
  .runCmd("apt-get update && apt-get install -y --no-install-recommends libxi6 libxxf86vm1 libxfixes3 libxrender1 libxkbcommon0 libsm6 libgl1 libegl1 && rm -rf /var/lib/apt/lists/*")
  .runCmd("pip3 install --break-system-packages uv && export UV_PYTHON_INSTALL_DIR=/opt/uv-python && uv venv --python 3.13 /opt/blender && uv pip install --no-cache --python /opt/blender/bin/python --only-binary :all: bpy==5.3.1 && chmod -R a+rX /opt/uv-python /opt/blender && /opt/blender/bin/python -c 'import bpy; print(bpy.app.version_string)'")
  .runCmd(TAILOR.map(({ name, code }) => `echo ${code.toString("base64")} | base64 -d > /opt/tara-garment/${name}`).join(" && ") + " && chmod 0755 /opt/tara-garment/tailor.mjs && ln -s /opt/tara-garment/tailor.mjs /usr/local/bin/tara-tailor && tara-tailor --help | head -1 && tara-tailor list | head -3")
  .setUser("user");
// Name sizes to build only those: `... scripts/e2b-templates.ts tara-medium`.
const only = process.argv.slice(2);
for (const size of SIZES.filter(({ name }) => !only.length || only.includes(name))) {
  const built = await Template.build(size.name === "tara-web" ? web : size.name === "tara-small" ? plain : render, size.name, { cpuCount: size.cpuCount, memoryMB: size.memoryMB, onBuildLogs: defaultBuildLogger() });
  console.log(`${size.env}=${built.name}`);
}
