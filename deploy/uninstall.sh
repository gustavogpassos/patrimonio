#!/usr/bin/env bash
# Takes the intranet down: removes its containers and network. The databases stay.
#   sudo bash /opt/intranet/deploy/uninstall.sh
#
# --apagar-dados also deletes the Postgres volume (every database) and deploy/.env, so the
# next install.sh starts clean. The code and deploy/backups stay. It works when the install
# directory was already deleted, straight from GitHub:
#   curl -fsSL https://raw.githubusercontent.com/gustavogpassos/patrimonio/main/deploy/uninstall.sh | sudo bash -s -- --apagar-dados
set -euo pipefail

PROJECT=intranet
# Read from the terminal, because under `curl | bash` stdin is the script.
TTY="${INTRANET_TTY:-/dev/tty}"

purge=0
case "${1:-}" in
  "") ;;
  --apagar-dados) purge=1 ;;
  *) echo "Uso: uninstall.sh [--apagar-dados]" >&2; exit 1 ;;
esac

if [[ -n "${BASH_SOURCE[0]:-}" && -f "${BASH_SOURCE[0]}" ]]; then
  dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
else
  dir="${INTRANET_DIR:-/opt/intranet}"
fi

if ((purge)); then
  printf 'Isto apaga TODOS os dados da intranet (usuários, patrimônio, chamados, wiki).\n' >&2
  printf 'Os dumps em %s/deploy/backups ficam. Digite apagar para confirmar: ' "$dir" >&2
  answer=""
  read -r answer <"$TTY" || true
  [[ "$answer" == apagar ]] || { echo "Cancelado. Nada foi alterado." >&2; exit 1; }
fi

# By project name, not compose.yml, so it works when the directory is gone.
docker compose -p "$PROJECT" down --remove-orphans

if ((purge)); then
  mapfile -t volumes < <(docker volume ls -q --filter "label=com.docker.compose.project=$PROJECT")
  if ((${#volumes[@]})); then
    docker volume rm "${volumes[@]}"
  fi
  rm -f "$dir/deploy/.env"
  echo "Intranet removida, com os dados. Instalar de novo: curl ... install.sh | sudo bash"
else
  echo "Intranet parada. Os dados continuam no volume ${PROJECT}_pgdata. Subir de novo: sudo $dir/install.sh"
fi
