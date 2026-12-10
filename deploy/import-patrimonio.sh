#!/usr/bin/env bash
# Imports, once, the SQLite database of a standalone patrimônio install into the intranet Postgres.
#   bash deploy/import-patrimonio.sh /opt/patrimonio/data/patrimonio.db
# The source file is only read. Stop the old service first so no write is lost.
set -euo pipefail

DEPLOY="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
COMPOSE=(docker compose -f "$DEPLOY/compose.yml" --env-file "$DEPLOY/.env")

src="${1:-}"
if [[ -z "$src" || ! -f "$src" ]]; then
  echo "Uso: bash deploy/import-patrimonio.sh <caminho do patrimonio.db>" >&2
  exit 1
fi

# The -wal file holds writes not yet merged into the .db; copy it along.
stage="$(mktemp -d -t import-XXXXXXXX)"
trap 'rm -rf "$stage"' EXIT
for suffix in "" -wal -shm; do
  [[ -f "${src}${suffix}" ]] && cp "${src}${suffix}" "$stage/patrimonio.db${suffix}"
done

# Same unique name inside the container, so two runs never share a directory.
dest="/tmp/$(basename "$stage")"
"${COMPOSE[@]}" cp "$stage" "patrimonio:$dest"
"${COMPOSE[@]}" exec -T patrimonio bun src/db/import-sqlite.ts "$dest/patrimonio.db"
