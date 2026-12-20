/**
 * Builds the E2B templates for the medium and large machine sizes (`crates/sandboxes`, `SIZES`). E2B fixes CPU and
 * memory when a template is built, so each size is its own template on the base image. Run once per E2B account:
 *
 *   bunx --bun -p e2b@^2.3 bun scripts/e2b-templates.ts
 *
 * with E2B_API_KEY set. Then put the names it prints in services/core/.env.local as E2B_TEMPLATE_SMALL,
 * E2B_TEMPLATE_MEDIUM and E2B_TEMPLATE_LARGE. Building costs nothing; machines started from them do.
 *
 * Every size carries, on top of E2B's base image:
 *  - `pentool` (the open-source vector editor, its Linux release, checked against the release's SHA256SUMS) in
 *    /usr/local/bin, so Tara can draw and export .pen files in a sandbox (`pentool new|batch|export`);
 *  - `tara-ask`, a small curl script that asks one Tara model through the sandbox's own key (`. ~/.tara/env` is
 *    written by the core when Tara runs enable_sandbox_ai). It needs `curl` and `python3`, both in the base image.
 *  - `pdftotext` (poppler-utils) and the Python packages `pypdf` and `pymupdf`, so Tara can read a PDF book that a
 *    person attached (`attach_to_sandbox`) without installing anything first. Never built or run yet.
 */
import { Template, defaultBuildLogger } from "e2b";

const PENTOOL = "v0.30.0";
const SIZES = [
  { name: "tara-small", cpuCount: 2, memoryMB: 1024, env: "E2B_TEMPLATE_SMALL" },
  { name: "tara-medium", cpuCount: 4, memoryMB: 4096, env: "E2B_TEMPLATE_MEDIUM" },
  { name: "tara-large", cpuCount: 8, memoryMB: 8192, env: "E2B_TEMPLATE_LARGE" },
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
const tarball = `pentool-${PENTOOL}-x86_64-unknown-linux-gnu.tar.gz`;
const download = `https://github.com/agkomyint/pentoolgg/releases/download/${PENTOOL}`;
const template = Template()
  .fromBaseImage()
  .setUser("root")
  .runCmd(
    [
      "cd /tmp",
      `curl -fsSL -O ${download}/${tarball} -O ${download}/SHA256SUMS.txt`,
      `grep " ${tarball}$" SHA256SUMS.txt | sha256sum -c -`,
      `tar -xzf ${tarball}`,
      "install -m 0755 $(find . -type f -name pentool | head -n 1) /usr/local/bin/pentool",
      "rm -rf /tmp/pentool* /tmp/SHA256SUMS.txt",
      "command -v pentool",
    ].join(" && "),
  )
  .runCmd(`echo ${Buffer.from(ASK).toString("base64")} | base64 -d > /usr/local/bin/tara-ask && chmod 0755 /usr/local/bin/tara-ask`)
  .runCmd("apt-get update && apt-get install -y --no-install-recommends poppler-utils python3-pip && rm -rf /var/lib/apt/lists/*")
  .runCmd("pip3 install --break-system-packages pypdf pymupdf")
  .setUser("user");
for (const size of SIZES) {
  const built = await Template.build(template, size.name, { cpuCount: size.cpuCount, memoryMB: size.memoryMB, onBuildLogs: defaultBuildLogger() });
  console.log(`${size.env}=${built.name}`);
}
