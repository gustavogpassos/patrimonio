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

# --- Intranet install and update ---
# Stubs: id reports root, docker logs calls and fails `compose version` until "installed",
# curl serves a get.docker.com stand-in that installs the docker stub, git clone fakes a checkout.
B="$TMP/bin"
mkdir -p "$B"
cat >"$B/id" <<'STUB'
#!/usr/bin/env bash
if [[ "${1:-}" == -u ]]; then echo 0; else exec /usr/bin/id "$@"; fi
STUB
cat >"$TMP/docker-ok" <<STUB
#!/usr/bin/env bash
printf 'docker %s\n' "\$*" >>"$TMP/calls"
# A Postgres volume from an earlier install exists only when the test creates \$TMP/leftover.
if [[ "\$1 \$2" == "volume inspect" && ! -e "$TMP/leftover" ]]; then exit 1; fi
STUB
cat >"$B/docker" <<'STUB'
#!/usr/bin/env bash
exit 1
STUB
# curl: `-o <file>` downloads the apt key; otherwise it serves a get.docker.com stand-in.
cat >"$B/curl" <<STUB
#!/usr/bin/env bash
printf 'curl %s\n' "\$*" >>"$TMP/calls"
args=("\$@")
for i in "\${!args[@]}"; do
  if [[ "\${args[\$i]}" == -o ]]; then printf 'KEY' >"\${args[\$((i + 1))]}"; exit 0; fi
done
printf 'cp "%s" "%s"\n' "$TMP/docker-ok" "$B/docker"
STUB
cat >"$B/apt-get" <<STUB
#!/usr/bin/env bash
printf 'apt-get %s\n' "\$*" >>"$TMP/calls"
if [[ "\$*" == *docker-compose-plugin* ]]; then cp "$TMP/docker-ok" "$B/docker"; fi
STUB
cat >"$B/dpkg" <<'STUB'
#!/usr/bin/env bash
echo amd64
STUB
# /etc/os-release of Linux Mint 22 (Ubuntu 24.04 base).
cat >"$TMP/os-release-mint" <<'OS'
NAME="Linux Mint"
VERSION="22.1 (Xia)"
ID=linuxmint
ID_LIKE="ubuntu debian"
VERSION_CODENAME=xia
UBUNTU_CODENAME=noble
OS
mkdir -p "$TMP/apt/sources.list.d"
cat >"$B/systemctl" <<'STUB'
#!/usr/bin/env bash
exit 0
STUB
cat >"$B/git" <<STUB
#!/usr/bin/env bash
printf 'git %s\n' "\$*" >>"$TMP/calls"
if [[ "\$1" == clone ]]; then
  dest="\${@: -1}"
  mkdir -p "\$dest/deploy"
  cp -r "$TMP/fake/deploy/." "\$dest/deploy/"
fi
STUB
chmod +x "$B"/* "$TMP/docker-ok"

# A checkout whose deploy scripts only record that they ran.
mkdir -p "$TMP/fake/deploy"
printf 'services: {}\n' >"$TMP/fake/deploy/compose.yml"
cat >"$TMP/fake/deploy/setup.sh" <<STUB
#!/usr/bin/env bash
read -r ip
printf 'INTRANET_IP=%s\n' "\$ip" >"\$(dirname "\$0")/.env"
printf 'setup %s\n' "\$ip" >>"$TMP/calls"
STUB
cat >"$TMP/fake/deploy/update.sh" <<STUB
#!/usr/bin/env bash
printf 'update\n' >>"$TMP/calls"
STUB

if out="$(bash "$ROOT/install.sh" 2>&1)"; then
  fail "non-root run must exit non-zero"
fi
grep -q 'sudo' <<<"$out" || fail "non-root: sudo hint missing: $out"

# Docker missing and the answer is no: abort before touching anything.
printf 'n\n' >"$TMP/tty"
if out="$(PATH="$B:$PATH" INTRANET_TTY="$TMP/tty" INTRANET_DIR="$TMP/new" bash -s <"$ROOT/install.sh" 2>&1)"; then
  fail "refusing docker must exit non-zero"
fi
grep -q 'Docker' <<<"$out" || fail "refusal: docker message missing: $out"
[[ ! -e "$TMP/calls" ]] || fail "refusal: something ran: $(cat "$TMP/calls")"
[[ ! -e "$TMP/new" ]] || fail "refusal: install dir created"

# Docker missing, answer yes, fresh Linux Mint (curl | bash): Docker's Ubuntu repository for the
# base release, then clone, setup, up. get.docker.com would pick Debian's and break apt.
printf 's\n10.1.2.3\n' >"$TMP/tty"
mint_env=(PATH="$B:$PATH" INTRANET_TTY="$TMP/tty" INTRANET_OS_RELEASE="$TMP/os-release-mint" INTRANET_APT_DIR="$TMP/apt")
env "${mint_env[@]}" INTRANET_DIR="$TMP/new" bash -s <"$ROOT/install.sh" >/dev/null 2>&1 \
  || fail "fresh install exited non-zero: $(cat "$TMP/calls")"
grep -qx "deb \[arch=amd64 signed-by=$TMP/apt/keyrings/docker.asc\] https://download.docker.com/linux/ubuntu noble stable" \
  "$TMP/apt/sources.list.d/docker.list" || fail "wrong docker repo: $(cat "$TMP/apt/sources.list.d/docker.list" 2>&1)"
grep -q '^curl .*download.docker.com/linux/ubuntu/gpg' "$TMP/calls" || fail "ubuntu key not fetched: $(cat "$TMP/calls")"
grep -q '^apt-get install -y docker-ce .*docker-compose-plugin' "$TMP/calls" || fail "docker not installed: $(cat "$TMP/calls")"
grep -q 'get.docker.com' "$TMP/calls" && fail "used get.docker.com on an apt system"
grep -q "^git clone .* $TMP/new\$" "$TMP/calls" || fail "repo not cloned: $(cat "$TMP/calls")"
grep -q '^setup 10.1.2.3$' "$TMP/calls" || fail "setup did not read the terminal: $(cat "$TMP/calls")"
grep -q "^docker compose -f $TMP/new/deploy/compose.yml --env-file $TMP/new/deploy/.env up -d --build --wait" "$TMP/calls" \
  || fail "stack not started: $(cat "$TMP/calls")"
grep -q '^update$' "$TMP/calls" && fail "fresh install ran update"

# Second run, from inside the install: docker present, .env present -> update only.
cp "$ROOT/install.sh" "$TMP/new/install.sh"
: >"$TMP/calls"
PATH="$B:$PATH" INTRANET_TTY=/dev/null bash "$TMP/new/install.sh" >/dev/null 2>&1 || fail "update run exited non-zero"
grep -q '^update$' "$TMP/calls" || fail "update not run: $(cat "$TMP/calls")"
grep -qE '^(curl|git clone|setup)' "$TMP/calls" && fail "update run reinstalled: $(cat "$TMP/calls")"

# Install directory deleted, Postgres volume left behind: refuse before setup writes new passwords.
: >"$TMP/calls"
touch "$TMP/leftover"
printf '10.1.2.3\n' >"$TMP/tty"
if out="$(PATH="$B:$PATH" INTRANET_TTY="$TMP/tty" INTRANET_DIR="$TMP/new3" bash -s <"$ROOT/install.sh" 2>&1)"; then
  fail "install over a leftover volume must exit non-zero"
fi
grep -q 'apagar-dados' <<<"$out" || fail "leftover volume: uninstall hint missing: $out"
grep -qE '^(setup|docker compose .* up)' "$TMP/calls" && fail "leftover volume: setup or up ran: $(cat "$TMP/calls")"
[[ ! -e "$TMP/new3/deploy/.env" ]] || fail "leftover volume: .env written"
rm "$TMP/leftover"

# Without /etc/os-release (or apt), Docker comes from get.docker.com.
printf '#!/usr/bin/env bash\nexit 1\n' >"$B/docker"
: >"$TMP/calls"
printf 's\n10.1.2.3\n' >"$TMP/tty"
PATH="$B:$PATH" INTRANET_TTY="$TMP/tty" INTRANET_OS_RELEASE="$TMP/none" INTRANET_DIR="$TMP/new2" bash -s <"$ROOT/install.sh" >/dev/null 2>&1 \
  || fail "get.docker.com install exited non-zero: $(cat "$TMP/calls")"
grep -q '^curl .*get.docker.com' "$TMP/calls" || fail "get.docker.com not used: $(cat "$TMP/calls")"

printf 'OK install.test.sh\n'
