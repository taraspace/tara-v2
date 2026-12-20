#!/usr/bin/env bash
# Fast checks for one Orbit app: its manifest/wiring lint and its crate's tests.
#   scripts/check-app.sh <app-id>
# Run the full scripts/check.sh before pushing; CI still runs everything.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
id="${1:-}"
if [ -z "$id" ]; then
  echo "usage: scripts/check-app.sh <app-id>" >&2
  exit 2
fi

echo "== app lint: $id"
bun scripts/app-lint.ts --app "$id"

if [ -f "crates/$id/Cargo.toml" ]; then
  pkg=$(sed -n 's/^name = "\(.*\)"/\1/p' "crates/$id/Cargo.toml" | head -n 1)
  echo
  echo "== cargo test -p $pkg"
  cargo test -p "$pkg"
else
  echo "no crate crates/$id (core app from another crate?); skipped cargo test"
fi
