#!/bin/bash
set -euo pipefail

# =============================================================================
# Bootstrap PROD Afiliaciones (idempotente, sin secretos hardcodeados).
#
# Flujo de una EC2 nueva:
#   instance role â†’ SSM Parameter Store (GetParametersByPath, SecureString+String)
#   â†’ construye /opt/afiliaciones-prod/app.env (chmod 600)
#   â†’ ECR login â†’ docker pull â†’ docker run (--restart unless-stopped)
#   â†’ espera health local /api/health/live.
#
# Seguridad:
#   - Nunca imprime secretos (no set -x; solo nombres de variables en errores).
#   - Los secretos llegan por SSM vÃ­a instance role; no viajan por user_data,
#     launch template, Dockerfile ni build args.
# =============================================================================

LOG=/var/log/afiliaciones-prod-bootstrap.log
exec > >(tee -a "$LOG") 2>&1

log() { echo "[$(date -u +%FT%TZ)] $*"; }

# --- valores NO sensibles inyectados por Terraform (templatefile) ---
REGION="${region}"
NAMESPACE="${parameter_namespace}"
BUCKET="${bucket}"
IMAGE="${ecr_repository_url}:${image_tag}"
WALLET_IMAGE="${wallet_image}"
APP_PORT="${app_port}"
REGISTRY="${registry}"

ENV_FILE=/opt/afiliaciones-prod/app.env
WALLET_ENV_FILE=/opt/afiliaciones-prod/wallet-worker.env
APP_DIR=/opt/afiliaciones-prod
CONTAINER=afiliaciones-prod-app

log "Bootstrap PROD iniciado (region=$REGION namespace=$NAMESPACE bucket=$BUCKET image=$IMAGE)"

# 1) Dependencias mÃ­nimas + Docker habilitado
dnf update -y
dnf install -y docker awscli jq
systemctl enable --now docker

mkdir -p "$APP_DIR"
touch "$ENV_FILE"

# 2) Obtener config/secrets desde SSM (con retries) y construir app.env.
#    Idempotente: regenera el archivo en cada ejecuciÃ³n.
ssm_ok=0
for attempt in 1 2 3 4 5 6; do
  if json=$(aws ssm get-parameters-by-path \
        --path "$NAMESPACE" \
        --recursive \
        --with-decryption \
        --max-items 200 \
        --output json 2>>"$LOG"); then
    ssm_ok=1
    break
  fi
  log "RETRY SSM $attempt/6"
  sleep 5
done

if [ "$ssm_ok" -ne 1 ]; then
  log "FATAL: no se pudo obtener config/secretos desde SSM ($NAMESPACE)"
  exit 1
fi

# Escribir app.env desde cero
: > "$ENV_FILE"

# Config no sensible que NO vive en SSM (proveniente del bootstrap)
printf 'AWS_DEFAULT_REGION=%s\n' "$REGION" >> "$ENV_FILE"
printf 'AWS_REGION=%s\n' "$REGION" >> "$ENV_FILE"
printf 'AWS_BUCKET=%s\n' "$BUCKET" >> "$ENV_FILE"

# ParÃ¡metros SSM â†’ variables de entorno (kebab-case/UPPER_SNAKE â†’ UPPER_SNAKE).
# Se usa jq por registro, sin delimitadores frÃ¡giles ni echo de valores.
echo "$json" | jq -c '.Parameters[]' | while IFS= read -r param; do
  full=$(printf '%s' "$param" | jq -r '.Name')
  name=$(basename "$full")
  value=$(printf '%s' "$param" | jq -r '.Value')
  env_name=$(printf '%s' "$name" | tr '[:lower:]-' '[:upper:]_')
  printf '%s=%s\n' "$env_name" "$value" >> "$ENV_FILE"
done

chmod 600 "$ENV_FILE"
chown root:root "$ENV_FILE"

# 2.1) Entorno reducido para el worker: solo DB y variables Wallet.
{
  printf 'NODE_ENV=production\n'
  grep -E '^(DATABASE_URL|CARD_|GOOGLE_WALLET_|APPLE_WALLET_)=' "$ENV_FILE" || true
} > "$WALLET_ENV_FILE"
chmod 600 "$WALLET_ENV_FILE"
chown root:root "$WALLET_ENV_FILE"

# 3) Validar variables obligatorias (FAIL FAST, solo nombres, sin valores)
missing=""
for var in DATABASE_URL AUTH_SECRET PAYMENT_AUTH_SECRET JWT_SECRET; do
  if ! grep -q "^$var=" "$ENV_FILE"; then
    missing="$missing $var"
  fi
done
if [ -n "$missing" ]; then
  log "FATAL: variables requeridas ausentes en SSM:$missing"
  exit 1
fi

# Go-live requiere dominio HTTPS (create_dns=true); en bootstrap aÃºn pueden faltar.
if ! grep -q "^AUTH_URL=" "$ENV_FILE" || ! grep -q "^NEXT_PUBLIC_APP_URL=" "$ENV_FILE"; then
  log "WARN: AUTH_URL/NEXT_PUBLIC_APP_URL ausentes (go-live requiere create_dns=true + dominio HTTPS)"
fi

# 4) ECR login (con retries)
ecr_ok=0
for attempt in 1 2 3 4 5 6; do
  if aws ecr get-login-password --region "$REGION" 2>/dev/null \
       | docker login --username AWS --password-stdin "$REGISTRY" >/dev/null 2>&1; then
    ecr_ok=1
    break
  fi
  log "RETRY ECR login $attempt/6"
  sleep 5
done
if [ "$ecr_ok" -ne 1 ]; then
  log "FATAL: ECR login fallo"
  exit 1
fi

# 5) docker pull de la imagen exacta (con retries)
pull_ok=0
for attempt in 1 2 3 4 5 6; do
  if docker pull "$IMAGE" >/dev/null 2>&1; then
    pull_ok=1
    break
  fi
  log "RETRY docker pull $attempt/6"
  sleep 5
done
if [ "$pull_ok" -ne 1 ]; then
  log "FATAL: docker pull fallo ($IMAGE)"
  exit 1
fi

# 6) Reemplazar contenedor anterior de forma segura (idempotente)
docker rm -f "$CONTAINER" 2>/dev/null || true

docker run -d \
  --name "$CONTAINER" \
  --restart unless-stopped \
  --cap-add SYS_ADMIN \
  -p "$APP_PORT:3000" \
  --env-file "$ENV_FILE" \
  "$IMAGE"

log "Contenedor iniciado; esperando health local en :$APP_PORT/api/health/live"

# 6.2) Worker Wallet persistente (opcional, imagen inmutable con digest).
#      Un fallo del worker no debe impedir el arranque de la aplicaciÃ³n.
if [ -n "$WALLET_IMAGE" ]; then
  wallet_pull_ok=0
  for attempt in 1 2 3 4 5 6; do
    if docker pull "$WALLET_IMAGE" >/dev/null 2>&1; then
      wallet_pull_ok=1
      break
    fi
    log "RETRY wallet docker pull $attempt/6"
    sleep 5
  done

  if [ "$wallet_pull_ok" -eq 1 ]; then
    cat >/etc/systemd/system/afiliaciones-prod-wallet-sync.service <<UNIT
[Unit]
Description=Afiliaciones PROD Wallet sync worker
After=network-online.target docker.service
Requires=docker.service
Wants=network-online.target

[Service]
Type=simple
Restart=always
RestartSec=15
TimeoutStopSec=45
ExecStartPre=-/usr/bin/docker rm -f afiliaciones-prod-wallet-sync
ExecStart=/usr/bin/docker run --rm --name afiliaciones-prod-wallet-sync --user 1000:1000 --cap-drop=ALL --security-opt=no-new-privileges --cpus=0.25 --memory=256m --pids-limit=128 --tmpfs /tmp:rw,noexec,nosuid,size=64m --log-driver=journald --log-opt tag=afiliaciones-prod-wallet-sync --env-file /opt/afiliaciones-prod/wallet-worker.env "$WALLET_IMAGE" ./node_modules/.bin/tsx scripts/process-card-wallet-jobs-watch.ts
ExecStop=/usr/bin/docker stop -t 30 afiliaciones-prod-wallet-sync

[Install]
WantedBy=multi-user.target
UNIT
    systemctl daemon-reload
    if ! systemctl enable --now afiliaciones-prod-wallet-sync.service; then
      log "WARN: no se pudo iniciar afiliaciones-prod-wallet-sync.service"
    fi
    log "Worker Wallet habilitado: $WALLET_IMAGE"
  else
    log "WARN: no se pudo descargar la imagen Wallet; la aplicaciÃ³n continÃºa sin worker"
  fi
else
  log "WARN: wallet_image vacÃ­o; worker Wallet no instalado"
fi

# 6.5) systemd timer para el motor de envÃ­o masivo (server-side, sin sesiÃ³n/navegador).
#      Persistente en cada arranque/instancia nueva (no es instalaciÃ³n manual).
cat >/usr/local/bin/afiliaciones-campaign-send-tick.sh <<'SCRIPT'
#!/bin/bash
set -euo pipefail
REGION="$${AWS_REGION:-us-east-2}"
SECRET_PARAM="$${TICK_SECRET_PARAM:-/afiliaciones/prod/campaign-send-tick-secret}"
TICK_URL="$${TICK_URL:-http://127.0.0.1:3000/api/internal/campaign-send/tick}"
SECRET="$(aws ssm get-parameter --name "$SECRET_PARAM" --with-decryption --query Parameter.Value --output text --region "$REGION")"
curl -fsS -X POST "$TICK_URL" -H "x-campaign-send-tick-secret: $SECRET"
SCRIPT
chmod +x /usr/local/bin/afiliaciones-campaign-send-tick.sh

cat >/etc/systemd/system/afiliaciones-campaign-send-tick.service <<'UNIT'
[Unit]
Description=Afiliaciones campaign send tick (one-shot, server-side)
After=network-online.target docker.service
Requires=docker.service
Wants=network-online.target

[Service]
Type=oneshot
ExecStart=/usr/local/bin/afiliaciones-campaign-send-tick.sh
UNIT

cat >/etc/systemd/system/afiliaciones-campaign-send-tick.timer <<'TIMER'
[Unit]
Description=Run campaign send tick every 20 seconds

[Timer]
OnBootSec=30s
OnUnitActiveSec=20s
Persistent=false

[Install]
WantedBy=timers.target
TIMER

systemctl daemon-reload
systemctl enable --now afiliaciones-campaign-send-tick.timer

# 7) Esperar health local (hasta ~300s). Liveness = proceso vivo.
healthy=0
i=0
while [ "$i" -lt 60 ]; do
  if curl -fsS "http://127.0.0.1:$APP_PORT/api/health/live" >/dev/null 2>&1; then
    healthy=1
    break
  fi
  i=$((i + 1))
  sleep 5
done

if [ "$healthy" -eq 1 ]; then
  log "OK: health live responde"
  exit 0
fi

log "ERROR: health no respondio tras 300s"
exit 1
