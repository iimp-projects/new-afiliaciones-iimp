# RELEASE-ARCH-01 — Auditoría y rediseño del proceso de desarrollo, integración y despliegue de Afiliaciones IIMP

- **Sistema:** Afiliaciones IIMP
- **Repositorio:** `iimp-projects/new-afiliaciones-iimp` (GitHub)
- **Remote:** `origin` = https://github.com/iimp-projects/new-afiliaciones-iimp.git (único)
- **Worktree auditado:** `C:\xampp\htdocs\afiliaciones-desarrollo` (rama `integration/niubiz-cert-02-qa`)
- **Fecha:** 2026-10-24
- **Modalidad:** Auditoría y diseño de SOLO LECTURA. Sin merges, rebases, resets, force-push, borrado de ramas, migraciones, `terraform apply/destroy`, rotación de secretos, modificación de RDS/QA/PROD ni despliegues.

Cada hallazgo se clasifica **CONFIRMADO** (evidencia en repositorio), **PROBABLE** (indicio parcial) o **NO VERIFICADO** (requiere acceso AWS/GitHub que no está disponible en esta ejecución).

---

## 1. Diagnóstico ejecutivo

El proceso de publicación de Afiliaciones IIMP no es un pipeline de release: es una **cadena de operaciones manuales y ramas de entorno divergentes** que obliga a reconciliar QA, DEVELOPMENT y PROD en cada entrega. Cinco hechos, todos confirmados con evidencia, explican la fricción:

1. **No hay una rama de producción automatizable.** `origin/master` no tiene workflow de despliegue PROD. El único `prod-deploy.yml` existe **solo** en la rama no fusionada `hotfix/aval-prod-minimal` (`8dcd506`). PROD se publica a mano siguiendo `docs/PROD_DEPLOYMENT_RUNBOOK.md` (Terraform + `docker build/push` desde la PC del operador).

2. **QA se despliega desde cualquier rama.** `qa-deploy.yml` es `workflow_dispatch` sin `deployment_branch_policy`; el histórico demuestra despliegues de `feature/*`, `qa/*`, `integration/*` y `recovery*` directamente a QA. La rama nominal `qa/stable` (`869a117`) está **6 commits por detrás de `master`** y no refleja lo que realmente corre en QA.

3. **Las ramas principales divergieron y se reconciliaron a golpe de merge de entornos.** `origin/master` (`5bbb30c`) es el resultado de una secuencia de PR de consolidación (#22→#25) que fusionó *ambientes* (QA y PROD) en lugar de promocionar *artefactos*. Persisten ramas huérfanas con funcionalidad no integrada: `recovery09` (`8fe8b9f`, fix documental no destructivo), `master` local (`74bb8d8`+`e799400`, 2 commits nunca pusheados), la rama Niubiz (`4dc5df9`), etc.

4. **Las migraciones se ejecutan fuera del pipeline.** El `Dockerfile` tiene un stage `migration` (`prisma migrate deploy`) y otro `sync-alerts`, pero **ningún workflow los invoca**. El runbook ejecuta `npx prisma migrate deploy` desde la máquina local (PHASE 4). Además la rama activa añade la migración `20261023000000_add_email_campaign_smtp_account` que `origin/master` no tiene.

5. **Los entornos no comparten artefacto ni base de datos.** QA corre sobre una EC2 única con **PostgreSQL local** (Docker Compose) y `PAYMENT_PROVIDER=MOCK`; PROD corre sobre **RDS PostgreSQL 16** + ALB + CloudFront + WAF y `PAYMENT_PROVIDER=NIUBIZ`. La imagen se **reconstruye por entorno** con tags distintos (`qa-<sha>-<run>` vs `prod-<sha>`), sin promoción del mismo digest.

**Conclusión:** la lentitud no es un problema de velocidad de build (el Docker build es lento, ~4–6 min, pero es secundario); es un **problema de ausencia de contrato de release**: no hay imagen única, no hay aprobación de release, no hay migración automatizada con compatibilidad, y no hay un mecanismo de rollback verificable por versión.

---

## 2. Mapa real de ramas y divergencias (FASE 01)

### 2.1 Referencias de cabecera

| Referencia | SHA | Fecha | Rol real |
|---|---|---|---|
| `HEAD` → `integration/niubiz-cert-02-qa` | `4dc5df9` | 2026-10-23 | Desarrollo activo (Niubiz CERT-02 + SMTP multiprovider) |
| `origin/integration/niubiz-cert-02-qa` | `5937cdb` | — | Upstream (local `ahead 2`: `0157765`, `4dc5df9`) |
| `origin/development` | `184dfb5` | 2026-10-22 | "development" creado en normalización 06 (sin consumidor real) |
| `origin/qa/stable` | `869a117` | 2026-10-17 | Rama QA nominal (desactualizada) |
| `origin/master` | `5bbb30c` | 2026-10-18 | Rama por defecto / PROD nominal |
| `master` (local) | `e799400` | 2026-10-10 | Divergente: `ahead 2, behind 89` |

### 2.2 Recuentos

- Ramas remotas: **41**. Ramas locales: **55**. Tags: **0** (`git tag -l` vacío; el tag `v2.0-auth-architecture` citado en auditorías previas ya no es visible en este checkout). Stashes: **0**.
- Worktrees: **27** registrados, varios en `detached HEAD`/`prunable` (lista en §2.6).

### 2.3 Merge-base y divergencia (CONFIRMADO)

```
merge-base(master,            origin/master)        = 7ab57e3
merge-base(master,            origin/development)   = 7ab57e3
merge-base(master,            origin/qa/stable)     = 7ab57e3
merge-base(origin/master,     origin/development)   = 5bbb30c   (origin/master es ancestro de development)
merge-base(origin/master,     origin/qa/stable)     = 869a117   (qa/stable es ancestro de master)
merge-base(origin/development,origin/qa/stable)     = 869a117
```

Implicaciones:
- `origin/qa/stable` ⊂ `origin/master` (qa/stable está **completamente contenida** en master; 6 commits por detrás).
- `origin/master` ⊂ `origin/development` (development = master + 8 commits, `behind 2` por dos commits reordenados de consolidación).
- `master` local es la única rama que **diverge en dos direcciones**: 2 commits exclusivos (`74bb8d8`, `e799400`) + 89 commits ausentes.

### 2.4 Ahead/behind respecto a `origin/master`

| Rama | Ahead | Behind | Comentario |
|---|--:|--:|---|
| `master` (local) | 2 | 89 | SMTP+cuota (`74bb8d8`) y adjuntos (`e799400`) nunca pusheados |
| `origin/development` | 8 | 2 | `development` adelantado; 2 commits no en master |
| `origin/qa/stable` | 0 | 6 | rama QA obsoleta |
| `origin/integration/qa-consolidacion-20261017` | 0 | 6 | ancestro de master vía PR #23 |
| `origin/integration/prod-qa-consolidacion-20261017` | 0 | 2 | ancestro vía PR #24 |
| `origin/integration/niubiz-cert-02-qa` | 8 | 0 | Niubiz + SMTP multiprovider, no en master |

### 2.5 Divergencia de migraciones Prisma (CONFIRMADO)

- `origin/master`, `origin/development` y `origin/qa/stable` comparten **40 migraciones** idénticas.
- `HEAD` (`integration/niubiz-cert-02-qa`) añade **1 migración nueva**: `20261023000000_add_email_campaign_smtp_account` y modifica `prisma/schema.prisma` (feature SMTP DEFAULT/PROV por campaña, `4dc5df9`/`5aa625c`).
- La migración SMTP heredada de `master` local (`74bb8d8`) introducía `@default(PROV)` y **3 migraciones** (`20261009000000_*`, `20261009180000_*`, `20261009190000_*`) que **no están** en ninguna rama remota; la variante actual (`4dc5df9`) es distinta y con default DEFAULT (compatible), pero sigue sin fusionarse a `master`.

### 2.6 Worktrees y cambios locales sin integrar (CONFIRMADO)

- Worktrees relevantes sin integrar: `afiliaciones-integracion-api-recovery` (`integration/recuperar-api-asociados`), `afiliaciones-integracion-qa` (`7285d0e`), `afiliaciones-integracion-prod` (`662983a`), `afiliaciones-qa-post-consolidacion` (`3106816`), `afiliaciones-deploy-prod` (`c9dccbe`), más ~15 `detached HEAD`/`prunable`.
- Cambios **sin commitear** en el worktree auditado: 31 archivos modificados + 14 untracked (desarrollo Niubiz: `PaymentProcessStep`, `StatusPaymentReady`, `Niubiz*`, diagnóstico de sesión, `instrumentation-node.ts`, docs de certificación Niubiz, endpoint `app/api/payments/niubiz/diagnostic/`). Incluye un cambio de infra PROD sin commitear: `infra/terraform/environments/prod/variables.tf` (CIDRs `pgproxy_allowed_cidrs`).

### 2.7 Respuestas a las preguntas de FASE 01

1. **¿Única fuente de verdad?** No. Coexisten `master` (local divergente), `origin/master`, `origin/development`, `origin/qa/stable` y ramas de integración con contenidos distintos. La "verdad" depende de qué rama se despachó a cada entorno.
2. **¿QA y PROD con historias divergentes?** Parcial. `qa/stable` y `master` son linealmente contenedores (qa/stable ⊂ master), pero lo **desplegado** en QA (rama Niubiz `4dc5df9`, 8 commits por delante de master) no coincide con lo desplegado/versionado para PROD (`5bbb30c`). La divergencia real está entre *rama de entorno* y *rama de desarrollo*.
3. **¿Cambios aprobados que no llegaron a principal?** Sí: `8fe8b9f` (fix documental no destructivo, desplegado a QA el 19-oct y luego sobrescrito), `18deb84` (follow-redirects 1.16.1), `74bb8d8`+`e799400` (master local), y la rama Niubiz completa.
4. **¿Merges de entornos en vez de promociones?** Sí. Los PR #22–#25 son "consolidación" de QA y PROD, con commits `merge(qa): …` / `merge(prod): …` (`7285d0e`, `662983a`).
5. **¿Diferencias funcionales que impiden simplificar?** Sí, pero acotadas y resueltas mayormente: SMTP DEFAULT vs PROV (conflicto de configuración), migración `@default(PROV)` incompatible, y la topología de datos QA (PostgreSQL local) vs PROD (RDS).
6. **¿Ramas a preservar por auditoría/rollback?** `origin/master`, `origin/qa/stable`, `origin/development`, `master` local, `backup/local-master-e799400`, `recovery09-subsanacion-fix`/`recovery10-subsanacion-integration`, `integration/niubiz-cert-02-qa`, `release/*`, `hotfix/fijar-ami-prod`, `hotfix/aval-prod-minimal`. (Ver §14.)

---

## 3. Diagrama del pipeline actual (FASE 02)

```
                              ┌──────────────────────────────────────────────────────────────┐
                              │                    DESARROLLO (PC local)                       │
                              │  integration/niubiz-cert-02-qa (4dc5df9) + 31 archivos sin     │
                              │  commitear + master local (e799400, divergente)               │
                              └───────────────┬──────────────────────────────────────────────┘
                                              │  (sin contrato: a veces commit, a veces no)
                                              ▼
        ┌─────────────────────────────────────────────────────────────────────────────────────┐
        │ GITHUB ACTIONS — .github/workflows (2 únicos en master/development/qa)              │
        │  security.yml (PR/push→master): ci → prisma gen → secrets → runtime gate → check →  │
        │                                  build → docker build → smoke (live/ready/no-root)  │
        │  qa-deploy.yml (workflow_dispatch, CUALQUIER rama): quality-gates → build → ECR     │
        │                                  → SSM SendCommand a EC2 QA                         │
        │  prod-deploy.yml — SOLO en hotfix/aval-prod-minimal (NO fusionado a master)          │
        └───────────────┬──────────────────────────────────────┬──────────────────────────────┘
                        │ (QA)                                 │ (PROD, MANUAL)
                        ▼                                      ▼
   ┌─────────────────────────────────────┐   ┌──────────────────────────────────────────────────┐
   │ QA (us-east-2, ultra-lean)          │   │ PROD (us-east-2, HA)                              │
   │  EC2 única (i-095d15242588ec268)    │   │  CloudFront + WAF → ALB → ASG(1 EC2) + LT         │
   │  Caddy + Docker Compose             │   │  ECR afiliaciones-prod-app (IMMUTABLE)            │
   │  PostgreSQL LOCAL (docker)          │   │  RDS PostgreSQL 16 (Single-AZ)                    │
   │  ECR afiliaciones-qa-app            │   │  SSM /afiliaciones/prod/* + Secrets Manager (RDS) │
   │  PAYMENT_PROVIDER=MOCK              │   │  PAYMENT_PROVIDER=NIUBIZ (PRODUCTION)             │
   │  Deploy: SSM doc AfiliacionesQaDeploy│   │  Deploy: runbook manual (terraform apply + docker │
   └─────────────────────────────────────┘   │   build/push + instance refresh)                  │
                                              └──────────────────────────────────────────────────┘

   Migraciones:  NO ejecutadas por ningún workflow. Runbook PHASE 4 = `npx prisma migrate deploy`
                manual. Dockerfile tiene stage `migration` sin cablear.
```

### 3.1 Inventario de workflows (CONFIRMADO)

| Workflow | En `master` | En `development` | En `qa/stable` | En `hotfix/aval-prod-minimal` |
|---|:--:|:--:|:--:|:--:|
| `security.yml` | SÍ | SÍ | SÍ | SÍ |
| `qa-deploy.yml` | SÍ | SÍ | SÍ | SÍ |
| `prod-deploy.yml` | **NO** | **NO** | **NO** | **SÍ (única)** |

### 3.2 Mecánica QA (CONFIRMADO)

- `qa-deploy.yml`: `workflow_dispatch` con `confirm_deploy` booleano (no es aprobación de entorno real). Job `quality-gates` + job `build-and-deploy` con `environment: qa`.
- OIDC con `role-to-assume: ${{ vars.QA_DEPLOY_ROLE_ARN }}`; el módulo `github-actions-qa-deploy` fija el subject OIDC inmutable `repo:iimp-projects@277050971/new-afiliaciones-iimp@1304167655:environment:qa`.
- Imagen `qa-${GITHUB_SHA}-${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}` → push → verificación de digest → `aws ssm send-command` a `i-095d15242588ec268` con documento `AfiliacionesQaDeploy`.
- El documento SSM tiene **rollback automático por trap** (restaura la imagen anterior si el health falla) y smoke tests HTTP (`/api/health/live`, `/ready`, `/login`, `/consulta`).

### 3.3 Mecánica PROD (CONFIRMADO — manual / NO VERIFICADO el commit desplegado)

- `docs/PROD_DEPLOYMENT_RUNBOOK.md` (9 fases): terraform apply → `docker build`/`push` manual a ECR → población SSM/secretos manual → `npx prisma migrate deploy` manual → `terraform apply` para fijar `app_image_tag` → `aws autoscaling start-instance-refresh` → health.
- `prod-deploy.yml` (solo en `hotfix/aval-prod-minimal`): construye desde un `AUTHORIZED_COMMIT_SHA` **hardcodeado** (`a71072a8...`), publica `prod-<sha>`, valida el plan Terraform para que **solo** toque el launch template (rechaza destroy/replace), aplica y hace instance refresh con `MinHealthyPercentage: 0`, y espera health `live`+`ready`. **No ejecuta migraciones** ni el stage `migration` del Dockerfile.
- `variables.tf` PROD: `app_image_tag` con `default = "pending"` (el valor real se pasa por `TF_VAR_app_image_tag`).

### 3.4 Configuración de migraciones (CONFIRMADO)

- `Dockerfile` declara stages `migration` (`CMD prisma migrate deploy`) y `sync-alerts` (`CMD npx tsx scripts/synchronize-alerts.ts`). El stage por defecto es `runner` (web).
- **Ningún workflow dispara `migration` ni `sync-alerts`.** El runbook hace `migrate deploy` manual. No hay `prisma migrate diff` en CI ni gate de compatibilidad N/N-1.

---

## 4. Matriz de diferencias QA vs PROD (FASE 02 — CONFIRMADO)

| Dimensión | QA | PROD | ¿Justificada? |
|---|---|---|---|
| **Quién construye la imagen** | GitHub Actions (`qa-deploy.yml`) | Operador local (`docker build`) o `hotfix/aval-prod-minimal` (no fusionado) | NO |
| **Dónde se construye** | Runner Ubuntu (`ubuntu-latest`, OIDC) | PC local / runner si se fusionara el hotfix | NO |
| **Qué commit usa** | Cualquier rama (`workflow_dispatch`) | `AUTHORIZED_COMMIT_SHA` hardcodeado / SHA manual del runbook | NO |
| **Validaciones** | Terraform fmt/validate + secrets + runtime + check + build + smoke browser | mismas (en el hotfix) + plan Terraform acotado | Parcial |
| **ECR repository** | `afiliaciones-qa-app` | `afiliaciones-prod-app` (IMMUTABLE + scan) | Sí (separación) |
| **Tag de imagen** | `qa-<sha>-<run>-<attempt>` | `prod-<sha>` | Parcial |
| **Digest desplegado** | Verificado vs build | Verificado vs build (solo en hotfix) | Parcial |
| **Autorización** | `confirm_deploy` booleano + `environment: qa` (sin protección) | ninguna automatizada; aprobación humana manual | NO |
| **Mecanismo de deploy** | SSM `AfiliacionesQaDeploy` (compose override + health + rollback por trap) | Terraform LT + `start-instance-refresh` (`MinHealthyPercentage:0`) | Parcial |
| **Rollback** | Automático (restaura imagen previa) | Manual (re-apuntar `app_image_tag` + refresh) | NO |
| **Migraciones** | NO automatizadas | NO automatizadas (manual runbook) | Ambos mal |
| **Base de datos** | PostgreSQL **local** en EC2 (Docker) | RDS PostgreSQL 16 Single-AZ | Riesgo de drift |
| **Pago** | `PAYMENT_PROVIDER=MOCK`, `PAYMENT_ENVIRONMENT=TEST` | `NIUBIZ`, `PRODUCTION` | Sí |
| **Borde** | Caddy (EC2) | CloudFront + WAF + ALB + ACM | Sí (paridad no requerida) |
| **Alta disponibilidad** | EC2 única | ASG min/desired/max = 1 (single instance, self-healing) | Parcial |
| **Secretos** | SSM SecureString (IAM por rol) | SSM SecureString + Secrets Manager (RDS master) | Sí |

**Diferencias injustificadas (accionables):** (1) mecanismo de build/deploy distinto por entorno sin reutilizar artefacto; (2) tag/digest distinto sin promoción; (3) migraciones manuales en ambos; (4) PostgreSQL local en QA vs RDS en PROD (riesgo de comportamiento divergente, p.ej. P1017/extensiones); (5) ausencia de `prod` environment GitHub y de autorización automática.

---

## 5. Causas raíz confirmadas

| # | Causa raíz | Evidencia (archivo/línea/commit) | Categoría |
|---|---|---|---|
| R1 | PROD sin pipeline versionado | `.github/workflows/prod-deploy.yml` existe solo en `hotfix/aval-prod-minimal` (`8dcd506`); `git ls-tree origin/master .github` = 2 workflows | C/G |
| R2 | QA desplegable desde cualquier rama | `qa-deploy.yml:3` (`workflow_dispatch`) sin `deployment_branch_policy`; entorno `qa` sin `protection_rules` (AUDIT-01 §6.2) | G |
| R3 | `AUTHORIZED_COMMIT_SHA` hardcodeado | `hotfix/aval-prod-minimal:.github/workflows/prod-deploy.yml:18` (`a71072a8…`) | G/H |
| R4 | Migraciones fuera de CI | `Dockerfile:72-96` (stage `migration`) sin consumidor; `docs/PROD_DEPLOYMENT_RUNBOOK.md:104-114` (PHASE 4 manual) | C/E |
| R5 | Merge de entornos vs promoción | `7285d0e` `merge(qa): consolidate development…`, `662983a` `merge(prod): consolidate QA…`; PR #22–#25 | A |
| R6 | Ramas divergentes con funcionalidad no integrada | `master` local `ahead 2 behind 89` (`74bb8d8`,`e799400`); `8fe8b9f` solo en `recovery*` | A |
| R7 | Divergencia de esquema | `git diff origin/master HEAD -- prisma/` = `+20261023000000_add_email_campaign_smtp_account`; `@default(PROV)` histórico en `74bb8d8` | E |
| R8 | Repo público sin protección | AUDIT-01 §6.1 (`404 Branch not protected`, rulesets `[]`, secret scanning OFF) | Seguridad |
| R9 | Reconstrucción independiente por entorno | `qa-deploy.yml` build-args `NEXT_PUBLIC_APP_URL=${{ env.QA_BASE_URL }}`; `prod-deploy.yml` build sin arg equivalente | C |
| R10 | Dependencia de PC local | Runbook PHASE 2/4/6 (build, migrar, apply) desde operador; `variables.tf` PROD `app_image_tag="pending"` | G |

Categorías: **A** divergencia Git · **B** config entre entornos · **C** pipeline incompleto · **D** infraestructura · **E** base de datos/migraciones · **F** dependencias/build · **G** ausencia de automatización · **H** procedimiento operativo.

---

## 6. Historial de incidentes relacionados (FASE 03)

| # | Incidente | Evidencia | Causa | Estado |
|---|---|---|---|---|
| I1 | Bloqueo del deploy QA por `follow-redirects` vulnerable | Run `39725978480`, SHA `18b7292`; `security:runtime` (GHSA-q3jh-wrc6-jgq8/GHSA-8r9p-f939-6h3c) | F | CONFIRMADO (resuelto en `18deb84`) |
| I2 | `master` sigue con `follow-redirects` 1.16.0 en PROD | `package.json` `overrides` presente solo en rama Niubiz | F | CONFIRMADO (riesgo abierto) |
| I3 | Fix documental `8fe8b9f` desplegado a QA y luego sobrescrito por Niubiz | `integration/recuperar-api-asociados` (`d6f2845`) → luego `c153a21` | A/G | CONFIRMADO |
| I4 | SMTP `@default(PROV)` que revierte el fix DEFAULT | `74bb8d8` (master local) + 3 migraciones; vs `38c8fe2` canónico | E/A | CONFIRMADO |
| I5 | Reemplazo de instancia por AMI "latest" | `hotfix/fijar-ami-prod` (`3d2eda2`), PR #25; `app_ami_id` fijo en `variables.tf:91` | D | CONFIRMADO |
| I6 | Cambios de infra PROD sin commitear (pgproxy CIDRs) | `git status` → `modified: infra/terraform/environments/prod/variables.tf` | B/D | CONFIRMADO |
| I7 | Divergencia `master` local (`ahead 2, behind 89`) | `git branch -vv master`; commits `74bb8d8`,`e799400` | A | CONFIRMADO |
| I8 | Fallos Prisma P1000 / credenciales RDS | `app/api/health/ready/route.test.ts:35` (mock "password authentication failed"); no hay evidencia de incidente P1000 real en el repo | E | **NO VERIFICADO** (requiere AWS/CloudWatch) |
| I9 | Drift de Secrets Manager / SSM (RDS master secret, parámetros ausentes) | `docs/architecture/qa-otp-integrations-audit.md` (SMTP_* MISSING en QA); runbook PHASE 3 | B | PROBABLE |
| I10 | `security:runtime` como única barrera efectiva | `security.yml:42-43` (blocking) + `audit-exceptions.json` (2 nodemailer NOT_REACHABLE, vencen 2026-12-19) | F | CONFIRMADO (positivo) |

**Distinción hechos vs hipótesis:** I1–I7 son hechos verificables desde Git/archivos. I8–I9 son hipótesis plausibles sin evidencia AWS accesible en esta ejecución (no se declaran como verificadas).

---

## 7. Anti-patrón principal identificado (FASE 04)

El anti-patrón dominante es **"environment branches + merge manual + reconstrucción por entorno"**, compuesto por:

1. **Environment branches divergentes** — `qa/stable`, `development`, `master` coexisten con contenidos distintos; QA real corre código de `integration/niubiz-cert-02-qa`, no de `qa/stable`. Evidencia: §2.4.
2. **Merge manual antes de cada despliegue** — PR #22–#25 son consolidaciones de entorno. Evidencia: `git log --oneline --all` (`7285d0e`, `662983a`, `1d66f78`, `c9dccbe`).
3. **Reconstrucción independiente en PROD** — runbook PHASE 2 (`docker build`) y `prod-deploy.yml` (build propio) no reutilizan la imagen QA. Evidencia: §3.3.
4. **Dependencia de la PC local** — build, migración y `terraform apply` desde operador (runbook). Evidencia: §3.3.
5. **Drift de infraestructura/configuración** — `variables.tf` PROD modificado sin commitear; `app_image_tag="pending"`. Evidencia: `git status`, `prod/variables.tf:82-86`.
6. **Cambios en producción no reflejados en Git** — `chore(infra): reconciliar SIE 8443 y SYS_ADMIN ya aplicados en PROD` (`496a5d5`, `f5a7efa`) documentan configuración aplicada por fuera de Git.
7. **Migraciones no compatibles con despliegues progresivos** — sin `migrate diff`, sin expand/contract, `migrate deploy` manual. Evidencia: §3.4.
8. **Hotfixes sin reconciliación automática** — `hotfix/aval-prod-minimal` (workflow PROD) y `hotfix/fijar-ami-prod` no fueron `downmerge` a todas las ramas.
9. **Workflows duplicados/contradictorios** — dos mecanismos PROD (runbook manual vs `prod-deploy.yml` en hotfix), ninguno en `master`.
10. **Ausencia de manifiesto de release** — sin tags (`git tag -l` = 0), sin release notes, sin `sha256`/digest registrado de lo desplegado.

---

## 8. Comparación de arquitecturas objetivo (FASE 05)

| Criterio | A — Estabilizar modelo actual | B — Trunk-based development | C — Release pipeline con promoción de artefactos |
|---|---|---|---|
| Riesgo de migración | Bajo (incremental) | Alto (elimina ramas de entorno) | Medio (cambia el flujo de build) |
| Reducción de merges | Parcial | Total | Total |
| Complejidad operativa | Sigue alta | Baja | Media |
| Tiempo de despliegue | Sin cambio | Bajo | Bajo |
| Seguridad | Sin cambio (repo público sin protección) | Mejora (protección en 1 rama) | Mejora (aprobación + entorno prod) |
| Auditabilidad | Baja | Media | Alta (digest por versión) |
| Compatibilidad AWS actual | Total | Total | Total (ECR/SSM/Terraform ya soportan) |
| Coste de mantenimiento | Alto (reconciliaciones) | Bajo | Bajo-medio |

### Recomendación: **C sobre la disciplina de B (trunk-based + promoción de artefacto)**

- **B como modelo de ramas:** una rama principal protegida (`main`/`master`) y ramas `feature/*`/`hotfix/*` de vida corta. QA y PROD dejan de ser *ramas* y pasan a ser *entornos de despliegue*.
- **C como modelo de entrega:** una única imagen inmutable por commit, publicada en ECR y **promovida por digest** de QA a PROD, con aprobación de release y rollback por versión.

Esto elimina R1–R6 y R9 sin migrar la infraestructura (el Dockerfile multi-stage, ECR immutable, SSM y el módulo OIDC ya existen y son compatibles).

### Transición gradual (resumen)

1. Congelar y documentar divergencias (§14). 2. Fusionar funcionalidad pendiente a `master` vía PR (seguridad primero). 3. Cablear un único workflow reutilizable `build-and-publish`. 4. Promover el digest QA→PROD. 5. Automatizar migraciones expand/contract como job separado y autorizado. 6. Retirar runbook manual y ramas de entorno.

---

## 9. Arquitectura objetivo recomendada (FASE 06)

### 9.1 Contrato de despliegue habitual

```
1  Dev abre PR feature/* → main (revision + status checks obligatorios)
2  CI valida: ci → prisma generate → secrets → runtime gate → typecheck/lint/test → build
3  CI produce UNA imagen:  <registry>/afiliaciones-app:<git-sha>  (digest inmutable)
4  QA (entorno, no rama) recibe el MISMO digest vía deployment de GitHub
5  QA ejecuta smoke + validaciones funcionales (mock en pago)
6  Se registra APROBACIÓN DE RELEASE (entorno GitHub `prod`, protection rules)
7  PROD recibe el MISMO digest (sin rebuild)
8  Migraciones: job separado, expand/contract, idempotente, autorizado
9  Health check live+ready + canario; evidencia registrada
10 Release manifest: versión, digest, commit, aprobador, migraciones, rollback
```

**Principio rector:** variables y secretos **pueden** diferir por entorno (SSM/Secrets Manager); el **código y la imagen son inmutables** entre QA y PROD. La única diferencia de build permitida es el `ARG NEXT_PUBLIC_APP_URL` (bundle público), que debe inyectarse por entorno **sin** cambiar el digest del código — idealmente moviendo la URL pública a runtime en lugar de bake-time para lograr un único digest literal.

### 9.2 Migraciones expand/contract (evaluación)

Recomendado y factible:
- **Expand:** añadir columna/tabla nueva en una migración compatible hacia atrás; desplegar código que escriba en ambas. Sin `DROP`, sin `ALTER` destructivo, sin `NOT NULL` inmediato.
- **Contract:** en una release posterior, tras verificar que ninguna versión en ejecución depende del esquema anterior.
- Gate de CI: `prisma migrate diff` en PR que toque `schema.prisma` (hoy ausente).
- Idempotencia: `prisma migrate deploy` es idempotente (migration_lock + tabla de historial). No usar `migrate dev` ni `db push` en ningún entorno por encima de desarrollo.

### 9.3 Rollback

- **Aplicación:** re-apuntar el launch template/override al digest anterior + instance refresh (o re-dispatch del run QA anterior). Inmediato y sin pérdida de datos.
- **Datos/migración:** roll-forward preferido; `RESTORE` PITR de RDS solo ante migración fallida, con snapshot previo (runbook PHASE 4 ya lo estipula).
- **Release manifest:** registrar siempre el digest anterior para que el rollback sea una operación de selección, no de reconstrucción.

---

## 10. Evitar cambios manuales innecesarios (FASE 07)

| Operación hoy manual | Convertir en | Notas |
|---|---|---|
| Build/push imagen PROD | Workflow reutilizable `build-and-publish` (una sola vez por commit) | elimina R9 |
| `migrate deploy` | Job separado `migrate` con aprobación y gate `migrate diff` | elimina R4 |
| `terraform apply` PROD | Job `deploy` con `plan` acotado (rechazo de destroy/replace) ya esbozado en `prod-deploy.yml` | elimina R10 |
| `app_image_tag="pending"` | Variable fijada por el pipeline desde el release manifest | elimina drift |
| Ajuste de secretos SSM/Secrets Manager | Config declarativa + check de drift (parámetros esperados vs reales) | reduce I9 |
| Conciliar ramas | Eliminar ramas de entorno; PR contra `main` | elimina R5/R6 |
| Reconciliar QA/DEV/PROD | Promoción de artefacto por digest | elimina R1/R2 |
| Rollback | Release manifest + re-apuntar digest anterior | elimina R10 |

**Separación de funciones y permisos mínimos:** el rol OIDC QA (`github-actions-qa-deploy`) ya está limitado (`ecr:GetAuthorizationToken`/`PutImage`/`DescribeImages`, `ssm:SendCommand` al documento e instancia exactos). Se debe replicar un rol PROD equivalente con permisos de solo-imagen + LT/ASG, sin acceso a Secrets Manager ni RDS para el runner de build (las migraciones, si se automatizan, van en un rol/job separado con permiso mínimo a RDS).

---

## 11. Plan de migración gradual (FASE 08)

- **ETAPA A — Auditoría y diagnóstico (solo lectura):** este informe. Sin cambios.
- **ETAPA B — Estabilización de ramas y configuración (vía PR):** merge de seguridad a `master` (follow-redirects), branch protection + ruleset + secret scanning; decidir integración de `8fe8b9f`, `e799400`, Niubiz, y el default SMTP.
- **ETAPA C — Automatización de builds/releases en entorno de prueba:** workflow reutilizable `build-and-publish` con digest único; migraciones como job separado en un entorno no productivo.
- **ETAPA D — Piloto en QA con autorización:** desplegar QA por `deployment` de GitHub (no `workflow_dispatch` libre) con `deployment_branch_policy` restringida.
- **ETAPA E — Promoción controlada a PROD con aprobación independiente:** entorno GitHub `prod` con `required reviewers`; promover el mismo digest; migraciones expand/contract; health + rollback.
- **ETAPA F — Retiro de procesos antiguos:** desactivar runbook manual, archivar ramas de entorno como `backup/*`, consolidar `development`/`qa/stable`.

Preservar en todo momento: historial Git (tags `backup/pre-<fecha>` sobre ramas divergentes), versiones en ejecución (digest de lo desplegado hoy), rollback, datos (PITR + snapshots), secretos (sin rotación en esta fase) y disponibilidad.

---

## 12. Riesgos y controles

| Riesgo | Severidad | Control propuesto |
|---|---|---|
| Repo público sin protección ni secret scanning | CRÍTICA | Privatizar o ruleset + branch protection + secret scanning push-protection |
| `follow-redirects` 1.16.0 en `master`/PROD | ALTA | Merge `18deb84`; re-desplegar PROD (parche aislado) |
| `8fe8b9f` sin integrar (pérdida documental) | ALTA | Integrar a `main` antes de limpiar `recovery*` |
| `master` local divergente sin push | ALTA | Tag de respaldo + integrar por PR |
| Migración SMTP divergente (`add_email_campaign_smtp_account`) | ALTA | Decidir default (DEFAULT) y fusionar una sola versión |
| `MinHealthyPercentage: 0` en instance refresh PROD | ALTA | Subir a >=1 (o blue/green) antes de go-live con tráfico |
| PostgreSQL local (QA) vs RDS (PROD) | MEDIA | Alinear QA a RDS (o aceptar drift documentado con pruebas de paridad) |
| Migraciones manuales y no compatibles con rollout | MEDIA | expand/contract + `migrate diff` en CI + job autorizado |
| Doble build (`next build` en gates + Dockerfile) | BAJA (perf) | Construir una sola imagen y correr gates sobre el artefacto |

---

## 13. Esfuerzo estimado y dependencias

| Iniciativa | Esfuerzo | Dependencias |
|---|---|---|
| Branch protection / ruleset / secret scanning | 0.5–1 d | Decisión del owner (repo público) |
| Merge de seguridad (`18deb84`) + re-despliegue PROD | 1 d | Acceso AWS + aprobación |
| Integración funcional pendiente (documental, adjuntos, Niubiz, SMTP) | 2–4 d | Resolución de conflictos por archivo; decisión de default SMTP |
| Workflow reutilizable `build-and-publish` (digest único) | 2–3 d | — |
| Entorno GitHub `prod` + `deployment_branch_policy` QA | 0.5 d | Configuración GitHub |
| Migraciones expand/contract + `migrate diff` en CI | 2–3 d | Autorización para tocar `schema.prisma` (AGENTS.md) |
| Rol IAM PROD de mínimo privilegio (OIDC) | 1–2 d | Terraform PROD |
| Retiro de runbook manual y ramas de entorno | 1–2 d | Verificación del nuevo flujo |

**Dependencias transversales:** acceso AWS (hoy NO VERIFICADO el SHA de PROD), `LEGAL_APPROVAL_STATUS` de Niubiz (PENDING), autorización para modificar `prisma/schema.prisma` y para activar protección de ramas/visibilidad.

---

## 14. Cambios que requieren autorización

1. Hacer `master` privado o activar branch protection/ruleset/secret scanning (decisión del owner).
2. Merge de `follow-redirects` 1.16.1 a `master` y re-despliegue de PROD.
3. Integración de `8fe8b9f`, `e799400`, Niubiz y default SMTP (todos tocan código/schema).
4. Cualquier modificación de `prisma/schema.prisma` o nueva migración (AGENTS.md: sin autorización).
5. `terraform apply` en PROD (incluida la variable `app_image_tag`).
6. Rotación de secretos / cambios en Secrets Manager o SSM (excluido de esta ejecución).
7. Cambio de mecanismo de deploy PROD (retirar runbook manual, adoptar pipeline).
8. **Ramas a preservar por auditoría/rollback:** `origin/master`, `origin/qa/stable`, `origin/development`, `master` (local), `backup/local-master-e799400`, `recovery09-subsanacion-fix`, `recovery10-subsanacion-integration`, `integration/niubiz-cert-02-qa`, `integration/recuperar-api-asociados`, `release/*`, `hotfix/fijar-ami-prod`, `hotfix/aval-prod-minimal`.

---

## 15. Limitaciones registradas

- **AWS:** sin acceso/credenciales → commit/digest realmente desplegado en PROD **NO VERIFICADO** (documentado `e856422`/`c3a7127`/`a71072a8` según runbook y hotfix). QA verificado vía evidencia de auditorías previas (run `39803278394`, SHA `c153a21`).
- **GitHub:** configuración de entornos/protección no re-verificada en esta ejecución; se toma de `AFILIACIONES-GIT-AUDIT-01.md` (acceso previo autenticado).
- **P1000/credenciales RDS:** sin evidencia en el repositorio; clasificado NO VERIFICADO.
- No se ejecutó ningún cambio mutante: sin merges, sin migraciones, sin despliegues, sin alteración de infraestructura.

---

## 16. Verificación independiente (2026-10-24)

Verificación de solo lectura sobre el repositorio local (`4dc5df9`) y la API de GitHub (`gh`, cuenta `maxichajaya2`, scopes `repo`/`workflow`/`read:org`). Todo lo aquí listado es **CONFIRMADO** salvo indicación contraria. No altera el diagnóstico original; lo actualiza con evidencia fresca.

### 16.1 Workflows existentes en `master`

```text
git ls-tree origin/master:.github/workflows
  → prod-deploy.yml   (añadido por 7256de7 "ci(prod): agregar workflow de despliegue productivo")
  → qa-deploy.yml
  → security.yml
```

> **Actualización (2026-10-24):** al redactar esta sección `origin/master` era `5bbb30c` (2 workflows). Posteriormente `master` avanzó a `7256de7`, que **añade `prod-deploy.yml`** (274 líneas, con `AUTHORIZED_COMMIT_SHA=a71072a8…` hardcodeado y `MinHealthyPercentage:0`). Ver RELEASE-ARCH-03.md §3.1 para el análisis del `prod-deploy.yml` actual en `master`.

### 16.2 `prod-deploy.yml` (ubicación y contenido — CONFIRMADO)

- `AUTHORIZED_COMMIT_SHA: a71072a8a5963806f93baa2e5c8622b68188cdf0` **hardcodeado** en `env`.
- `environment: prod` en ambos jobs (asume un entorno GitHub que antes no existía; ver 16.5).
- Roles OIDC: `vars.PROD_PUBLISH_ROLE_ARN` (build) y `vars.PROD_DEPLOY_ROLE_ARN` (deploy), separados.
- `terraform plan` **solo** `app_image_tag`; rechaza `destroy`/`replace` y exige tocar `aws_launch_template`.
- Instance refresh con `MinHealthyPercentage: 0` (riesgo de ventana sin capacidad; ver RELEASE-ARCH-02).
- **No** ejecuta migraciones ni el stage `migration`/`sync-alerts` del Dockerfile.

### 16.3 Diferencias `master` ↔ rama de integración (CONFIRMADO)

```text
merge-base(origin/master, HEAD) = 5bbb30c = origin/master
git rev-list --left-right --count origin/master...HEAD = 0  10   (HEAD ahead 10, behind 0)
```

- HEAD es **descendiente lineal** de `master` (sin divergencia): 10 commits adelante.
- `origin/integration/niubiz-cert-02-qa` está `ahead 8` de `master`; el HEAD local añade **2 commits sin push** (`0157765`, `4dc5df9`).

**Diez commits pendientes de integración** (`git log --oneline origin/master..HEAD`):

```text
4dc5df9 feat(correos-masivos): seleccionar cuenta SMTP DEFAULT/PROV por campaña   (sin push)
0157765 fix(afiliaciones): reconocer asociados históricos SIE como aval institucional (sin push)
5937cdb fix(pagos): liberar el botón PAGA AQUÍ tras abrir el checkout
6a77039 fix(pagos): mostrar monto real y capturar código postal del titular
0345d13 fix(niubiz): usar dirección real del titular en dataMap de sesión
c153a21 fix(niubiz): unificar confirmación de facturación y términos y recuperar botón de pago
18deb84 fix(security): actualizar follow-redirects a 1.16.1 (GHSA-q3jh-wrc6-jgq8, GHSA-8r9p-f939-6h3c)
18b7292 feat(niubiz): homologar UX de pago, PDF de términos y corregir build
af878a8 docs(niubiz): reportar auditoría y bloqueo de configuración para despliegue QA (CERT-02)
dd0aecb feat(niubiz): corregir integración Niubiz V3 para certificación
```

### 16.4 Divergencia de esquema Prisma (CONFIRMADO)

```text
git diff --name-status origin/master HEAD -- prisma/
  A  prisma/migrations/20261023000000_add_email_campaign_smtp_account/migration.sql
  M  prisma/schema.prisma
```

`master`/`development`/`qa/stable` comparten 40 migraciones idénticas; HEAD añade 1 migración (SMTP multiprovider) + cambio de `schema.prisma`.

### 16.5 Estado real de GitHub (CONFIRMADO vía API — corrige §6.2 de AUDIT-01)

```text
visibilidad            = public
default_branch         = master
branch protection      = 404 "Branch not protected"  (sin protección)
rulesets               = []  (ninguno)
```

Entornos:

| Entorno | id | creado | protection_rules | deployment_branch_policy |
|---|---|---|---|---|
| `prod` | 25235196389 | **2026-10-24** | `required_reviewers` (`maxichajaya2`) | `null` |
| `qa` | 22498711825 | 2026-09-22 | `[]` (ninguna) | `null` |

**Actualización relevante:** el entorno GitHub `prod` **ya existe** (creado 2026-10-24) con revisor obligatorio, pero `deployment_branch_policy = null` (cualquier rama puede desplegar) y `can_admins_bypass = true`. El entorno `qa` sigue sin protección y sin política de rama.

### 16.6 `NEXT_PUBLIC_APP_URL` — ¿bake-time o runtime? (CONFIRMADO)

- `grep "NEXT_PUBLIC_APP_URL"` sobre `*.tsx` = **0 coincidencias**: ningún componente de cliente lo lee.
- Se consume **solo en servidor**: `lib/config/env.ts`, `modules/auth/account-activation/service.ts`, `NotifySponsorsService`, `NotifyApplicantService`, tests.
- `NEXT_PUBLIC_*` únicamente se inlina en el bundle de cliente; al no usarse en cliente, el `ARG NEXT_PUBLIC_APP_URL` del `Dockerfile:42` **no altera el bundle**. Es una `ENV` sobrescrita en runtime por `app.env` (`prod/user_data.sh.tpl:102`) y por la inyección SSM de QA.
- **Conclusión:** la reconstrucción por entorno es **convención** (repos ECR distintos + tags + build-arg), no una necesidad técnica del bundle. Es factible **construir una vez y promover el mismo digest**; el cambio es de registro/tag/promoción, no de aplicación. Refina la hipótesis "digest literal único" de §9.1: es alcanzable sin mover código.

### 16.7 `follow-redirects` en PROD (distinción hecho vs hipótesis)

- **HECHO:** `origin/master:package.json` tiene `overrides` **sin** `follow-redirects`; HEAD lo fija en `1.16.1` (GHSA-q3jh-wrc6-jgq8, GHSA-8r9p-f939-6h3c).
- **HIPÓTESIS (NO VERIFICADO):** que PROD ejecute un artefacto vulnerable. Sin acceso AWS no se puede confirmar el commit/digest realmente desplegado (el runbook congela `c3a7127`; el hotfix usa `a71072a8`; ninguno verificable desde el repo). **No se declara vulnerabilidad confirmada en PROD** sin evidencia del artefacto desplegado.

### 16.8 Recuentos

```text
ramas locales  = 55
ramas remotas  = 41
tags           = 0
```

---

## Resultado obligatorio

```text
RELEASE_ARCH_STATUS            = PASS
BRANCH_DIVERGENCE_ANALYZED     = YES
ROOT_CAUSE_IDENTIFIED          = YES
QA_PROD_DRIFT_IDENTIFIED       = YES
CURRENT_PIPELINE_DOCUMENTED    = YES
TARGET_ARCHITECTURE_DESIGNED   = YES
MIGRATION_PLAN_READY           = YES
MERGES_EXECUTED                = NO
QA_MODIFIED                    = NO
PROD_MODIFIED                  = NO
AWS_MODIFIED                   = NO
```
