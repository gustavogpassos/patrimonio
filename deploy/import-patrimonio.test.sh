#!/usr/bin/env bash
set -euo pipefail

fail() { printf 'FAIL: %s\n' "$*" >&2; exit 1; }

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

mkdir -p "$TMP/bin" "$TMP/old/data"
printf 'db' >"$TMP/old/data/patrimonio.db"
printf 'wal' >"$TMP/old/data/patrimonio.db-wal"

# docker stub: logs each call and snapshots the staged directory handed to `compose cp`.
cat >"$TMP/bin/docker" <<STUB
#!/usr/bin/env bash
printf '%s\n' "\$*" >>"$TMP/calls"
for arg in "\$@"; do
  if [[ -d "\$arg" ]]; then cp -r "\$arg" "$TMP/staged"; fi
done
STUB
chmod +x "$TMP/bin/docker"

if PATH="$TMP/bin:$PATH" bash "$ROOT/deploy/import-patrimonio.sh" "$TMP/nope.db" 2>/dev/null; then
  fail "missing file must be refused"
fi
[[ ! -e "$TMP/calls" ]] || fail "docker called for a missing file"

PATH="$TMP/bin:$PATH" bash "$ROOT/deploy/import-patrimonio.sh" "$TMP/old/data/patrimonio.db" || fail "import exited non-zero"

[[ "$(cat "$TMP/staged/patrimonio.db")" == db ]] || fail "db not staged"
[[ "$(cat "$TMP/staged/patrimonio.db-wal")" == wal ]] || fail "wal not staged"
grep -qE ' cp .* patrimonio:/tmp/import-[A-Za-z0-9]+$' "$TMP/calls" || fail "compose cp call missing: $(cat "$TMP/calls")"
grep -qE ' exec -T patrimonio bun src/db/import-sqlite.ts /tmp/import-[A-Za-z0-9]+/patrimonio.db$' "$TMP/calls" || fail "compose exec call missing: $(cat "$TMP/calls")"
[[ "$(cat "$TMP/old/data/patrimonio.db")" == db ]] || fail "source db changed"

printf 'OK import-patrimonio.test.sh\n'
