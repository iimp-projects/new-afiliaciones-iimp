# PROD DEPLOY RUNBOOK — Sistema de Afiliaciones IIMP

> Guía operativa para desplegar **cambios de aplicación** a PRODUCCIÓN (roll-forward / rollback).
> Enfocada en el flujo de **aplicación** (código → imagen → contenedor), **no** en el provisioning inicial de infraestructura.
>
> **Estado:** borrador para revisión. **Última actualización:** 2026-10-09.
> **Cuenta:** `564914947461` · **Región:** `us-east-2`.

---

## 0. Convenciones de este documento

Cada dato/comando lleva una marca:

- **[CONFIRMADO]** — verificado en el repositorio (código, Terraform, docs) o en AWS en modo lectura.
- **[POR VERIFICAR]** — no pudo confirmarse desde este repositorio; se indica cómo confirmarlo con un comando de solo lectura.
- **[RECOMENDACIÓN]** — buena práctica propuesta, aún no es un procedimiento oficial.
- **[PROHIBIDO]** — operación que no debe ejecutarse.

Ningún comando de este documento debe ejecutarse sin revisión humana. Los comandos de mutación
(`terraform apply`, `docker push`, `start-instance-refresh`) requieren aprobación explícita.

---

## 1. Contexto congelado (CONFIRMADO)

```text
ACCOUNT_ID            = 564914947461
REGION                = us-east-2
PROD_DOMAIN           = afiliaciones.iimp.org.pe
ECR_REPOSITORY        = afiliaciones-prod-app
ECR_URI               = 564914947461.dkr.ecr.us-east-2.amazonaws.com/afiliaciones-prod-app
ASG_NAME              = afiliaciones-prod-asg
LAUNCH_TEMPLATE       = afiliaciones-prod-lt-20261002165621212700000001  (ID lt-04bb85395e7b01700)
EC2_INSTANCE_ID       = i-09c17ad2dee484557
CONTAINER_NAME        = afiliaciones-prod-app
APP_PORT              = 3000
SSM_NAMESPACE         = /afiliaciones/prod
BOOTSTRAP_LOG         = /var/log/afiliaciones-prod-bootstrap.log
```

### Modelo de runtime (CONFIRMADO)

Producción **no** usa ECS, Docker Compose ni un documento SSM de despliegue. Corre así:

```
CloudFront → WAF → ALB → ASG (desired=1) → EC2 (t3.small) → Docker → Next.js standalone
                                                          └→ RDS PostgreSQL (Single-AZ)
```

- La EC2 se lanza con un **Launch Template** cuyo `user_data` embebe la imagen exacta:
  `IMAGE="<ECR_URI>:<tag>"` y ejecuta `docker run --name afiliaciones-prod-app ...`.
- El `user_data` (`infra/terraform/environments/prod/user_data.sh.tpl`) es **idempotente**:
  lee SSM (`/afiliaciones/prod/*`) → genera `/opt/afiliaciones-prod/app.env` (modo 600) →
  `aws ecr get-login-password | docker login` → `docker pull` → `docker run` → espera `/api/health/live`.
- La imagen se selecciona con la variable Terraform **`app_image_tag`** (`infra/terraform/environments/prod/variables.tf:82`),
  inyectada al `user_data` vía `templatefile` (`main.tf:298-306`).

### Imagen actual en producción (CONFIRMADO, 2026-10-09)

```text
TAG     = prod-f0abe87
DIGEST  = sha256:de01285a8793480e4acebf40e64593299517915b694d3bdd4e42b5af50459fcc
```

> Verificado en el Launch Template (versión `$Latest` = 29) y en ECR.

---

## 2. Preflight (solo lectura) — CONFIRMADO

Antes de cualquier cambio, confirmar identidad y entorno:

```bash
aws sts get-caller-identity                      # esperar Account 564914947461
git -C <repo> status --short                     # revisar working tree (ver §3)
git -C <repo> log --oneline -5                   # commit a desplegar
```

Confirmar que el repo está en el commit correcto y que no se arrastran cambios no deseados.
**Detenerse si** la cuenta no es `564914947461` o el working tree contiene cambios no versionados que no forman parte del release.

---

## 3. Cómo identificar la imagen actualmente desplegada (CONFIRMADO)

Hay tres vistas equivalentes; deben coincidir:

```bash
# 1) Qué imagen apunta el Launch Template (fuente de verdad del próximo arranque)
aws ec2 describe-launch-template-versions \
  --region us-east-2 \
  --launch-template-id lt-04bb85395e7b01700 \
  --versions '$Latest' \
  --query 'LaunchTemplateVersions[0].LaunchTemplateData.UserData' --output text \
  | base64 -d | grep -E 'IMAGE='

# 2) Imágenes inmutables publicadas en ECR (más recientes al final)
aws ecr describe-images \
  --region us-east-2 \
  --repository-name afiliaciones-prod-app \
  --query 'sort_by(imageDetails,&imagePushedAt)[].{tags:imageTags,digest:imageDigest,pushedAt:imagePushedAt}' \
  --output json

# 3) [POR VERIFICAR] Imagen real del contenedor en ejecución (requiere Session Manager)
#     aws ssm start-session --target i-09c17ad2dee484557
#     docker inspect afiliaciones-prod-app --format '{{.Config.Image}}'
```

**Regla:** el `tag` del Launch Template (`IMAGE=`) es lo que la próxima instancia ejecutará; el contenedor
en ejecución debe coincidir tras un instance-refresh completo.

---

## 4. Comparar producción contra el commit solicitado (CONFIRMADO)

```bash
CURRENT_TAG="prod-f0abe87"        # leer de §3.1
TARGET_SHA="<sha-corto>"          # commit a desplegar (p. ej. b87d3c4)

# qué hay entre el commit desplegado y el objetivo
git -C <repo> log --oneline "f0abe87..${TARGET_SHA}"    # sustituir f0abe87 por el SHA real del tag actual
```

El tag ECR embebe el SHA corto del commit (`prod-<sha>` o `prod-<sha>-<descripción>`), por lo que el
commit desplegado se deduce del tag. **Nunca** asumir paridad sin verificar; comparar el SHA del tag con
el SHA del commit solicitado.

---

## 5. Preparar releases aislados — RECOMENDACIÓN (patrón observado)

El working tree puede contener cambios no relacionados (módulos de pagos, scripts, tooling, etc.).
Para evitar publicar código no deseado, **construir desde una copia limpia del commit exacto**, no desde el working tree.

En este repositorio se observó el patrón de carpetas temporales `.tmp-prod-build-<sha>` y
`.tmp-prod-release-<sha>` (directorios **no versionados** en la raíz del repo). Mecánica sugerida
(no hay script oficial; validar antes de usar):

```bash
# [RECOMENDACIÓN] clonar/checkout limpio del commit objetivo en un directorio aislado
git clone <repo-url> .tmp-prod-release-${TARGET_SHA}
git -C .tmp-prod-release-${TARGET_SHA} checkout ${TARGET_SHA}
# construir y empujar DESDE ese directorio (ver §6 y §7)
```

Ventajas: aisla el release del working tree; permite reproducir builds; facilita rollback por tag.

---

## 6. Construir con Docker BuildKit y acceso a red (CONFIRMADO)

**Requisitos de red en el build (obligatorios):**
- `npm ci` descarga dependencias y **Puppeteer descarga Chromium** (stage `deps`).
- `next build` con **`next/font/google`** necesita conectividad para descargar fuentes.
- No bloquear egress a `registry.npmjs.org`, `github.com` (Puppeteer) ni `fonts.google.com`.

**Variables placeholder del build (CONFIRMADO en `Dockerfile`):** el stage `builder` requiere
`DATABASE_URL`, `AUTH_SECRET`, `JWT_SECRET`, `PAYMENT_AUTH_SECRET` **solo como placeholders** (no son secretos reales);
el build de producción ya los inyecta en la imagen de forma temporal.

**Build argument público:** `NEXT_PUBLIC_APP_URL` (por defecto `http://localhost:3000`). En PROD debe ser
`https://afiliaciones.iimp.org.pe`.

```bash
docker buildx build \
  --platform linux/amd64 \
  --build-arg NEXT_PUBLIC_APP_URL=https://afiliaciones.iimp.org.pe \
  -t afiliaciones-prod-app:prod-${TARGET_SHA} \
  .
```

- BuildKit es el builder por defecto en Docker moderno / `docker buildx`.
- `package.json` usa `npm run build` → `next build`; **Next.js 16 usa Turbopack por defecto**
  (no hace falta `--turbopack`; `next.config.ts` no lo deshabilita). `output: "standalone"` está fijado en `next.config.ts:19`.
- [POR VERIFICAR] confirmar `docker --version`/`docker buildx version` en la máquina de build; BuildKit está habilitado por defecto desde Docker 23+.

---

## 7. Publicar una imagen inmutable en ECR (CONFIRMADO)

```bash
aws ecr get-login-password --region us-east-2 \
  | docker login --username AWS --password-stdin 564914947461.dkr.ecr.us-east-2.amazonaws.com

docker tag afiliaciones-prod-app:prod-${TARGET_SHA} \
  564914947461.dkr.ecr.us-east-2.amazonaws.com/afiliaciones-prod-app:prod-${TARGET_SHA}

docker push 564914947461.dkr.ecr.us-east-2.amazonaws.com/afiliaciones-prod-app:prod-${TARGET_SHA}
```

- El repositorio es **IMMUTABLE** (`image_tag_mutability = "IMMUTABLE"`) y con **scan_on_push**.
  Un tag ya publicado **no puede sobrescribirse**: usar siempre un tag nuevo (`prod-<sha>` o `prod-<sha>-<descripción>`).
- **PROHIBIDO** usar `:latest`.

Verificar el digest publicado:

```bash
aws ecr describe-images --region us-east-2 --repository-name afiliaciones-prod-app \
  --image-ids imageTag=prod-${TARGET_SHA} --query 'imageDetails[0].imageDigest' --output text
```

---

## 8. Actualizar producción (Terraform `app_image_tag` + ASG instance refresh) — CONFIRMADO

> **Nota importante sobre el contexto recibido:** se mencionó "actualizar el contenedor mediante SSM".
> **No existe un documento SSM de despliegue para PROD** (solo existe `AfiliacionesQaDeploy` para QA).
> El mecanismo confirmado de PROD es **Terraform + ASG instance refresh** (el `user_data` re-ejecuta el bootstrap
> y reemplaza el contenedor). No usar `ssm:SendCommand` con un documento de despliegue PROD: no existe.

Pasos:

```bash
# 1) Fijar el tag en el terraform de PROD (terraform.tfvars gitignored, o -var)
#    infra/terraform/environments/prod/terraform.tfvars:
app_image_tag = "prod-${TARGET_SHA}"

# 2) Plan (revisar: destroy=0, replace=0, solo cambia el Launch Template)
cd infra/terraform/environments/prod
terraform plan -out=prod.tfplan

# 3) Apply (crea una nueva versión del Launch Template)
terraform apply prod.tfplan

# 4) Refrescar instancias del ASG (self-healing: termina la EC2 y arranca una nueva con la imagen nueva)
aws autoscaling start-instance-refresh \
  --region us-east-2 \
  --auto-scaling-group-name afiliaciones-prod-asg
```

- `origin_protect_header_value` es una variable `sensitive` **obligatoria** para `apply`; ya debe estar
  configurada en el `terraform.tfvars` de PROD. No cambiarla en un deploy de aplicación.
- El instance-refresh provoca un **reinicio completo de la EC2** (no es un simple restart del contenedor):
  la nueva instancia corre el bootstrap desde cero (SSM → app.env → ECR pull → `docker run`).
- `desired=min=max=1`: el refresh reemplaza la única instancia; durante el proceso hay una ventana sin tráfico servido
  (mitigada por el health check del ALB y por CloudFront).

### 8.1 Terraform en Windows — CONFIRMADO (2026-10-09)

La causa del error `Too many command line arguments` fue la transmisión de argumentos de Terraform desde
PowerShell, no un binario defectuoso ni un problema del backend. El binario funcional es Terraform v1.16.2
instalado por WinGet. Invocarlo directamente y pasar `-chdir`, `-var` y `-out` como argumentos individuales:

```powershell
$tf = 'C:\Users\maxic\AppData\Local\Microsoft\WinGet\Packages\Hashicorp.Terraform_Microsoft.Winget.Source_8wekyb3d8bbwe\terraform.exe'
& $tf '-chdir=infra/terraform/environments/prod' plan '-var=app_image_tag=prod-<sha>' '-out=prod.tfplan'
& $tf '-chdir=infra/terraform/environments/prod' apply 'prod.tfplan'
```

No cambiar permisos globales, no usar `force-unlock` y no reconstruir el plan antes del `apply`: inspeccionar el
plan guardado y aplicar exactamente ese archivo. El ejecutable puede requerir ejecución permitida fuera del sandbox
de la automatización; no requiere elevación de Windows ni cambios de ACL.

---

## 9. Verificación de salud, logs y disponibilidad (CONFIRMADO)

```bash
# Salud vía dominio público (a través de CloudFront/ALB)
curl -fsS https://afiliaciones.iimp.org.pe/api/health/live   # esperar 200
curl -fsS https://afiliaciones.iimp.org.pe/api/health/ready  # esperar 200 (depende de DB)
curl -fsS https://afiliaciones.iimp.org.pe/login             # esperar 200

# Target group del ALB healthy (sin leer PII)
aws elbv2 describe-target-health --region us-east-2 --target-group-arn <TG_ARN>
# <TG_ARN> = module.alb.target_group_arn (obtener vía terraform state o aws elbv2 describe-target-groups)

# Estado del ASG/refresh
aws autoscaling describe-auto-scaling-groups --region us-east-2 \
  --auto-scaling-group-names afiliaciones-prod-asg \
  --query 'AutoScalingGroups[0].Instances[].{Id:InstanceId,Health:HealthStatus,Lifecycle:LifecycleState}'

# Logs del bootstrap (requiere Session Manager sobre la EC2)
#   aws ssm start-session --target i-09c17ad2dee484557
#   sudo tail -n 200 /var/log/afiliaciones-prod-bootstrap.log
#   docker ps; docker logs afiliaciones-prod-app --tail 200
```

Alarmas CloudWatch existentes (CONFIRMADO en `main.tf`): `alb-5xx`, `unhealthy-hosts`, `rds-cpu`,
`rds-free-storage`, `rds-connections`. Revisar que no disparen tras el deploy.

---

## 10. Rollback usando el digest/tag anterior (CONFIRMADO)

```text
APPLICATION_ROLLBACK = redeploy de la imagen anterior por tag/digest (instance refresh reverso)
                       (docs/ARQUITECTURA_PRODUCCION.md §28)
```

Pasos:

```bash
# 1) Identificar el tag/digest anterior (ordenar por fecha de push, elegir el previo al fallido)
aws ecr describe-images --region us-east-2 --repository-name afiliaciones-prod-app \
  --query 'sort_by(imageDetails,&imagePushedAt)[].{tags:imageTags,digest:imageDigest,pushedAt:imagePushedAt}' \
  --output json

# 2) Apuntar app_image_tag al tag anterior y re-aplicar
#    terraform.tfvars:  app_image_tag = "prod-<sha-anterior>"
terraform apply

# 3) Refrescar de nuevo
aws autoscaling start-instance-refresh \
  --region us-east-2 \
  --auto-scaling-group-name afiliaciones-prod-asg
```

- Al ser el repositorio **inmutable**, el tag anterior sigue existiendo y es re-desplegable tal cual.
- **Rollback de datos NO es git revert** (ver §13).
- [RECOMENDACIÓN] conservar el digest exacto (`sha256:...`) de la imagen previa como referencia,
  no solo el tag, para eliminar ambigüedad si se re-etiquetara.

---

## 11. Migraciones de base de datos (CONFIRMADO, separado del deploy)

El deploy de aplicación y el de schema son decisiones **separadas**:

```bash
# Solo si el release trae migraciones. NUNCA migrate dev ni db push.
npx prisma migrate deploy
```

- PROD usa `prisma migrate deploy` como job one-shot autorizado (usuarios separados: master / app / migration).
- Si el release **no** incluye migraciones, saltar este paso por completo.
- Ver `docs/DEPLOYMENT.md` (migraciones requieren su propio checklist de rollback/roll-forward).

---

## 12. Documentar el despliegue

Registrar en el issue/PR o en un log de despliegue:

```text
TAG_DESPLIEGADO      = prod-<sha>
DIGEST               = sha256:...
COMMIT               = <sha-completo>
MIGRACIONES          = SÍ / NO (y cuáles)
INSTANCE_REFRESH     = iniciado / completado
HEALTH               = live 200 · ready 200 · login 200
ROLLBACK_REFERENCIA  = tag/digest anterior
```

Esto permite a Codex (o cualquier agente) reconstruir el estado sin repetir la investigación.

---

## 13. Resumen de lo PROHIBIDO

```text
NO usar :latest en ECR (inmutable, y no reproducible).
NO usar un documento SSM de despliegue PROD (no existe; solo QA tiene AfiliacionesQaDeploy).
NO ejecutar prisma migrate dev / db push en PROD.
NO modificar Terraform de infraestructura (ASG/RDS/ALB/WAF) en un deploy de aplicación.
NO rollback de datos con git revert (usar PITR/snapshot RDS).
NO dejar secretos en el repo, tfstate, imagen o logs.
```

---

## 14. Pendientes a confirmar (comandos de solo lectura)

```text
[POR VERIFICAR] Dominio/HTTPS live        → curl -I https://afiliaciones.iimp.org.pe
[POR VERIFICAR] Imagen real del contenedor → docker inspect (Session Manager) afiliaciones-prod-app
[POR VERIFICAR] ARN del target group       → aws elbv2 describe-target-groups (usado en §9)
[POR VERIFICAR] Rol OIDC de despliegue PROD → GitHub Actions (PROD_DEPLOY_ROLE_ARN, si se crea un workflow)
[RECOMENDACIÓN] Crear workflow oficial PROD en .github/workflows/ (hoy solo existe qa-deploy.yml + security.yml),
                tomando qa-deploy.yml como plantilla (OIDC → ECR push → verify digest → instancia).
```

---

## 15. Referencias

- `infra/terraform/environments/prod/` — `main.tf`, `variables.tf`, `user_data.sh.tpl`, `terraform.tfvars.example`.
- `infra/terraform/modules/autoscaling/main.tf` — ASG + Launch Template (`app_image_tag` → `user_data`).
- `Dockerfile` — stages `deps` / `builder` / `runner` / `migration`; build args y placeholders.
- `next.config.ts` — `output: "standalone"`.
- `docs/ARQUITECTURA_PRODUCCION.md` — §13 bootstrap, §17 IAM, §18 CI/CD, §28 rollback.
- `docs/PROD_DEPLOYMENT_RUNBOOK.md` — runbook del **primer** provisioning (infra), distinto a este documento.
- `.github/workflows/qa-deploy.yml` — plantilla del flujo CI/CD (QA), referencia para un futuro workflow PROD.
