#!/usr/bin/env bash
# Guards the migration files, which every database (production's too) has recorded by hash:
#   1. no CR bytes in a .sql migration (a CRLF file hashes differently on another machine);
#   2. a migration already on origin/main is never edited, renamed or deleted (add the next one instead);
#   3. no two core migrations share a number (two branches both took 0080).
# Runs in CI (job `migrations`) and in scripts/check.sh. Reads files and git only; touches no database.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"

core=crates/db/migrations
auth=services/api/drizzle
fail=0
bad() { echo "migrations: $*" >&2; fail=1; }

# 1. line endings, in the files as committed (what Linux builds and deploys), not this machine's checkout.
for dir in "$core" "$auth"; do
  for f in $(git ls-files "$dir" | grep '\.sql$'); do
    if git show ":$f" | grep -q $'\r'; then bad "$f has CRLF line endings; commit it with LF"; fi
  done
done

# 2. merged migrations never change.
git fetch -q origin main 2>/dev/null || true
if git rev-parse -q --verify origin/main >/dev/null; then
  while IFS=$'\t' read -r status path rest; do
    case "$status" in
      A) ;;
      *) bad "$path was already on main and is now '$status'; a merged migration is never edited, renamed or deleted (add the next one)" ;;
    esac
  done < <(git diff --name-status origin/main...HEAD -- "$core/*.sql" "$auth/*.sql")
else
  echo "migrations: origin/main not found, skipped the 'already merged' check" >&2
fi

# 3. one file per number.
dups=$(git ls-files "$core" | grep '\.sql$' | sed -E 's#.*/([0-9]+)_.*#\1#' | sort | uniq -d)
for n in $dups; do bad "more than one core migration is numbered $n"; done

[ "$fail" = 0 ] && echo "migrations: ok"
exit "$fail"
