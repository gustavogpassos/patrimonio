#!/usr/bin/env bash
# uninstall.sh keeps the data unless --apagar-dados is confirmed by typing "apagar".
set -euo pipefail

fail() { printf 'FAIL: %s\n' "$*" >&2; exit 1; }

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

mkdir -p "$TMP/bin" "$TMP/opt/deploy"
cp "$ROOT/deploy/uninstall.sh" "$TMP/opt/deploy/uninstall.sh"
cat >"$TMP/bin/docker" <<STUB
#!/usr/bin/env bash
printf 'docker %s\n' "\$*" >>"$TMP/calls"
if [[ "\$1 \$2" == "volume ls" ]]; then echo intranet_pgdata; fi
STUB
chmod +x "$TMP/bin/docker"
run() { PATH="$TMP/bin:$PATH" INTRANET_TTY="$TMP/tty" bash "$TMP/opt/deploy/uninstall.sh" "$@"; }
reset() { : >"$TMP/calls"; printf 'INTRANET_IP=1\n' >"$TMP/opt/deploy/.env"; }

# Default: containers down, data and .env kept.
reset
run >/dev/null 2>&1 || fail "plain run exited non-zero"
grep -qx 'docker compose -p intranet down --remove-orphans' "$TMP/calls" || fail "not taken down: $(cat "$TMP/calls")"
grep -q 'volume rm' "$TMP/calls" && fail "plain run removed volumes"
[[ -f "$TMP/opt/deploy/.env" ]] || fail "plain run removed .env"

# --apagar-dados without the confirmation word: nothing runs.
reset
printf 'sim\n' >"$TMP/tty"
run --apagar-dados >/dev/null 2>&1 && fail "unconfirmed purge exited zero"
[[ ! -s "$TMP/calls" ]] || fail "unconfirmed purge ran: $(cat "$TMP/calls")"
[[ -f "$TMP/opt/deploy/.env" ]] || fail "unconfirmed purge removed .env"

# --apagar-dados confirmed: volume and .env gone.
reset
printf 'apagar\n' >"$TMP/tty"
run --apagar-dados >/dev/null 2>&1 || fail "confirmed purge exited non-zero"
grep -qx 'docker volume rm intranet_pgdata' "$TMP/calls" || fail "volume not removed: $(cat "$TMP/calls")"
[[ ! -e "$TMP/opt/deploy/.env" ]] || fail "confirmed purge kept .env"

run --outro >/dev/null 2>&1 && fail "unknown option accepted"

printf 'OK uninstall.test.sh\n'
