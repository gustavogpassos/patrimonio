#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
COMPOSE_FILE="${ROOT}/deploy/compose.yml"

tmpdir="$(mktemp -d)"
trap 'rm -rf "$tmpdir"' EXIT

env_file="${tmpdir}/.env"
cat >"${env_file}" <<'EOF'
INTRANET_IP=test
POSTGRES_PASSWORD=test
AUTH_ADMIN_PASSWORD=test
AUTH_DB_PASSWORD=test
WIKI_DB_PASSWORD=test
PATRIMONIO_DB_PASSWORD=test
CHAMADOS_DB_PASSWORD=test
SESSION_SECRET=test
EVOLUTION_DB_PASSWORD=test
WHATSAPP_DB_PASSWORD=test
EVOLUTION_API_KEY=test
WHATSAPP_WEBHOOK_TOKEN=test
WHATSAPP_INTERNAL_TOKEN=test
EOF

output="$(docker compose -f "${COMPOSE_FILE}" --env-file "${env_file}" config 2>&1)" || {
  echo "${output}"
  exit 1
}

# Extract postgres service block (until next top-level service or end)
postgres_block="$(echo "${output}" | awk '
  /^  postgres:/ { found=1; print; next }
  found && /^  [a-zA-Z0-9_-]+:/ { exit }
  found { print }
')"

postgres_publishes_port() {
  local block="$1"
  local ports_block
  ports_block="$(echo "$block" | awk '
    /^    ports:/ { found=1; print; next }
    found && /^    [a-zA-Z0-9_-]+:/ { exit }
    found { print }
  ')"
  if [[ -z "${ports_block}" ]]; then
    return 1
  fi
  echo "${ports_block}" | grep -qE '[0-9]+:[0-9]+' && return 0
  echo "${ports_block}" | grep -qE 'published:[[:space:]]+"?[0-9]+"?' && return 0
  return 1
}

if postgres_publishes_port "${postgres_block}"; then
  echo "FAIL: postgres service has host port mapping"
  exit 1
fi

fixture_v5_published_port="$(cat <<'EOF'
  postgres:
    ports:
      - target: 5432
        published: "5432"
        protocol: tcp
EOF
)"

if ! postgres_publishes_port "${fixture_v5_published_port}"; then
  echo "FAIL: postgres port check missed a Compose v5 published port"
  exit 1
fi

fixture_no_ports="$(cat <<'EOF'
  postgres:
    image: postgres:16
EOF
)"

if postgres_publishes_port "${fixture_no_ports}"; then
  echo "FAIL: postgres port check rejected a service with no ports"
  exit 1
fi

nginx_block="$(echo "${output}" | awk '
  /^  nginx:/ { found=1; print; next }
  found && /^  [a-zA-Z0-9_-]+:/ { exit }
  found { print }
')"

has_nginx_80=false
if echo "${output}" | grep -q '80:80'; then
  has_nginx_80=true
elif echo "${nginx_block}" | grep -q 'published: "80"'; then
  has_nginx_80=true
fi

if [[ "${has_nginx_80}" != true ]]; then
  echo "FAIL: missing nginx port mapping 80:80"
  exit 1
fi

if echo "${output}" | grep -q '8090'; then
  echo "FAIL: port 8090 still present"
  exit 1
fi

if echo "${output}" | grep -q 'requarks/wiki'; then
  echo "FAIL: requarks/wiki image still present"
  exit 1
fi

if ! grep -q 'location /wiki/' "${ROOT}/deploy/nginx/intranet.conf"; then
  echo "FAIL: nginx missing location /wiki/"
  exit 1
fi

if ! grep -q 'client_max_body_size 12m' "${ROOT}/deploy/nginx/intranet.conf"; then
  echo "FAIL: nginx missing client_max_body_size 12m"
  exit 1
fi

if grep -q 'listen 8090' "${ROOT}/deploy/nginx/intranet.conf"; then
  echo "FAIL: nginx still listens on 8090"
  exit 1
fi

wiki_block="$(echo "${output}" | awk '
  /^  wiki:/ { found=1; print; next }
  found && /^  [a-zA-Z0-9_-]+:/ { exit }
  found { print }
')"

if [[ -z "${wiki_block}" ]]; then
  echo "FAIL: missing wiki service"
  exit 1
fi

if postgres_publishes_port "${wiki_block}"; then
  echo "FAIL: wiki service has host port mapping"
  exit 1
fi

if ! echo "${wiki_block}" | grep -q 'PORT: "8789"'; then
  echo "FAIL: wiki service missing PORT 8789"
  exit 1
fi

chamados_block="$(echo "${output}" | awk '
  /^  chamados:/ { found=1; print; next }
  found && /^  [a-zA-Z0-9_-]+:/ { exit }
  found { print }
')"

if [[ -z "${chamados_block}" ]]; then
  echo "FAIL: missing chamados service"
  exit 1
fi

if postgres_publishes_port "${chamados_block}"; then
  echo "FAIL: chamados service has host port mapping"
  exit 1
fi

if ! echo "${chamados_block}" | grep -q 'PGDATABASE: chamados'; then
  echo "FAIL: chamados service missing PGDATABASE: chamados"
  exit 1
fi

patrimonio_block="$(echo "${output}" | awk '
  /^  patrimonio:/ { found=1; print; next }
  found && /^  [a-zA-Z0-9_-]+:/ { exit }
  found { print }
')"

if [[ -z "${patrimonio_block}" ]]; then
  echo "FAIL: missing patrimonio service"
  exit 1
fi

if postgres_publishes_port "${patrimonio_block}"; then
  echo "FAIL: patrimonio service has host port mapping"
  exit 1
fi

if ! echo "${patrimonio_block}" | grep -q 'PGDATABASE: patrimonio'; then
  echo "FAIL: patrimonio service missing PGDATABASE: patrimonio"
  exit 1
fi

if ! echo "${patrimonio_block}" | grep -q '/patrimonio/api/health'; then
  echo "FAIL: patrimonio service missing healthcheck path /patrimonio/api/health"
  exit 1
fi

if echo "${output}" | grep -qi 'authentik'; then
  echo "FAIL: authentik still present in rendered config"
  exit 1
fi

auth_block="$(echo "${output}" | awk '
  /^  auth:/ { found=1; print; next }
  found && /^  [a-zA-Z0-9_-]+:/ { exit }
  found { print }
')"

if [[ -z "${auth_block}" ]]; then
  echo "FAIL: missing auth service"
  exit 1
fi

if postgres_publishes_port "${auth_block}"; then
  echo "FAIL: auth service has host port mapping"
  exit 1
fi

if ! echo "${auth_block}" | grep -q 'PORT: "8790"'; then
  echo "FAIL: auth service missing PORT 8790"
  exit 1
fi

CONF="${ROOT}/deploy/nginx/intranet.conf"

# Print the body of the location whose header line is exactly "    location $1 {".
location_block() {
  awk -v hdr="    location $1 {" '
    $0 == hdr { found=1 }
    found { print }
    found && /^    }/ { exit }
  ' "${CONF}"
}

for loc in '/patrimonio/' '/chamados/' '/wiki/'; do
  blk="$(location_block "${loc}")"
  [[ -n "${blk}" ]] || { echo "FAIL: nginx missing location ${loc}"; exit 1; }
  grep -q 'auth_request /_auth;' <<<"${blk}" || { echo "FAIL: ${loc} missing auth_request"; exit 1; }
  grep -q 'error_page 401 = @login;' <<<"${blk}" || { echo "FAIL: ${loc} missing error_page 401 = @login"; exit 1; }
  for h in X-User-Id X-User-Login X-User-Name X-User-Groups; do
    grep -qE "proxy_set_header ${h} \\\$" <<<"${blk}" || { echo "FAIL: ${loc} does not set ${h} from a variable"; exit 1; }
  done
done

blk="$(location_block '= /_auth')"
grep -q 'internal;' <<<"${blk}" || { echo "FAIL: /_auth is not internal"; exit 1; }

for loc in '^~ /auth/api/check' '^~ /auth/api/interno/' '^~ /chamados/api/interno/'; do
  blk="$(location_block "${loc}")"
  grep -q 'return 404;' <<<"${blk}" || { echo "FAIL: ${loc} does not return 404"; exit 1; }
done

blk="$(location_block '@login')"
grep -q 'return 401;' <<<"${blk}" || { echo "FAIL: @login does not return 401 for API paths"; exit 1; }
grep -q 'return 302 /auth/entrar?next=' <<<"${blk}" || { echo "FAIL: @login does not redirect to /auth/entrar?next="; exit 1; }

if grep -qi 'authentik' "${CONF}"; then
  echo "FAIL: nginx still references authentik"
  exit 1
fi

# Services of the WhatsApp channel. Networks are listed under "networks:" of the block.
service_block() {
  echo "${output}" | awk -v hdr="  $1:" '
    $0 == hdr { found=1; print; next }
    found && /^  [a-zA-Z0-9_-]+:/ { exit }
    found { print }
  '
}

# Names under the "networks:" key of a service block (4-space-indented list).
service_networks() {
  echo "$1" | awk '
    /^    networks:/ { found=1; next }
    found && /^      [a-zA-Z0-9_-]+:/ { sub(/:.*/, ""); gsub(/ /, ""); print; next }
    found && /^    [a-zA-Z0-9_-]+:/ { exit }
  ' | sort | tr '\n' ' '
}

evolution_block="$(service_block evolution)"
[[ -n "${evolution_block}" ]] || { echo "FAIL: missing evolution service"; exit 1; }
if postgres_publishes_port "${evolution_block}"; then
  echo "FAIL: evolution service has host port mapping"
  exit 1
fi
grep -qE 'image: evoapicloud/evolution-api:v2\.[0-9]+\.[0-9]+$' <<<"${evolution_block}" || { echo "FAIL: evolution image is not pinned to a v2 tag"; exit 1; }
if grep -q 'latest' <<<"${evolution_block}"; then
  echo "FAIL: evolution uses latest"
  exit 1
fi
grep -q 'DATABASE_SAVE_DATA_NEW_MESSAGE: "true"' <<<"${evolution_block}" || { echo "FAIL: evolution does not save new messages"; exit 1; }
grep -q 'DATABASE_SAVE_DATA_INSTANCE: "true"' <<<"${evolution_block}" || { echo "FAIL: evolution does not persist instances in the database"; exit 1; }
grep -q 'target: /evolution/instances' <<<"${evolution_block}" || { echo "FAIL: evolution has no volume on /evolution/instances"; exit 1; }
[[ "$(service_networks "${evolution_block}")" == "whatsapp " ]] || { echo "FAIL: evolution must be only on network whatsapp"; exit 1; }

whatsapp_block="$(service_block whatsapp)"
[[ -n "${whatsapp_block}" ]] || { echo "FAIL: missing whatsapp service"; exit 1; }
if postgres_publishes_port "${whatsapp_block}"; then
  echo "FAIL: whatsapp service has host port mapping"
  exit 1
fi
grep -q '/whatsapp/api/health' <<<"${whatsapp_block}" || { echo "FAIL: whatsapp missing healthcheck /whatsapp/api/health"; exit 1; }
[[ "$(service_networks "${whatsapp_block}")" == "intranet whatsapp " ]] || { echo "FAIL: whatsapp must be on intranet and whatsapp"; exit 1; }

[[ "$(service_networks "${postgres_block}")" == "intranet whatsapp " ]] || { echo "FAIL: postgres must be on intranet and whatsapp"; exit 1; }

if grep -q 'location /whatsapp/' "${CONF}"; then
  echo "FAIL: nginx must not expose /whatsapp/"
  exit 1
fi

echo "OK compose.test.sh"
exit 0