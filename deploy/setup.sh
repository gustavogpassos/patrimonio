#!/usr/bin/env bash
set -euo pipefail

DEPLOY="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ENV_FILE="$DEPLOY/.env"

if [[ -f "$ENV_FILE" ]]; then
  echo "Erro: deploy/.env já existe" >&2
  exit 1
fi

if [[ -z "${INTRANET_IP:-}" ]]; then
  read -r -p "INTRANET_IP: " INTRANET_IP
fi
if [[ -z "${AUTH_ADMIN_PASSWORD:-}" ]]; then
  read -r -s -p "AUTH_ADMIN_PASSWORD: " AUTH_ADMIN_PASSWORD
  printf '\n'
fi
if [[ -z "$INTRANET_IP" || -z "$AUTH_ADMIN_PASSWORD" ]]; then
  echo "Erro: INTRANET_IP e AUTH_ADMIN_PASSWORD são obrigatórios" >&2
  exit 1
fi
if ((${#AUTH_ADMIN_PASSWORD} < 8)); then
  echo "Erro: AUTH_ADMIN_PASSWORD precisa ter pelo menos 8 caracteres" >&2
  exit 1
fi

rand() {
  openssl rand -base64 "$1" | tr -d '\n'
}

hex24() {
  openssl rand -hex 24 | tr -d '\n'
}

hex32() {
  openssl rand -hex 32 | tr -d '\n'
}

POSTGRES_PASSWORD="$(hex24)"
AUTH_DB_PASSWORD="$(hex24)"
WIKI_DB_PASSWORD="$(hex24)"
PATRIMONIO_DB_PASSWORD="$(hex24)"
CHAMADOS_DB_PASSWORD="$(hex24)"
SESSION_SECRET="$(rand 32)"
EVOLUTION_DB_PASSWORD="$(hex24)"
WHATSAPP_DB_PASSWORD="$(hex24)"
EVOLUTION_API_KEY="$(hex32)"
WHATSAPP_WEBHOOK_TOKEN="$(hex32)"
WHATSAPP_INTERNAL_TOKEN="$(hex32)"

umask 077
{
  printf 'INTRANET_IP=%s\n' "$INTRANET_IP"
  printf 'POSTGRES_PASSWORD=%s\n' "$POSTGRES_PASSWORD"
  printf 'AUTH_ADMIN_PASSWORD=%s\n' "$AUTH_ADMIN_PASSWORD"
  printf 'AUTH_DB_PASSWORD=%s\n' "$AUTH_DB_PASSWORD"
  printf 'WIKI_DB_PASSWORD=%s\n' "$WIKI_DB_PASSWORD"
  printf 'PATRIMONIO_DB_PASSWORD=%s\n' "$PATRIMONIO_DB_PASSWORD"
  printf 'CHAMADOS_DB_PASSWORD=%s\n' "$CHAMADOS_DB_PASSWORD"
  printf 'SESSION_SECRET=%s\n' "$SESSION_SECRET"
  printf 'EVOLUTION_DB_PASSWORD=%s\n' "$EVOLUTION_DB_PASSWORD"
  printf 'WHATSAPP_DB_PASSWORD=%s\n' "$WHATSAPP_DB_PASSWORD"
  printf 'EVOLUTION_API_KEY=%s\n' "$EVOLUTION_API_KEY"
  printf 'WHATSAPP_WEBHOOK_TOKEN=%s\n' "$WHATSAPP_WEBHOOK_TOKEN"
  printf 'WHATSAPP_INTERNAL_TOKEN=%s\n' "$WHATSAPP_INTERNAL_TOKEN"
} >"$ENV_FILE"
chmod 600 "$ENV_FILE"
echo "deploy/.env gravado"