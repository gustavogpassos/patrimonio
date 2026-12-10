#!/usr/bin/env bash
# The old standalone updater must not take the service down when it pulls the intranet version.
set -euo pipefail

fail() { printf 'FAIL: %s\n' "$*" >&2; exit 1; }

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t

# origin: commit A is the standalone layout, commit B is this repository's install.sh.
git init -q -b main "$TMP/work"
mkdir -p "$TMP/work/src/server"
printf 'old' >"$TMP/work/src/server/index.ts"
printf 'old installer' >"$TMP/work/install.sh"
git -C "$TMP/work" add -A
git -C "$TMP/work" commit -q -m A
git clone -q --bare "$TMP/work" "$TMP/origin.git"
git clone -q "$TMP/origin.git" "$TMP/opt"
old_sha="$(git -C "$TMP/opt" rev-parse HEAD)"
mkdir -p "$TMP/opt/data"
printf 'dados' >"$TMP/opt/data/patrimonio.db"

git -C "$TMP/work" rm -q -r src
cp "$ROOT/install.sh" "$TMP/work/install.sh"
git -C "$TMP/work" add -A
git -C "$TMP/work" commit -q -m B
git -C "$TMP/work" push -q "$TMP/origin.git" main

# What the old install.sh does before handing over to the downloaded one.
git -C "$TMP/opt" fetch -q origin main
git -C "$TMP/opt" checkout -q -f -B main origin/main
[[ ! -e "$TMP/opt/src/server/index.ts" ]] || fail "setup: new layout expected"

if out="$(PATRIMONIO_INNER=1 PATRIMONIO_DIR="$TMP/opt" bash "$TMP/opt/install.sh" 2>&1)"; then
  fail "legacy update must exit non-zero"
fi
[[ "$(git -C "$TMP/opt" rev-parse HEAD)" == "$old_sha" ]] || fail "clone not restored to the running version"
[[ "$(cat "$TMP/opt/src/server/index.ts")" == old ]] || fail "standalone files not restored"
[[ "$(cat "$TMP/opt/data/patrimonio.db")" == dados ]] || fail "database changed"
grep -q 'docs/intranet.md' <<<"$out" || fail "migration guide missing: $out"

# A direct run (new machine, curl | bash) only prints the guide.
if out="$(bash -s <"$ROOT/install.sh" 2>&1)"; then
  fail "direct run must exit non-zero"
fi
grep -q 'docs/intranet.md' <<<"$out" || fail "direct run: guide missing"

printf 'OK install.test.sh\n'
