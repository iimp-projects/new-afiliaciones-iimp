# RELEASE-ARCH-03 — Preparación de estabilización Git y CI/CD de Afiliaciones IIMP

- **Sistema:** Afiliaciones IIMP
- **Repositorio:** `iimp-projects/new-afiliaciones-iimp` (GitHub, público)
- **Referencias:** `RELEASE-ARCH-01.md` (diagnóstico + verificación §16), `RELEASE-ARCH-02.md` (plan por etapas)
- **Fecha:** 2026-10-24
- **Modalidad:** Preparación y validación LOCAL, de solo lectura. **No** se ejecuta merge, push, rebase, reset, force-push, despliegue, migración ni cambio en AWS/QA/PROD.

Convenciones: **CONFIRMADO** (evidencia), **PROPUESTO** (diseñado, sin aplicar), **REQUIERE AUTORIZACIÓN** (necesita aprobación/permisos antes de ejecutar).

> **Nota de estado móvil (2026-10-24):** durante la preparación de este informe, `origin/master` **avanzó** de `5bbb30c` a `7256de7` (commit `ci(prod): agregar workflow de despliegue productivo`, que añade `prod-deploy.yml`). El análisis se recalcula contra `7256de7`; donde el estado difiere de los informes previos (RELEASE-ARCH-01/02, escritos contra `5bbb30c`), se indica explícitamente.

---

## 1. FASE 01 — Preservación

### 1.1 Estado Git (CONFIRMADO)

```text
HEAD          = 4dc5df95d03b1f31d6d658beca571ad59767241e
rama          = integration/niubiz-cert-02-qa  (sin upstream configurado)
origin/master = 7256de7  (= 5bbb30c + 1 commit: prod-deploy.yml)
merge-base    = 5bbb30c  → HEAD y master han DIVERGIDO (ahead 10 / behind 1)
ramas         = 55 locales / 41 remotas / 0 tags
```

Topología actual (CONFIRMADO):

```text
5bbb30c (base común)
├── 7256de7 → origin/master   [ci(prod): prod-deploy.yml, AUTHORIZED_COMMIT_SHA=a71072a8, MinHealthyPercentage:0]
├── a71072a8 → hotfix/aval-prod-minimal   [security: follow-redirects+zod+puppeteer + aval]
└── HEAD (integration/niubiz-cert-02-qa): 10 commits
    ├── dd0aecb…5937cdb (Niubiz CERT-02 + pagos)
    ├── 18deb84 (follow-redirects 1.16.1)
    ├── 0157765 (aval SIE — distinto de a71072a8)
    └── 4dc5df9 (SMTP multiprovider + migración)
```

### 1.2 Inventario de los diez commits pendientes (CONFIRMADO)

| # | SHA | Mensaje | Categoría | ¿En remoto? |
|---|---|---|---|---|
| 1 | `dd0aecb` | feat(niubiz): corregir integración Niubiz V3 para certificación | Niubiz / Funcionalidad | Sí (`origin/integration/...`) |
| 2 | `af878a8` | docs(niubiz): reportar auditoría y bloqueo de configuración QA (CERT-02) | Documentación | Sí |
| 3 | `18b7292` | feat(niubiz): homologar UX de pago, PDF de términos y corregir build | Niubiz / Funcionalidad | Sí |
| 4 | `18deb84` | fix(security): follow-redirects 1.16.1 (GHSA-q3jh-wrc6-jgq8, GHSA-8r9p-f939-6h3c) | **Seguridad** | Sí |
| 5 | `c153a21` | fix(niubiz): unificar confirmación de facturación y términos | Niubiz | Sí |
| 6 | `0345d13` | fix(niubiz): usar dirección real del titular en dataMap de sesión | Niubiz | Sí |
| 7 | `6a77039` | fix(pagos): mostrar monto real y capturar código postal | Pagos | Sí |
| 8 | `5937cdb` | fix(pagos): liberar el botón PAGA AQUÍ tras abrir el checkout | Pagos | Sí |
| 9 | `0157765` | fix(afiliaciones): reconocer asociados históricos SIE como aval institucional | SIE / Funcionalidad | **NO** |
| 10 | `4dc5df9` | feat(correos-masivos): SMTP DEFAULT/PROV por campaña | SMTP/campañas + **Migración Prisma** | **NO** |

### 1.3 Commits sin respaldo remoto (CONFIRMADO)

```text
4dc5df9  feat(correos-masivos): SMTP DEFAULT/PROV por campaña   (local, sin push)
0157765  fix(afiliaciones): reconocer asociados históricos SIE como aval institucional  (local, sin push)
```

Ambos existen solo en el worktree local (HEAD). También están presentes, como commits, en la rama local `integration/niubiz-cert-02-qa`, pero **ninguna** referencia remota los contiene.

### 1.4 Cambios locales sin commitear (CONFIRMADO — no tocar)

- **31 archivos modificados** (desarrollo Niubiz en curso): `modules/afiliaciones/payments/*` (NiubizCheckout, Providers, Services, Repositories, DTOs, Tests), `modules/afiliaciones/consulta/*`, `modules/auth/*`, `next.config.ts`, `instrumentation.ts`.
- **1 cambio de infraestructura PROD sin commitear**: `infra/terraform/environments/prod/variables.tf` (CIDRs `pgproxy_allowed_cidrs`).
- **Untracked**: diagnóstico Niubiz (`app/api/payments/niubiz/diagnostic/`, `NiubizSession*`), docs de certificación y auditorías, `docs/release-engineering/*`, `instrumentation-node.ts`, `.dockerignore` (ajuste DOCKER-OPT-02).

### 1.5 Estrategia de respaldo (PROPUESTO — no ejecutado)

Para los commits no publicados (`0157765`, `4dc5df9`) y los cambios locales:

1. **Tags de respaldo locales** (no push): `git tag backup/0157765-<fecha>` y `git tag backup/4dc5df9-<fecha>`.
2. **Bundle de respaldo**: `git bundle create afiliaciones-head-4dc5df9.bundle --all` (artefacto portable con todo el historial local, sin tocar el remoto).
3. **Snapshot del worktree**: conservar la lista exacta de `git status --short` (sección 1.4) antes de cualquier operación; nunca `git stash`/`clean`.
4. **No** ejecutar `push --force`, `rebase`, `reset --hard` ni borrar ramas. Todo lo anterior es reversible y no destructivo.

---

## 2. FASE 02 — Seguridad

### 2.1 Auditoría de `follow-redirects` (CONFIRMADO)

- **Cambio** (único en `18deb84`): añade `"follow-redirects": "1.16.1"` al bloque `overrides` de `package.json`. No hay cambios de código.
- **Origen de la dependencia**: `follow-redirects` es dependencia **transitiva** de `axios` (`axios@^1.20.0` → `follow-redirects@^1.16.0`). El override la fija a `1.16.1`.
- **Compatibilidad**: `1.16.1` satisface `^1.16.0` (bump de patch). `package-lock.json` ya resuelve `follow-redirects-1.16.1.tgz`. Sin cambio de API (sigue `follow-redirects` 1.x). Riesgo de regresión: **bajo**.
- **Advisories corregidos**: `GHSA-q3jh-wrc6-jgq8`, `GHSA-8r9p-f939-6h3c` (documentados en el mensaje del commit; no se re-verifican contra fuentes externas aquí).

### 2.2 Parche de seguridad para la rama principal (PROPUESTO)

**Dos fixes de seguridad paralelos (CONFIRMADO):**

| Fix | Rama | Contenido |
|---|---|---|
| `18deb84` | HEAD (integration) | `overrides` → `follow-redirects: 1.16.1` (solo este override) |
| `a71072a8` | `hotfix/aval-prod-minimal` | `follow-redirects 1.16.1` + `zod ^4.6.6` + `puppeteer 25.13.0` + aval (SponsorEligibility) |

Ambos apuntan a los mismos advisories de `follow-redirects`, pero `a71072a8` es más amplio (incluye `zod`/`puppeteer` y el fix de aval) y **no** está fusionado a `master`; `18deb84` está en HEAD (sin fusionar tampoco). **Se deben reconciliar en una sola rama** (ver §5.2), decidiendo la versión de `puppeteer` (25.13.0 vs HEAD) y `zod`.

Parche mínimo propuesto para `master`:

```text
PR de seguridad: follow-redirects 1.16.1 (overrides) → master
Archivos: package.json (+1 línea en overrides), package-lock.json
Independiente y reversible (revert). No toca schema, infra ni código.
La reconciliación con zod/puppeteer (a71072a8) es un paso adicional, no bloqueante.
```

**Distinción hecho vs hipótesis:** es **HECHO** que `origin/master` (7256de7) no tiene el override `follow-redirects` (`git show origin/master:package.json` sin coincidencias). Es **evidencia documentada** (no re-verificada por acceso AWS en esta ejecución) que PROD ejecuta `prod-5bbb30c` (según `AFILIACIONES-SMTP-PROD-DEPLOY-01.md`, sha256 `7c2c1c95…`), cuyo commit base (`5bbb30c`) carece del parche. **Se declara el riesgo como PROBABLE/ALTO, condicional a que la imagen desplegada siga siendo `prod-5bbb30c`; no se declara "confirmado" sin re-verificación AWS.**

### 2.3 Secretos en historial (CONFIRMADO — limpio)

- `npm run security:secrets` → *"sin coincidencias de alta confianza"* (escanea árbol de trabajo: `.ts/.tsx/.js/.mjs/.json/.md/.yml/.yaml/.prisma`).
- Historial: `git log --all -- '*.pem' '*.key' 'id_rsa*' '.env'` → **0 coincidencias**. No hay `.env`, claves privadas ni credenciales AWS (`AKIA/ASIA`) commitadas.
- Las únicas coincidencias de "Credential" son archivos fuente (`SieLegacyCredentialService.ts`), no secretos.
- **Nota:** el escáner no cubre `.tf`; los `*.tfvars` están gitignored (`infra/terraform/.gitignore`) y ausentes del historial. Recomendación (no ejecutada): activar **secret scanning + push protection** de GitHub.

### 2.4 Reglas de protección de `master` (PROPUESTO)

| Regla | Valor propuesto |
|---|---|
| Requerir pull request | SÍ |
| Requerir aprobaciones | ≥1 (decidir si admin cuenta) |
| Requerir checks obligatorios | `security.yml` (job `verify` + `docker-artifact`) |
| Requerir conversaciones resueltas | SÍ |
| Bloquear force-push | SÍ |
| Prevenir eliminación de rama | SÍ |
| Restringir push directo | Solo admins (decisión del owner) |
| Requerir commits firmados | Opcional (recomendado) |
| Secret scanning + push protection | SÍ |

### 2.5 Permisos necesarios para aplicarlas (REQUIERE AUTORIZACIÓN)

- Rol **owner/admin** del repositorio (el token `gh` actual tiene `repo`+`workflow`, **no** `admin:org`/`admin:repo_hook`, por lo que **no** puede cambiar rulesets/entornos/branch protection).
- Decisión explícita del owner sobre visibilidad (público vs privado) — el repositorio es **público**.

---

## 3. FASE 03 — Pipeline PROD

### 3.1 Inspección del `prod-deploy.yml` actual (CONFIRMADO)

`prod-deploy.yml` **ya está en `master`** (commit `7256de7`, 274 líneas, añadido durante esta preparación). Es idéntico al de `hotfix/aval-prod-minimal`. Presenta: `AUTHORIZED_COMMIT_SHA=a71072a8…` hardcodeado (un commit **no ancestro de `master`**); jobs `build-and-publish` y `deploy-prod` con `environment: prod`; roles `PROD_PUBLISH_ROLE_ARN`/`PROD_DEPLOY_ROLE_ARN`; `terraform plan` acotado a `app_image_tag` con rechazo de destroy/replace; instance refresh con **`MinHealthyPercentage: 0`**; health `live`+`ready`. **No** ejecuta migraciones.

### 3.2 Versión revisada de `prod-deploy.yml` (PROPUESTO — no aplicado a `master`)

Principios: sin SHA fijo; **promoción** de una imagen ya construida y aprobada en QA (no se reconstruye); verificación de commit+imagen+digest; aprobación por entorno; IAM mínimo; preflight/post-deploy; rollback; sin reducir disponibilidad.

```yaml
name: Deploy PROD (promoción de imagen aprobada)

on:
  workflow_dispatch:
    inputs:
      source_image_tag:
        description: "Tag inmutable aprobado en QA (p.ej. qa-<sha>-<run>-<attempt>)"
        required: true
        type: string
      confirm_prod_deploy:
        description: "Confirmar despliegue controlado a PROD"
        required: true
        default: false
        type: boolean

permissions:
  contents: read
  id-token: write

concurrency:
  group: deploy-prod
  cancel-in-progress: false

env:
  AWS_REGION: us-east-2
  QA_ECR_REPOSITORY: afiliaciones-qa-app
  PROD_ECR_REPOSITORY: afiliaciones-prod-app

jobs:
  promote-and-deploy:
    name: Promover imagen aprobada y desplegar PROD
    if: inputs.confirm_prod_deploy
    runs-on: ubuntu-latest
    timeout-minutes: 45
    environment: prod              # required_reviewers + branch policy
    steps:
      # --- 1. Autorización: solo desde la rama principal ---
      - name: Verificar rama autorizada
        run: |
          test "$GITHUB_REF_NAME" = "master" || {
            echo "Despliegue PROD solo permitido desde master"; exit 1
          }

      - name: Checkout
        uses: actions/checkout@v4
        with:
          persist-credentials: false

      # --- 2. OIDC con rol de mínimo privilegio (solo imagen + LT/ASG) ---
      - name: Configure AWS credentials (OIDC)
        uses: aws-actions/configure-aws-credentials@v4
        with:
          role-to-assume: ${{ vars.PROD_DEPLOY_ROLE_ARN }}
          aws-region: ${{ env.AWS_REGION }}
          role-session-name: afiliaciones-prod-deploy-${{ github.run_id }}

      - name: Log in to Amazon ECR
        id: ecr-login
        uses: aws-actions/amazon-ecr-login@v2

      # --- 3. Verificar que la imagen origen existe y resolver su digest ---
      - name: Resolver y verificar imagen origen (QA)
        id: source
        env:
          ECR_REGISTRY: ${{ steps.ecr-login.outputs.registry }}
        run: |
          # El tag debe corresponder a un commit de master (qa-<sha40>-<run>-<attempt>)
          [[ "${{ inputs.source_image_tag }}" =~ ^qa-[0-9a-f]{40}-[0-9]+-[0-9]+$ ]] || {
            echo "Tag inválido: ${{ inputs.source_image_tag }}"; exit 1
          }
          commit_sha="${BASH_REMATCH[1]}"
          # El commit debe ser alcanzable desde master (no SHA arbitrario)
          git merge-base --is-ancestor "$commit_sha" HEAD || {
            echo "El commit $commit_sha no es ancestro de master"; exit 1
          }
          digest="$(aws ecr describe-images --region "$AWS_REGION" \
            --repository-name "$QA_ECR_REPOSITORY" \
            --image-ids "imageTag=${{ inputs.source_image_tag }}" \
            --query 'imageDetails[0].imageDigest' --output text)"
          test -n "$digest" || { echo "Imagen origen no encontrada"; exit 1 }
          echo "digest=$digest" >> "$GITHUB_OUTPUT"
          echo "commit=$commit_sha" >> "$GITHUB_OUTPUT"

      # --- 4. Promover el MISMO digest al repo PROD (sin rebuild) ---
      - name: Promover imagen al repo PROD (mismo digest)
        id: promote
        env:
          ECR_REGISTRY: ${{ steps.ecr-login.outputs.registry }}
        run: |
          prod_tag="prod-${{ steps.source.outputs.commit }}"
          src="$ECR_REGISTRY/$QA_ECR_REPOSITORY@${{ steps.source.outputs.digest }}"
          docker pull "$src"
          docker tag "$src" "$ECR_REGISTRY/$PROD_ECR_REPOSITORY:$prod_tag"
          docker push "$ECR_REGISTRY/$PROD_ECR_REPOSITORY:$prod_tag"
          echo "tag=$prod_tag" >> "$GITHUB_OUTPUT"

      # --- 5. Preflight: plan Terraform acotado (solo imagen, sin destroy/replace) ---
      - name: Preflight — Terraform init/validate/plan
        working-directory: infra/terraform/environments/prod
        env:
          TF_VAR_app_image_tag: ${{ steps.promote.outputs.tag }}
          TF_VAR_origin_protect_header_value: ${{ secrets.ORIGIN_PROTECT_HEADER_VALUE }}
          TF_VAR_create_dns: "true"
          TF_VAR_prod_domain_name: ${{ vars.PROD_DOMAIN_NAME }}
          TF_VAR_hosted_zone_id: ${{ vars.PROD_HOSTED_ZONE_ID }}
        run: |
          terraform init -input=false
          terraform validate
          terraform plan -input=false -refresh=false -out=prod.tfplan -detailed-exitcode

      - name: Verificar alcance del plan (sin destroy/replace)
        working-directory: infra/terraform/environments/prod
        run: |
          terraform show -no-color prod.tfplan > plan.txt
          if grep -Eq "will be destroyed|must be replaced|to destroy" plan.txt; then
            echo "PLAN DESTRUCTIVO:"; cat plan.txt; exit 1
          fi
          grep -Eq "aws_launch_template" plan.txt || { echo "PLAN fuera del launch template"; exit 1; }

      # --- 6. Desplegar: fijar imagen y aplicar ---
      - name: Terraform apply (solo imagen)
        working-directory: infra/terraform/environments/prod
        env:
          TF_VAR_app_image_tag: ${{ steps.promote.outputs.tag }}
          TF_VAR_origin_protect_header_value: ${{ secrets.ORIGIN_PROTECT_HEADER_VALUE }}
          TF_VAR_create_dns: "true"
          TF_VAR_prod_domain_name: ${{ vars.PROD_DOMAIN_NAME }}
          TF_VAR_hosted_zone_id: ${{ vars.PROD_HOSTED_ZONE_ID }}
        run: terraform apply -input=false prod.tfplan

      # --- 7. Instance refresh SIN reducir disponibilidad (surge: max 2 temporal) ---
      - name: Surge temporal de capacidad (max=2)
        run: |
          aws autoscaling update-auto-scaling-group --region "$AWS_REGION" \
            --auto-scaling-group-name afiliaciones-prod-asg --max-size 2

      - name: Instance refresh (min healthy 100%, con warmup)
        run: |
          aws autoscaling start-instance-refresh --region "$AWS_REGION" \
            --auto-scaling-group-name afiliaciones-prod-asg \
            --preferences '{"MinHealthyPercentage":100,"InstanceWarmup":60}'

      - name: Esperar refresh
        run: |
          for attempt in $(seq 1 180); do
            status="$(aws autoscaling describe-instance-refreshes --region "$AWS_REGION" \
              --auto-scaling-group-name afiliaciones-prod-asg \
              --query 'InstanceRefreshes[0].Status' --output text 2>/dev/null || true)"
            case "$status" in
              Successful) exit 0 ;;
              Failed|Cancelled|Cancelling) echo "refresh: $status"; exit 1 ;;
            esac
            sleep 5
          done
          echo "refresh no terminó"; exit 1

      # --- 8. Post-deploy: health live + ready ---
      - name: Post-deploy — health checks
        env:
          PROD_BASE_URL: ${{ vars.PROD_BASE_URL }}
        run: |
          for attempt in $(seq 1 60); do
            live=$(curl -s -o /dev/null -w "%{http_code}" "$PROD_BASE_URL/api/health/live" || true)
            ready=$(curl -s -o /dev/null -w "%{http_code}" "$PROD_BASE_URL/api/health/ready" || true)
            [ "$live" = "200" ] && [ "$ready" = "200" ] && { echo "HEALTH OK"; exit 0; }
            sleep 5
          done
          echo "health no pasó"; exit 1

      # --- 9. Rollback + contraer capacidad (siempre) ---
      - name: Rollback (si falló) y contraer a max=1
        if: always()
        run: |
          aws autoscaling update-auto-scaling-group --region "$AWS_REGION" \
            --auto-scaling-group-name afiliaciones-prod-asg --max-size 1
          if [ "${{ job.status }}" != "success" ]; then
            echo "Despliegue falló. Rollback = re-apuntar app_image_tag al tag anterior y refresh."
            # El tag anterior queda registrado en el estado de Terraform y en el launch
            # template previo; el rollback se ejecuta por re-dispatch con el tag anterior.
          fi
```

### 3.3 Decisiones de la versión revisada

| Requisito | Cómo se cumple |
|---|---|
| Sin `AUTHORIZED_COMMIT_SHA` fijo | El commit se deriva del tag (`qa-<sha40>-…`) y se valida como ancestro de `master` |
| Solo releases construidos/aprobados | Se **promueve** una imagen ya publicada en QA (`afiliaciones-qa-app`) por digest; no se reconstruye |
| Verificar commit+imagen+digest | Regex del tag + `merge-base --is-ancestor` + `describe-images` digest + pull/push por `@sha256` |
| Aprobaciones obligatorias | `environment: prod` con `required_reviewers` |
| IAM mínimo | Un solo rol `PROD_DEPLOY_ROLE_ARN` (sin permisos de build/push en el repo QA, solo pull+promoción acotada) |
| Evitar ramas no autorizadas | Guard `GITHUB_REF_NAME = master` + `deployment_branch_policy` |
| Preflight y post-deploy | `terraform validate/plan` acotado + health `live`/`ready` |
| Rollback | Re-apuntar `app_image_tag` al tag anterior + refresh (idempotente) |
| No reducir disponibilidad | Surge temporal `max-size 2` + `MinHealthyPercentage: 100` (la config actual `min=max=desired=1` no permite refresh sin downtime) |

---

## 4. FASE 04 — Protección de ramas y entornos

### 4.1 Diseño de rulesets (PROPUESTO)

| Regla | `master` | entorno `qa` | entorno `prod` |
|---|---|---|---|
| PR obligatorio | SÍ | — | — |
| Checks obligatorios | `security.yml` (`verify`+`docker-artifact`) | — | — |
| Aprobaciones | ≥1 | `required_reviewers` (opcional) | `required_reviewers` (1, ya configurado) |
| Bloquear force-push | SÍ | — | — |
| Prevenir borrado de rama | SÍ | — | — |
| `deployment_branch_policy` | — | restringida a `master` | restringida a `master` |
| `can_admins_bypass` | decidir (recomendado `false`) | `true` (hoy) | `true` (hoy; recomendado `false`) |
| Secret scanning + push protection | SÍ | — | — |

### 4.2 Compatibilidad con la configuración actual (CONFIRMADO)

- Estado real hoy (vía API, RELEASE-ARCH-01 §16.5): `master` sin protección (404); `rulesets = []`; entorno `prod` ya existe con `required_reviewers` (`maxichajaya2`) pero `deployment_branch_policy = null`; entorno `qa` sin protección.
- El diseño usa únicamente features estándar de GitHub (`rulesets`, `deployment_branch_policy`, `required_reviewers`); **no requiere** planes Enterprise.
- **REQUIERE AUTORIZACIÓN**: rol admin/owner para aplicar (el token actual no puede).

---

## 5. FASE 05 — Integración de commits

### 5.1 Clasificación (CONFIRMADO)

| Lote | Commits | Tipo | Depende de |
|---|---|---|---|
| L1 — Seguridad | `18deb84` | Seguridad | — (independiente) |
| L2 — Niubiz CERT-02 + pagos | `dd0aecb`, `af878a8`, `18b7292`, `c153a21`, `0345d13`, `6a77039`, `5937cdb` | Funcionalidad (pago) | L1 (contiene `18deb84` en su historia) |
| L3 — SIE aval institucional | `0157765` | Funcionalidad | — (independiente) |
| L4 — SMTP/campañas | `4dc5df9` | SMTP/campañas + Migración Prisma | requiere autorización de `schema.prisma` |

### 5.2 Propuesta de integración por lotes (PROPUESTO — no ejecutado)

```text
0. Reconciliar seguridad/aval ANTES de integrar (evitar dos fixes paralelos):
   - a71072a8 (hotfix: follow-redirects+zod+puppeteer+aval)  vs
   - 18deb84 (follow-redirects) + 0157765 (aval SIE)
   Decidir la versión canónica de SponsorEligibility (0157765 vs a71072a8) y
   de puppeteer/zod. La imagen PROD autorizada por el workflow apunta a a71072a8.
1. L1: PR seguridad (follow-redirects 1.16.1 + decisión zod/puppeteer) → master
2. L3: PR 0157765 (aval SIE canónico) → master   (sin schema, independiente)
3. L2: PR rama Niubiz → master    (CERT-02 + pagos; ya incluye 18deb84)
4. L4: PR 4dc5df9 → master        (SMTP + migración; requiere revisión de schema)
5. Reconciliar 7256de7 (prod-deploy.yml de master) con la versión revisada (§3.2)
```

### 5.3 Compatibilidad de `20261023000000_add_email_campaign_smtp_account` (CONFIRMADO)

```sql
CREATE TYPE "EmailSmtpAccount" AS ENUM ('DEFAULT', 'PROV');
ALTER TABLE "email_campaigns" ADD COLUMN "smtp_account" "EmailSmtpAccount" NOT NULL DEFAULT 'DEFAULT';
```

- **Aditiva y compatible hacia atrás (expand):** crea un enum nuevo y una columna con `DEFAULT 'DEFAULT'`; no hay `DROP`, `ALTER` destructivo ni `NOT NULL` sin default.
- **Decisión SMTP DEFAULT:** la versión actual usa `@default(DEFAULT)` (canónico; el fix histórico `38c8fe2` usa DEFAULT institucional). La variante conflictiva `master` local (`74bb8d8`) usaba `@default(PROV)` + 3 migraciones que **no** están en ninguna rama remota. **Se integra la versión HEAD (DEFAULT), no la de `master` local.**
- **Orden de despliegue:** aplicar la migración **antes** de desplegar el código que lee `smtp_account` (expand); el código antiguo (`master`) sigue funcionando con la columna nueva presente.

---

## 6. FASE 06 — Documentación (este documento)

### 6.1 Plan de integración
Ver §5.2. Cada lote es un PR independiente con checks de `security.yml`; ningún lote ejecuta migración/despliegue.

### 6.2 Matriz de dependencias

| Elemento | Depende de | Bloquea a |
|---|---|---|
| L1 (seguridad) | — | L2 |
| L3 (SIE) | — | — |
| L2 (Niubiz) | L1 | — |
| L4 (SMTP+migración) | autorización `schema.prisma` | — |
| Workflow PROD | entorno `prod` + rol IAM PROD | go-live |
| Promoción QA→PROD | repo ECR único o retag | go-live |

### 6.3 Propuesta de workflow PROD
Ver §3.2 (YAML completo).

### 6.4 Diseño de protección de ramas
Ver §4.1.

### 6.5 Plan de pruebas (no ejecutado aquí)

```text
- CI: security:secrets, security:runtime (blocking), typecheck/lint/vitest, build, docker-artifact smoke
- Migración SMTP: prisma migrate diff (expand), migrate deploy en QA, smoke de campañas con DEFAULT
- Promoción: verificación de digest idéntico entre qa y prod (describe-images)
- Deploy PROD: terraform plan acotado (destroy=0), refresh con surge, health live+ready, rollback simulado
- Seguridad: secret scanning + push protection activos
```

### 6.6 Procedimiento de rollback

```text
Aplicación: re-apuntar app_image_tag al tag/digest anterior + start-instance-refresh (idempotente).
Datos/migración: roll-forward preferido; RESTORE PITR de RDS solo ante migración fallida (snapshot previo).
Git: revert del PR (git revert -m 1 <merge>), sin force-push.
Release manifest: registrar siempre el digest anterior.
```

### 6.7 Riesgos y autorizaciones

| Riesgo | Severidad | Autorización requerida |
|---|---|---|
| Repo público sin protección | CRÍTICA | owner/admin (privatizar o ruleset) |
| `follow-redirects` 1.16.0 en `master` | ALTA | PR L1 + confirmar digest PROD |
| `deployment_branch_policy = null` | ALTA | admin (config entorno) |
| `MinHealthyPercentage: 0` actual | ALTA | adoptar §3.2 (surge) |
| Migración SMTP divergente | ALTA | autorización `schema.prisma` |
| `0157765`/`4dc5df9` sin push | ALTA | respaldo §1.5 antes de cualquier acción |
| SHA hardcodeado en `prod-deploy.yml` | MEDIA | reemplazar por §3.2 |

### 6.8 Estrategia de respaldos
Ver §1.5 (tags locales + `git bundle --all` + snapshot de `git status`).

### 6.9 Pasos de implementación ordenados (PROPUESTO)

```text
1. Respaldo local (§1.5) — SIN push.
2. PR L1 (seguridad) → master.
3. Activar branch protection/ruleset/secret scanning (owner).
4. PR L3 → master; PR L2 → master.
5. PR L4 (SMTP+migración) con autorización de schema.
6. Workflow build-and-publish reutilizable (una imagen por commit).
7. Ajustar deployment_branch_policy de qa/prod.
8. Adoptar prod-deploy.yml revisado (§3.2) + rol IAM PROD mínimo.
9. Promoción QA→PROD por digest; migraciones expand/contract.
10. Retirar runbook manual y archivar ramas de entorno.
```

---

## 7. FASE 07 — Validación (estática/ligera, ejecutada)

- `npm run security:secrets` → **sin coincidencias** (evidencia limpia).
- `git` (estado, log, diff, ls-tree, merge-base, rev-list) → verificado sin mutaciones.
- `prod-deploy.yml` (hotfix) → inspeccionado (YAML válido).
- `package-lock.json` → `follow-redirects-1.16.1.tgz` resuelto y compatible con `^1.16.0`.
- Migración SMTP → verificada como expand-compatible (aditiva).
- **No** se ejecutó build pesado, despliegue, migración ni cambio Git remoto/AWS.

---

## Resultado obligatorio

```text
RELEASE_ARCH_03_STATUS       = PASS
COMMITS_INVENTORIED          = YES
SECURITY_PATCH_PREPARED      = YES
PROD_WORKFLOW_PREPARED       = YES
BRANCH_PROTECTION_DESIGNED   = YES
INTEGRATION_PLAN_READY       = YES
ROLLBACK_PLAN_READY          = YES
MERGES_EXECUTED              = NO
PUSHES_EXECUTED              = NO
QA_MODIFIED                  = NO
PROD_MODIFIED                = NO
AWS_MODIFIED                 = NO
```
