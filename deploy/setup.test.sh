#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SETUP_SRC="$ROOT/deploy/setup.sh"
UPDATE_SRC="$ROOT/deploy/update.sh"

# --- 1. setup.sh ---
tmpdir_a="$(mktemp -d)"
tmpdir_b=""
trap 'rm -rf "$tmpdir_a" ${tmpdir_b:+"$tmpdir_b"} 2>/dev/null' EXIT
mkdir -p "$tmpdir_a/deploy"
cp "$SETUP_SRC" "$tmpdir_a/deploy/setup.sh"

if INTRANET_IP=10.0.0.8 AUTH_ADMIN_PASSWORD=short bash "$tmpdir_a/deploy/setup.sh" >/dev/null 2>&1; then
  echo "setup: expected refusal of a password under 8 characters" >&2
  exit 1
fi
[[ ! -e "$tmpdir_a/deploy/.env" ]] || { echo "setup: .env written for a short password" >&2; exit 1; }

out="$(INTRANET_IP=10.0.0.8 AUTH_ADMIN_PASSWORD=secret12 bash "$tmpdir_a/deploy/setup.sh" 2>&1)"
status=$?
[[ $status -eq 0 ]] || { echo "setup: expected exit 0, got $status" >&2; echo "$out"; exit 1; }

mode="$(stat -c %a "$tmpdir_a/deploy/.env")"
[[ "$mode" == "600" ]] || { echo "setup: expected mode 600, got $mode" >&2; exit 1; }

grep -qx 'INTRANET_IP=10.0.0.8' "$tmpdir_a/deploy/.env" || {
  echo "setup: INTRANET_IP line mismatch" >&2
  exit 1
}

postgres_pw="$(grep '^POSTGRES_PASSWORD=' "$tmpdir_a/deploy/.env" | cut -d= -f2-)"
session_secret="$(grep '^SESSION_SECRET=' "$tmpdir_a/deploy/.env" | cut -d= -f2-)"
[[ -n "$postgres_pw" ]] || { echo "setup: POSTGRES_PASSWORD empty" >&2; exit 1; }
[[ -n "$session_secret" ]] || { echo "setup: SESSION_SECRET empty" >&2; exit 1; }
auth_db_pw="$(grep '^AUTH_DB_PASSWORD=' "$tmpdir_a/deploy/.env" | cut -d= -f2-)"
[[ -n "$auth_db_pw" ]] || { echo "setup: AUTH_DB_PASSWORD empty" >&2; exit 1; }
for v in EVOLUTION_DB_PASSWORD WHATSAPP_DB_PASSWORD EVOLUTION_API_KEY WHATSAPP_WEBHOOK_TOKEN WHATSAPP_INTERNAL_TOKEN; do
  [[ -n "$(grep "^${v}=" "$tmpdir_a/deploy/.env" | cut -d= -f2-)" ]] || { echo "setup: ${v} empty or missing" >&2; exit 1; }
done
if grep -qE 'AUTHENTIK|OIDC' "$tmpdir_a/deploy/.env"; then
  echo "setup: .env still has AUTHENTIK/OIDC keys" >&2
  exit 1
fi

if grep -qF "$postgres_pw" <<<"$out"; then
  echo "setup: stdout leaked POSTGRES_PASSWORD" >&2
  exit 1
fi

saved="$(cat "$tmpdir_a/deploy/.env")"
err="$(INTRANET_IP=10.0.0.8 AUTH_ADMIN_PASSWORD=secret12 bash "$tmpdir_a/deploy/setup.sh" 2>&1 >/dev/null)" || status=$?
status=${status:-0}
[[ $status -ne 0 ]] || { echo "setup: second run expected non-zero exit" >&2; exit 1; }
grep -q 'já existe' <<<"$err" || { echo "setup: stderr missing já existe" >&2; echo "$err"; exit 1; }
[[ "$(cat "$tmpdir_a/deploy/.env")" == "$saved" ]] || {
  echo "setup: .env changed on second run" >&2
  exit 1
}

# --- 2. update.sh ---
tmpdir_b="$(mktemp -d)"
mkdir -p "$tmpdir_b/deploy/backups"
git -C "$tmpdir_b" init -q
cp "$UPDATE_SRC" "$tmpdir_b/deploy/update.sh"
printf 'services: {}\n' >"$tmpdir_b/deploy/compose.yml"
umask 077
printf 'INTRANET_IP=10.0.0.8\nPOSTGRES_PASSWORD=test\n' >"$tmpdir_b/deploy/.env"
chmod 600 "$tmpdir_b/deploy/.env"
env_before="$(cat "$tmpdir_b/deploy/.env")"

for n in 1 2 3 4 5 6; do
  f="$tmpdir_b/deploy/backups/auth-2000010100000${n}.sql"
  printf 'old %s\n' "$n" >"$f"
  touch -d "2000-01-0${n} 00:00:00" "$f"
done

fakebin="$(mktemp -d)"
cat >"$fakebin/docker" <<'FAKE'
#!/usr/bin/env bash
args=("$@")
joined="${args[*]}"
if [[ "$joined" == *exec* ]]; then
  # Like real Compose: exec fails until postgres was started.
  [[ -f "$(dirname "$0")/pg-up" ]] || { echo 'service "postgres" is not running' >&2; exit 1; }
  if [[ "$joined" == *-tAc* ]]; then
    echo "$joined" | grep -o 'SELECT 1.*\|CREATE DATABASE [a-z]* OWNER [a-z]*' >>"$FAKE_LOG"
    [[ "$joined" == *pg_roles* && -n "${FAKE_ROLE_EXISTS:-}" ]] && echo 1
    exit 0
  fi
  if [[ "$joined" == *psql* ]]; then
    cat >>"$FAKE_LOG"
    exit 0
  fi
  for a in "${args[@]}"; do
    if [[ "$a" == --dbname=* ]]; then
      echo "dump ${a#--dbname=}"
      exit 0
    fi
  done
  echo "exec without --dbname=" >&2
  exit 1
fi
if [[ "$joined" == *up* ]] && [[ "$joined" == *-d* ]]; then
  [[ "${args[-1]}" == postgres ]] && touch "$(dirname "$0")/pg-up"
  exit 0
fi
if [[ "$joined" == *ps* ]]; then
  echo unhealthy
  exit 0
fi
printf '%s\n' "${args[@]}" >&2
exit 1
FAKE
chmod +x "$fakebin/docker"

export FAKE_LOG="$tmpdir_b/psql.log"
combined="$(
  INTRANET_SKIP_PULL=1 PATH="$fakebin:$PATH" bash "$tmpdir_b/deploy/update.sh" 2>&1
)" || upd_status=$?
upd_status=${upd_status:-0}
[[ $upd_status -eq 1 ]] || { echo "update: expected exit 1, got $upd_status" >&2; echo "$combined"; exit 1; }
grep -q 'deploy/backups/' <<<"$combined" || {
  echo "update: output missing deploy/backups/" >&2
  echo "$combined"
  exit 1
}

# Old lines kept byte for byte, the 5 new variables appended with values.
head -n "$(wc -l <<<"$env_before")" "$tmpdir_b/deploy/.env" | cmp -s - <(printf '%s\n' "$env_before") || {
  echo "update: existing .env lines changed" >&2
  exit 1
}
for v in EVOLUTION_DB_PASSWORD WHATSAPP_DB_PASSWORD EVOLUTION_API_KEY WHATSAPP_WEBHOOK_TOKEN WHATSAPP_INTERNAL_TOKEN; do
  [[ "$(grep -c "^${v}=" "$tmpdir_b/deploy/.env")" -eq 1 ]] || { echo "update: ${v} not appended exactly once" >&2; exit 1; }
  [[ -n "$(grep "^${v}=" "$tmpdir_b/deploy/.env" | cut -d= -f2-)" ]] || { echo "update: ${v} empty" >&2; exit 1; }
done
for db in evolution whatsapp; do
  grep -q "CREATE DATABASE ${db} OWNER ${db}" "$FAKE_LOG" || { echo "update: ${db} database not created" >&2; exit 1; }
  [[ -f "$(find "$tmpdir_b/deploy/backups" -name "${db}-*.sql" | head -n1)" ]] || { echo "update: no ${db} dump" >&2; exit 1; }
done

count="$(find "$tmpdir_b/deploy/backups" -maxdepth 1 -type f -name 'auth-*.sql' | wc -l)"
[[ "$count" -eq 5 ]] || { echo "update: expected 5 auth backups, got $count" >&2; exit 1; }

found_dump=0
while IFS= read -r f; do
  if grep -qx 'dump auth' "$f"; then
    found_dump=1
    break
  fi
done < <(find "$tmpdir_b/deploy/backups" -maxdepth 1 -type f -name 'auth-*.sql')
[[ $found_dump -eq 1 ]] || { echo "update: no dump auth line" >&2; exit 1; }

# Role exists but database is missing (half-finished earlier run): only the database is created.
: >"$FAKE_LOG"
FAKE_ROLE_EXISTS=1 INTRANET_SKIP_PULL=1 PATH="$fakebin:$PATH" bash "$tmpdir_b/deploy/update.sh" >/dev/null 2>&1 || true
for db in evolution whatsapp; do
  grep -q "CREATE DATABASE ${db} OWNER ${db}" "$FAKE_LOG" || { echo "update: ${db} database not created when role exists" >&2; exit 1; }
done
if grep -q 'CREATE USER' "$FAKE_LOG"; then
  echo "update: CREATE USER ran although the role exists" >&2
  exit 1
fi

rm -rf "$fakebin"

echo OK setup.test.sh