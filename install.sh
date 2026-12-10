#!/usr/bin/env bash
# The standalone patrimônio install ended: the system now runs inside the intranet
# (deploy/, Docker Compose). This file stays at the historical URL to guide old installs.
#
# The old updater (`sudo ./install.sh` of the standalone version) downloads this
# version and then runs this file with PATRIMONIO_INNER=1 and PATRIMONIO_DIR=<clone>.
# In that case the clone goes back to the commit it was running, so the service
# keeps working, and the migration steps are printed. Nothing else is touched.
set -euo pipefail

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

guide
exit 1
