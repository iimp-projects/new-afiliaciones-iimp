#!/usr/bin/env bash
set -euo pipefail

# Wrapper one-shot del scheduler de alertas operativas.
# - flock no bloqueante: como máximo una ejecución simultánea.
# - Resuelve DATABASE_URL desde SSM sin imprimirlo.
# - Ejecuta la imagen sync-alerts conectada únicamente a la red de datos.
# - Propaga el exit code del contenedor.

LOCK_FILE="/var/lock/afiliaciones-sync-alerts.lock"
SYNC_IMAGE="${SYNC_IMAGE:?SYNC_IMAGE no definido}"
SYNC_NETWORK="${SYNC_NETWORK:-afiliaciones-qa_data}"
AWS_REGION="${AWS_REGION:-us-east-2}"
SSM_DATABASE_URL_NAME="${SSM_DATABASE_URL_NAME:-/afiliaciones/qa/database-url}"

exec 9>"${LOCK_FILE}"
if ! flock -n 9; then
  echo "[OPERATIONAL_ALERTS_SYNC] skip: otra sincronización sigue activa"
  exit 0
fi

DATABASE_URL="$(aws ssm get-parameter \
  --name "${SSM_DATABASE_URL_NAME}" \
  --with-decryption \
  --query 'Parameter.Value' \
  --output text \
  --region "${AWS_REGION}")"

echo "[OPERATIONAL_ALERTS_SYNC] run"
docker run --rm \
  --network "${SYNC_NETWORK}" \
  -e DATABASE_URL="${DATABASE_URL}" \
  "${SYNC_IMAGE}"
