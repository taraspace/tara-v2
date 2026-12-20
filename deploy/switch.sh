#!/usr/bin/env bash
# Blue-green deploy on one machine, run in /opt/tara (or any folder holding compose.yml, app.yml, caddy/, .env,
# core.env). No downtime: the colour that is not live starts beside the live one, Caddy moves to it only once it is
# healthy (a reload, which drops no connection), and the old colour is stopped after a drain and kept for rollback.
#
#   REGISTRY=ghcr.io/<owner>/<repo> TAG=<commit> ./switch.sh      deploy that commit
#   ./switch.sh rollback                                           back to the colour before, as it was
#   ./switch.sh status                                             which colour is live, and what runs
#
# Set TARA_PROFILES="" when DATABASE_URL names Neon or RDS (no local Postgres).
set -euo pipefail
cd "$(dirname "$0")"

PROFILES=${TARA_PROFILES---profile db}
DRAIN=${TARA_DRAIN:-20}
# HQ runs in each colour when .env names HQ_ORIGIN (its host gets its own site in Caddy, hq.caddy).
HQ_HOST=$(sed -n "s|^HQ_ORIGIN='\{0,1\}https://\([^/'\"]*\).*|\1|p" .env 2>/dev/null | head -n 1)
SERVICES="web api core${HQ_HOST:+ hq}"

base() { docker compose -f compose.yml --env-file .env $PROFILES "$@"; }
app() { local color=$1; shift; COLOR=$color docker compose -p "tara-$color" -f app.yml --env-file .env ${HQ_HOST:+--profile hq} "$@"; }
other() { [ "$1" = blue ] && echo green || echo blue; }
healthy() { # every app container of a colour running and healthy
  local color=$1 ids
  ids=$(app "$color" ps -q $SERVICES)
  [ "$(echo "$ids" | grep -c .)" = "$(echo $SERVICES | wc -w)" ] || return 1
  ! docker inspect -f '{{.State.Health.Status}}' $ids | grep -vq '^healthy$'
}
point() { # send the traffic to a colour
  mkdir -p caddy
  printf 'import web web-%s\n' "$1" > caddy/live.caddy
  # Caddy will not start if the Caddyfile's import is missing, so the file is always written (empty without HQ).
  if [ -n "$HQ_HOST" ]; then printf '%s {\n\timport hq hq-%s\n}\n' "$HQ_HOST" "$1" > caddy/hq.caddy; else : > caddy/hq.caddy; fi
  # --remove-orphans also clears the app containers of the old single stack, the first time.
  base up -d --remove-orphans caddy redis
  if ! base exec -T caddy caddy reload --config /etc/caddy/Caddyfile >/dev/null 2>&1; then
    base up -d --force-recreate caddy
  fi
  echo "$1" > live
  echo "live: $1"
}

live=$(cat live 2>/dev/null || echo none)

case "${1:-deploy}" in
  status)
    echo "live: $live (tag $(cat deployed 2>/dev/null || echo unknown))"
    for c in blue green; do echo "== $c"; app "$c" ps --format '{{.Service}}\t{{.Status}}\t{{.Image}}' || true; done
    exit 0 ;;
  rollback)
    [ "$live" != none ] || { echo "nothing to roll back to"; exit 1; }
    back=$(other "$live")
    # Its stopped containers, as they were: the same images and settings.
    app "$back" start $SERVICES
    for _ in $(seq 1 60); do healthy "$back" && break; sleep 3; done
    healthy "$back" || { echo "$back is not healthy; still on $live"; exit 1; }
    point "$back"
    sleep "$DRAIN"
    app "$live" stop -t 15
    exit 0 ;;
  deploy) ;;
  *) echo "usage: $0 [deploy|rollback|status]"; exit 2 ;;
esac

: "${REGISTRY:?set REGISTRY}" "${TAG:?set TAG}"
export REGISTRY TAG
next=$( [ "$live" = blue ] && echo green || echo blue )
echo "live: $live, starting $next at $TAG"

# The shared part: networks, Valkey and Postgres (Caddy too, once there is a colour to point at).
base up -d --wait redis $( [ -n "$PROFILES" ] && echo db appdb )
if [ -n "$PROFILES" ]; then # the apps' own databases, made once
  for name in lsi argus; do
    base exec -T appdb psql -U tara -d postgres -Atc "select 1 from pg_database where datname = '$name'" < /dev/null | grep -q 1 \
      || base exec -T appdb createdb -U tara "$name" < /dev/null
  done
  # Once: with LSI_IMPORT_URL (the old LSI database) set and lsi still empty, copy LSI over. Neon's own auth
  # schema stays behind. Delete the secret afterwards.
  import=$(sed -n "s/^LSI_IMPORT_URL='\(.*\)'$/\1/p" .env | head -n 1)
  if [ -n "$import" ] && [ "$(base exec -T appdb psql -U tara -d lsi -Atc "select to_regclass('public.questions') is null" < /dev/null)" = t ]; then
    echo "copying LSI into appdb"
    base exec -T -e SRC="$import" appdb sh -c \
      'pg_dump "$SRC" -Fc --no-owner --no-acl -N neon_auth | pg_restore -U tara -d lsi --no-owner --no-acl' < /dev/null \
      || echo "the LSI copy reported errors; check the counts below"
    base exec -T appdb psql -U tara -d lsi -Atc \
      "select 'lsi now holds ' || (select count(*) from questions) || ' questions and ' || (select count(*) from research) || ' findings'" < /dev/null
  fi
fi
# Makes the edge network too, without touching a Caddy that is already serving.
base create --no-recreate caddy

# A tag is one commit, so an image already here is the right one (and a missing one fails at up).
app "$next" --profile migrate pull --quiet --ignore-pull-failures
# Migrations run while the old colour still serves, so they must suit both (see AGENTS.md, Database).
app "$next" --profile migrate run --rm migrate-auth
app "$next" --profile migrate run --rm migrate
if ! app "$next" up -d --no-build --force-recreate --wait --wait-timeout 300 $SERVICES || ! healthy "$next"; then
  echo "$next did not become healthy; traffic stays on $live"
  app "$next" logs --tail 60 $SERVICES || true
  app "$next" stop -t 10 || true
  exit 1
fi

point "$next"
echo "$TAG" > deployed

if [ "$live" != none ]; then
  # Let requests and streams on the old colour finish (a chat stream reconnects to the new one), then stop it.
  sleep "$DRAIN"
  app "$live" stop -t 15
fi
docker image prune -f >/dev/null
echo "done: $next live at $TAG"
