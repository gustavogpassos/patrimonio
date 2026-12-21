#!/usr/bin/env bash
set -euo pipefail

DEPLOY="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$DEPLOY/.." && pwd)"
ENV_FILE="$DEPLOY/.env"
COMPOSE=(docker compose -f "$DEPLOY/compose.yml" --env-file "$ENV_FILE")

if [[ ! -f "$ENV_FILE" ]]; then
  echo "Erro: deploy/.env não existe" >&2
  exit 1
fi

# INTRANET_SKIP_PULL=1 skips git pull. Used by deploy/setup.test.sh.
if [[ "${INTRANET_SKIP_PULL:-}" != 1 ]]; then
  git -C "$ROOT" pull --ff-only
fi

# Secrets added after the first release: append the missing ones (same
# generators as setup.sh), keeping every existing line untouched.
# New vars are not in a pre-WhatsApp .env, so add them before compose reads it.
add_secret() {
  grep -q "^$1=" "$ENV_FILE" && return 0
  [[ -z "$(tail -c1 "$ENV_FILE")" ]] || printf '\n' >>"$ENV_FILE"
  printf '%s=%s\n' "$1" "$(openssl rand -hex "$2" | tr -d '\n')" >>"$ENV_FILE"
}
add_secret EVOLUTION_DB_PASSWORD 24
add_secret WHATSAPP_DB_PASSWORD 24
add_secret EVOLUTION_API_KEY 32
add_secret WHATSAPP_WEBHOOK_TOKEN 32
add_secret WHATSAPP_INTERNAL_TOKEN 32

# Postgres may be down (reboot, or an install that stopped after writing .env);
# start it before dumping. Creates the databases on a fresh volume.
"${COMPOSE[@]}" up -d --wait --wait-timeout 120 postgres

# init.sh only runs on a fresh volume, so create the new databases here.
psql_q() {
  "${COMPOSE[@]}" exec -T postgres psql -U postgres -v ON_ERROR_STOP=1 -tAc "$1"
}
for db in evolution whatsapp; do
  pw="$(grep "^${db^^}_DB_PASSWORD=" "$ENV_FILE" | cut -d= -f2-)"
  # Role and database are checked separately so a half-finished run heals.
  if [[ -z "$(psql_q "SELECT 1 FROM pg_roles WHERE rolname = '${db}'")" ]]; then
    "${COMPOSE[@]}" exec -T postgres psql -U postgres -v ON_ERROR_STOP=1 -v "pw=${pw}" <<EOSQL
CREATE USER ${db} WITH PASSWORD :'pw';
EOSQL
  fi
  if [[ -z "$(psql_q "SELECT 1 FROM pg_database WHERE datname = '${db}'")" ]]; then
    psql_q "CREATE DATABASE ${db} OWNER ${db}" >/dev/null
  fi
done

mkdir -p "$DEPLOY/backups"
stamp="$(date +%Y%m%d%H%M%S)"
for db in auth wiki patrimonio chamados evolution whatsapp; do
  "${COMPOSE[@]}" exec -T postgres pg_dump -U postgres --dbname="$db" \
    >"$DEPLOY/backups/${db}-${stamp}.sql"
done

shopt -s nullglob
for db in auth wiki patrimonio chamados evolution whatsapp; do
  mapfile -t old < <(find "$DEPLOY/backups" -maxdepth 1 -type f -name "${db}-*.sql" -printf '%T@ %p\n' | sort -nr | tail -n +6 | cut -d' ' -f2-)
  if ((${#old[@]})); then
    rm -f "${old[@]}"
  fi
done

fail() {
  newest="$(ls -1t "$DEPLOY/backups/"*.sql | head -n 1)"
  echo "Atualização falhou. Dump: ${newest}" >&2
  exit 1
}

if ! "${COMPOSE[@]}" up -d --build; then
  fail
fi

deadline=$(( $(date +%s) + 180 ))
while true; do
  ps_out="$("${COMPOSE[@]}" ps --format '{{.Service}} {{.Health}}')"
  starting=0
  while IFS= read -r line; do
    [[ -z "${line}" ]] && continue
    health="${line##* }"
    [[ -z "${health}" ]] && continue
    if [[ "${health}" == unhealthy ]]; then
      fail
    fi
    if [[ "${health}" == starting ]]; then
      starting=1
    fi
  done <<<"${ps_out}"
  if [[ "${starting}" -eq 0 ]]; then
    break
  fi
  if (( $(date +%s) >= deadline )); then
    fail
  fi
  sleep 2
done