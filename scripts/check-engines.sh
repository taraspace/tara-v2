#!/usr/bin/env bash
# Runs, on this machine, what .github/workflows/rust-engine.yml runs in CI for each engine:
# cargo fmt --check, clippy with -D warnings, and the same cargo test arguments.
# With no arguments it checks only the engines changed against origin/main (what CI would run);
# name engines to check those: scripts/check-engines.sh pentool taralab
set -euo pipefail
# CI has no graphics card, so the liquid solver runs on the CPU there; do the same here.
export TARALAB_NO_GPU=1
# ort-sys would download onnxruntime; nothing here links or runs it (same as CI).
export ORT_SKIP_DOWNLOAD=1
cd "$(git rev-parse --show-toplevel)"

lint_args() {
  case "$1" in
    taralab) echo "--workspace --exclude taralab-studio --exclude taralab-gpu --all-targets" ;;
    ringos) echo "--workspace --exclude kernel --all-targets" ;;
    *) echo "--workspace --all-targets" ;;
  esac
}
# One line per CI test job, as in each engine's workflow file.
test_args() {
  case "$1" in
    pentool) echo "--lib -p pentool-core" ;;
    tarafold) printf '%s\n' "--lib -p tarafold-discover" "--workspace --lib --exclude tarafold-discover" ;;
    taraference) echo "--lib -p taraference-gguf" ;;
    taralab) echo "--workspace --exclude taralab-studio --exclude taralab-gpu" ;;
    ringos) echo "--workspace --exclude kernel" ;;
  esac
}

engines=("$@")
if [ ${#engines[@]} -eq 0 ]; then
  git fetch -q origin main
  changed=$(git diff --name-only origin/main... ; git diff --name-only; git ls-files --others --exclude-standard)
  # A change to the shared workflow runs every engine's checks in CI, so check them all here too.
  if printf '%s\n' "$changed" | grep -q '^.github/workflows/rust-engine.yml$\|^rust-toolchain.toml$'; then
    engines=(pentool tarafold taraference taralab ringos)
  else
    for e in pentool tarafold taraference taralab ringos; do
      if printf '%s\n' "$changed" | grep -q "^$e/"; then engines+=("$e"); fi
    done
  fi
fi
[ ${#engines[@]} -eq 0 ] && { echo "no engine changed"; exit 0; }

for e in "${engines[@]}"; do
  echo "== $e"
  ( cd "$e"
    cargo fmt --all --check
    # shellcheck disable=SC2046
    cargo clippy $(lint_args "$e") --locked -- -D warnings
    test_args "$e" | while IFS= read -r args; do
      # shellcheck disable=SC2086
      cargo test --locked $args
    done )
done
echo "engines pass: ${engines[*]}"
