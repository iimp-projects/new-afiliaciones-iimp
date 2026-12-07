#!/usr/bin/env bash
set -Eeuo pipefail

# Ejecutor del worker de tareas post-voucher (recuperación de cobertura/vigencia/
# carnet/correos). Reutiliza el contenedor de la app y el endpoint interno
# protegido por OPS_WORKER_TOKEN. Ver service/timer systemd.
#
# Requisitos: la variable OPS_WORKER_TOKEN debe existir en el env de la app
# (mismo valor que usa la app) y el contenedor debe exponer el puerto interno.

APP_CONTAINER="${PIN_APP_CONTAINER:-afiliaciones-qa-app-1}"
APP_ENV_FILE="${PIN_ENV_FILE:-/opt/afiliaciones-qa/app.env}"
APP_PORT="${PIN_APP_PORT:-3000}"
LOCK_FILE="${PIN_LOCK_FILE:-/var/lock/afiliaciones-post-voucher.lock}"

TOKEN="$(sudo grep -m1 '^OPS_WORKER_TOKEN=' "$APP_ENV_FILE" 2>/dev/null | cut -d= -f2- || true)"
if [[ -z "${TOKEN:-}" ]]; then
  echo "[post-voucher] OPS_WORKER_TOKEN no configurado en $APP_ENV_FILE; se omite." >&2
  exit 0
fi

if command -v flock >/dev/null 2>&1; then
  exec 9>"$LOCK_FILE" || { echo "[post-voucher] no se pudo abrir lock" >&2; exit 4; }
  flock -n 9 || { echo "[post-voucher] ejecución en curso; se omite." >&2; exit 0; }
fi

exec sudo docker exec -e OPS_TOKEN="$TOKEN" "$APP_CONTAINER" sh -c \
  "wget -qO- --header=\"Authorization: Bearer \$OPS_TOKEN\" --post-data=\"\" \"http://127.0.0.1:${APP_PORT}/api/internal/post-voucher\""
