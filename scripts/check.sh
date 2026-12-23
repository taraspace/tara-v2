#!/usr/bin/env bash
# Runs on this machine what CI will run for this branch, and stops at the first failure.
# Push only when it ends with "all green". The pre-push hook (.githooks/pre-push) runs it for you;
# turn the hook on once per clone: git config core.hooksPath .githooks   (bun install does it too).
#   scripts/check.sh          what changed against origin/main
#   scripts/check.sh --all    everything
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"

all=false; [ "${1:-}" = "--all" ] && all=true
git fetch -q origin main 2>/dev/null || true
changed=$(git diff --name-only origin/main... 2>/dev/null; git diff --name-only HEAD; git ls-files --others --exclude-standard)
touched() { $all || printf '%s\n' "$changed" | grep -E "$1" >/dev/null; }
step() { echo; echo "== $*"; }

# Same filters as the jobs in .github/workflows/ci.yml (the engines have their own workflows).
engines='^(pentool|tarafold|taraference|taralab|ringos)/'
core_ci=false
if $all || printf '%s\n' "$changed" | grep -Ev "$engines" >/dev/null; then core_ci=true; fi

if touched '^(crates/db/migrations|services/api/drizzle)/|^\.gitattributes$|^scripts/check-migrations\.sh$|^\.github/workflows/ci\.yml$'; then
  step "migrations (ci.yml migrations)"
  bash scripts/check-migrations.sh
fi

if $core_ci && touched '^(apps|packages|services/api)/|^package.json$|^bun.lock$|^\.github/workflows/ci.yml$'; then
  step "web: install, lint, typecheck, tests, audit, builds (ci.yml web, web-build, apps-build)"
  bun install --frozen-lockfile
  bun run --filter '*' lint
  bun run --filter '*' typecheck
  bun test packages services/api/test apps/cli/test apps/web/test apps/hq/test scripts/app-lint.test.ts scripts/tara-lint.test.ts examples/tara-factory/astroguru.test.ts
  bun audit
  bun run --filter web build
  bun run --filter hq --filter '@tara/desktop' build
fi

if $core_ci && touched '^(crates|services/core|apps/web|scripts/app-lint|scripts/new-app|templates/orbit-app)/'; then
  step "orbit app lint"
  bun scripts/app-lint.ts
fi

if $core_ci && touched '^(crates|services/core)/|^Cargo\.(toml|lock)$|^rustfmt.toml$|^rust-toolchain.toml$|^\.github/workflows/ci.yml$'; then
  step "core: fmt, clippy, tests (ci.yml core-lint, core-test)"
  cargo fmt --all --check
  cargo clippy --all-targets --locked -- -D warnings
  if [ -z "${TEST_DATABASE_URL:-}" ]; then
    echo "!! TEST_DATABASE_URL is not set: the money, gateway and chat tests are skipped here but run in CI."
    echo "!! Point it (and TEST_REDIS_URL) at a throwaway Neon branch before pushing a change to those crates."
  fi
  cargo test --locked
fi

step "engines (their own workflows)"
bash scripts/check-engines.sh

step "secrets (ci.yml security)"
if command -v gitleaks >/dev/null; then
  gitleaks git . --redact --no-banner --log-opts="origin/main..HEAD"
elif printf '%s\n' "$changed" | grep -Eq '(^|/)\.env($|\.)' ; then
  printf '%s\n' "$changed" | grep -E '(^|/)\.env($|\.)' | grep -Ev '\.(example|sample|template)$' && { echo "an .env file is in the change"; exit 1; } || true
else
  echo "gitleaks not installed; no .env file in the change"
fi

echo; echo "all green: safe to push"
