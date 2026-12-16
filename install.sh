#!/usr/bin/env bash
# Installs or updates the intranet (auth, patrimônio, chamados, wiki) with Docker Compose.
#
# First time, on a Linux machine:
#   curl -fsSL https://raw.githubusercontent.com/gustavogpassos/patrimonio/main/install.sh | sudo bash
#
# Update, inside the install directory:
#   sudo ./install.sh
#
# The install goes to /opt/intranet (INTRANET_DIR overrides it). Docker is required;
# when it is missing the script offers to install it and stops if the answer is no.
set -euo pipefail

REPO_URL="https://github.com/gustavogpassos/patrimonio.git"
BRANCH="main"
# Questions are read from the terminal, because under `curl | bash` stdin is the script.
TTY="${INTRANET_TTY:-/dev/tty}"
OS_RELEASE="${INTRANET_OS_RELEASE:-/etc/os-release}"
APT_DIR="${INTRANET_APT_DIR:-/etc/apt}"

# Opened once on fd 3 and shared by every question, including deploy/setup.sh's.
open_tty() { { : <&3; } 2>/dev/null || exec 3<"$TTY"; }

log() { printf '==> %s\n' "$*"; }
die() { printf 'Erro: %s\n' "$*" >&2; exit 1; }

guide() {
  cat >&2 <<'MSG'
O patrimônio agora roda dentro da intranet (Docker Compose), junto com o login,
os chamados e a wiki. A instalação avulsa não recebe mais atualizações.

Para migrar esta instalação, siga "Migrar uma instalação avulsa do patrimônio"
em docs/intranet.md:
https://github.com/gustavogpassos/patrimonio/blob/main/docs/intranet.md
MSG
}

root=""
if [[ -n "${BASH_SOURCE[0]:-}" && -f "${BASH_SOURCE[0]}" ]]; then
  root="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
fi

# The old standalone updater (`sudo ./install.sh` of that version) downloads this
# version and then runs this file with PATRIMONIO_INNER=1 and PATRIMONIO_DIR=<clone>.
# Put the clone back on the commit it was running, so the service keeps working,
# and print the migration steps. Nothing else is touched.
if [[ "${PATRIMONIO_INNER:-}" == 1 && -n "$root" && "${PATRIMONIO_DIR:-}" == "$root" ]]; then
  owner="$(stat -c '%U' "$root")"
  git_owner() {
    if [[ "$(id -un)" == "$owner" ]]; then
      git -c "safe.directory=$root" -C "$root" "$@"
    else
      sudo -u "$owner" -H git -c "safe.directory=$root" -C "$root" "$@"
    fi
  }
  # The old updater's `checkout -f -B main origin/main` writes two reflog entries
  # pointing at the new commit; the first different one is the version it was running.
  head="$(git_owner rev-parse HEAD)"
  previous="$(git_owner reflog --format=%H 2>/dev/null | awk -v h="$head" '$0 != h { print; exit }' || true)"
  if [[ -n "$previous" ]] && git_owner cat-file -e "${previous}:src/server/index.ts" 2>/dev/null; then
    git_owner checkout -q -f -B main "$previous"
    printf 'Atualização interrompida. O código voltou para a versão que estava rodando (%s); o serviço e o banco não foram alterados.\n\n' "${previous:0:7}" >&2
  else
    printf 'Atualização interrompida. Não achei a versão anterior para restaurar; o banco data/patrimonio.db não foi alterado.\n\n' >&2
  fi
  guide
  exit 1
fi

[[ "$(id -u)" -eq 0 ]] || die "rode como root: sudo ./install.sh (ou curl ... | sudo bash)."

install_packages() {
  if command -v apt-get >/dev/null 2>&1; then
    apt-get update -y && apt-get install -y ca-certificates "$@"
  elif command -v dnf >/dev/null 2>&1; then
    dnf install -y ca-certificates "$@"
  else
    die "não reconheci o gerenciador de pacotes. Instale $* e rode de novo."
  fi
}

# "<ubuntu|debian> <codename>" of the release this distro is built on (Linux Mint -> Ubuntu,
# LMDE -> Debian). get.docker.com misreads derivatives: on Mint it set up Debian's
# repository and apt refused the packages.
docker_apt_repo() {
  (
    # shellcheck disable=SC1090
    . "$OS_RELEASE"
    if [[ "${ID:-}" == ubuntu || " ${ID_LIKE:-} " == *" ubuntu "* ]]; then
      printf 'ubuntu %s\n' "${UBUNTU_CODENAME:-${VERSION_CODENAME:-}}"
    elif [[ "${ID:-}" == debian || " ${ID_LIKE:-} " == *" debian "* ]]; then
      printf 'debian %s\n' "${DEBIAN_CODENAME:-${VERSION_CODENAME:-}}"
    fi
  )
}

install_docker() {
  local repo=""
  if command -v apt-get >/dev/null 2>&1 && [[ -r "$OS_RELEASE" ]]; then
    repo="$(docker_apt_repo)"
  fi
  if [[ ! "$repo" =~ ^(ubuntu|debian)\ [a-z]+$ ]]; then
    curl -fsSL https://get.docker.com | sh
    return
  fi
  # Docker's apt repository, as its docs describe for Ubuntu, Debian and their derivatives.
  local base="${repo% *}" codename="${repo#* }" key="$APT_DIR/keyrings/docker.asc"
  install -m 0755 -d "$APT_DIR/keyrings" "$APT_DIR/sources.list.d"
  curl -fsSL "https://download.docker.com/linux/$base/gpg" -o "$key"
  chmod a+r "$key"
  printf 'deb [arch=%s signed-by=%s] https://download.docker.com/linux/%s %s stable\n' \
    "$(dpkg --print-architecture)" "$key" "$base" "$codename" >"$APT_DIR/sources.list.d/docker.list"
  apt-get update
  apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin \
    || die "o apt não instalou o Docker. Se a máquina tem docker.io, containerd, runc ou podman-docker da distribuição, remova-os (sudo apt-get remove docker.io docker-compose podman-docker containerd runc) e rode de novo."
}

ensure_docker() {
  docker compose version >/dev/null 2>&1 && return 0
  printf 'O Docker (com o plugin compose) não está instalado. A intranet roda nele.\n' >&2
  printf 'Instalar agora pelo repositório oficial da Docker? [s/N] ' >&2
  local answer=""
  open_tty
  read -r answer <&3 || true
  [[ "$answer" =~ ^[sS] ]] || die "instalação cancelada: o Docker é necessário."
  command -v curl >/dev/null 2>&1 || install_packages curl
  log "Instalando o Docker"
  install_docker
  systemctl enable --now docker >/dev/null 2>&1 || true
  docker compose version >/dev/null 2>&1 || die "o Docker não ficou disponível depois da instalação."
}

ensure_docker

if [[ -n "$root" && -f "$root/deploy/compose.yml" ]]; then
  dir="$root"
else
  dir="${INTRANET_DIR:-/opt/intranet}"
  if [[ ! -f "$dir/deploy/compose.yml" ]]; then
    [[ ! -e "$dir" ]] || die "$dir já existe e não é uma instalação da intranet."
    command -v git >/dev/null 2>&1 || install_packages git
    log "Baixando o código em $dir"
    git clone --branch "$BRANCH" "$REPO_URL" "$dir"
  fi
fi

if [[ -f "$dir/deploy/.env" ]]; then
  log "Atualizando a intranet em $dir"
  exec bash "$dir/deploy/update.sh"
fi

# A volume left by a deleted install keeps that install's passwords (init.sh only runs on an
# empty volume), so the new .env could not log in to any database.
if docker volume inspect intranet_pgdata >/dev/null 2>&1; then
  die "existe o banco de uma instalação anterior (volume intranet_pgdata), sem o deploy/.env com as senhas dele. Recoloque esse .env em $dir/deploy/ ou apague os dados antigos: curl -fsSL https://raw.githubusercontent.com/gustavogpassos/patrimonio/main/deploy/uninstall.sh | sudo bash -s -- --apagar-dados"
fi

log "Configurando a intranet em $dir"
open_tty
bash "$dir/deploy/setup.sh" <&3
log "Subindo os serviços (a primeira vez demora alguns minutos)"
docker compose -f "$dir/deploy/compose.yml" --env-file "$dir/deploy/.env" up -d --build --wait --wait-timeout 600

ip="$(grep -m1 '^INTRANET_IP=' "$dir/deploy/.env" | cut -d= -f2-)"
cat <<MSG

Intranet no ar: http://${ip}/
Entre com o usuário admin e a senha informada acima.
Atualizar depois: sudo $dir/install.sh
Importar um patrimônio da instalação avulsa: sudo bash $dir/deploy/import-patrimonio.sh <patrimonio.db>
MSG
