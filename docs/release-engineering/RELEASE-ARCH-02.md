# RELEASE-ARCH-02 — Plan de implementación y prioridades de entrega continua

- **Sistema:** Afiliaciones IIMP
- **Repositorio:** `iimp-projects/new-afiliaciones-iimp` (GitHub, público)
- **Deriva de:** `docs/release-engineering/RELEASE-ARCH-01.md` (diagnóstico) y su verificación independiente 2026-10-24 (§16)
- **Fecha:** 2026-10-24
- **Modalidad:** Plan de SOLO LECTURA. No se ejecuta ningún merge, push, despliegue, migración ni cambio AWS/QA/PROD. Este documento define *qué* hacer y *en qué orden*; no ejecuta nada.

Cada propuesta se marca **INMEDIATA** (aprobable sin tocar AWS/schema/secretos), **AUTORIZACIÓN PREVIA** (toca AWS, `schema.prisma`, secretos o PROD) o **ESTRUCTURAL** (cambio de flujo que se activa por etapas).

---

## 1. Estado objetivo (resumen)

```text
PR feature/* → main (protegida, checks obligatorios, secret scanning)
  → CI: secrets → runtime gate → typecheck/lint/test → build
  → UNA imagen <registry>/afiliaciones-app:<sha> (digest inmutable)
  → QA (entorno, no rama) recibe el MISMO digest (pago mock)
  → APROBACIÓN DE RELEASE (entorno GitHub `prod`, required_reviewers)
  → PROD recibe el MISMO digest (promoción por retag/digest, sin rebuild)
  → Migraciones: job separado expand/contract + `prisma migrate diff` en CI
  → Release manifest: versión, digest, commit, aprobador, migración, rollback
```

Hecho clave habilitante (RELEASE-ARCH-01 §16.6): `NEXT_PUBLIC_APP_URL` es **server-only** (0 referencias en componentes de cliente), por lo que la URL pública se inyecta en runtime y **no** obliga a reconstruir por entorno. El "digest único QA→PROD" es alcanzable con cambios de registro/tag/promoción, sin tocar la aplicación.

---

## 2. Plan por etapas

### ETAPA B — Estabilización de ramas y seguridad (sin AWS)

| # | Acción | Tipo | Prioridad | Evidencia/Riesgo |
|---|---|---|---|---|
| B1 | Activar **branch protection** + **ruleset** en `master` (PRs obligatorios, checks `security.yml`, sin force-push, sin borrado) | INMEDIATA (decisión del owner) | P0 | `master` hoy sin protección (API 404); repo **público** |
| B2 | Activar **secret scanning + push protection** | INMEDIATA (decisión del owner) | P0 | `rulesets = []`; sin secret scanning |
| B3 | Merge de seguridad `18deb84` (`follow-redirects` 1.16.1) a `master` por PR | INMEDIATA (PR, sin AWS) | P0 | HEAD `ahead 10` incluye el fix; `master` no lo tiene |
| B4 | Verificar/ajustar el entorno GitHub `prod`: fijar `deployment_branch_policy` a `master` | INMEDIATA (config GitHub) | P1 | `prod` existe (2026-10-24) con `required_reviewers`, pero `deployment_branch_policy = null` |
| B5 | Fijar `deployment_branch_policy` de QA (restringir a ramas autorizadas) | INMEDIATA (config GitHub) | P1 | `qa` sin protección ni política |
| B6 | Resolver divergencia de rama: merge de la rama de integración a `master` (lineal, `ahead 10`), decidiendo SMTP **DEFAULT** (no `PROV`) | AUTORIZACIÓN PREVIA (toca `schema.prisma`/migración) | P1 | `+1` migración + `M schema.prisma` |

### ETAPA C — Automatización del build (un artefacto por commit)

| # | Acción | Tipo | Prioridad |
|---|---|---|---|
| C1 | Crear workflow reutilizable `build-and-publish.yml` (una imagen por SHA, `provenance` habilitado, digest como output) | ESTRUCTURAL (CI, sin AWS) | P1 |
| C2 | Eliminar el `npm run build` redundante de `quality-gates` (build único en la imagen; ver parche DOCKER-OPT-02) | ESTRUCTURAL (CI) | P2 |
| C3 | Adoptar **un solo repositorio ECR** (o promoción por retag entre `afiliaciones-qa-app` y `afiliaciones-prod-app`) para que QA y PROD referencien el mismo digest | AUTORIZACIÓN PREVIA (AWS) | P1 |
| C4 | Publicar el **release manifest** (commit, digest, aprobador, migración) en cada build | ESTRUCTURAL | P2 |

### ETAPA D — QA por despliegue declarativo (entorno, no `workflow_dispatch` libre)

| # | Acción | Tipo | Prioridad |
|---|---|---|---|
| D1 | Desplegar QA vía **GitHub `deployment`** (no `workflow_dispatch` desde cualquier rama) con `deployment_branch_policy` restringida | ESTRUCTURAL (CI) | P1 |
| D2 | QA ejecuta smoke + validación funcional sobre el **mismo digest** que luego se promueve | ESTRUCTURAL | P2 |

### ETAPA E — Promoción controlada a PROD (mismo digest)

| # | Acción | Tipo | Prioridad |
|---|---|---|---|
| E1 | Reutilizar el mecanismo de `prod-deploy.yml` (hoy solo en `hotfix/aval-prod-minimal`) pero **sin** `AUTHORIZED_COMMIT_SHA` hardcodeado: promover el digest validado en QA | AUTORIZACIÓN PREVIA (AWS + PROD) | P0 |
| E2 | Reemplazar `MinHealthyPercentage: 0` por `>=1` (o blue/green) antes de tráfico real | AUTORIZACIÓN PREVIA (AWS) | P0 |
| E3 | Crear rol IAM PROD de mínimo privilegio (OIDC, solo imagen + LT/ASG), espejo del rol QA | AUTORIZACIÓN PREVIA (Terraform PROD) | P1 |
| E4 | `app_image_tag` fijado por el pipeline (no `"pending"` ni manual) | AUTORIZACIÓN PREVIA (Terraform PROD) | P1 |

### ETAPA F — Migraciones y retiro del proceso manual

| # | Acción | Tipo | Prioridad |
|---|---|---|---|
| F1 | Gate CI `prisma migrate diff` en PR que toque `schema.prisma` | INMEDIATA (CI, sin AWS) | P1 |
| F2 | Migraciones **expand/contract** como job separado y autorizado (stage `migration` del Dockerfile hoy sin consumidor) | AUTORIZACIÓN PREVIA (RDS) | P1 |
| F3 | Retirar `docs/PROD_DEPLOYMENT_RUNBOOK.md` manual y archivar ramas de entorno como `backup/*` | ESTRUCTURAL | P2 |
| F4 | Alinear QA a RDS (o documentar drift con pruebas de paridad; hoy QA usa PostgreSQL local vs RDS en PROD) | AUTORIZACIÓN PREVIA (AWS) | P2 |

---

## 3. Matriz de riesgos

| ID | Riesgo | Probabilidad | Impacto | Severidad | Control |
|---|---|---|---|---|---|
| R-A | Repo público sin protección ni secret scanning | Alta | Crítico | **CRÍTICA** | B1 + B2 (privatizar o ruleset + push protection) |
| R-B | `follow-redirects` 1.16.0 en `master` (PROD probable expuesto) | Media | Alto | **ALTA** | B3 + verificación del digest desplegado en PROD (no asumir) |
| R-C | `deployment_branch_policy = null` (cualquier rama → `prod`/`qa`) | Alta | Alto | **ALTA** | B4 + B5 |
| R-D | `AUTHORIZED_COMMIT_SHA` hardcodeado en `prod-deploy.yml` | Media | Medio | MEDIA | E1 (promover digest validado, sin SHA fijo) |
| R-E | `MinHealthyPercentage: 0` en instance refresh PROD | Media | Alto | **ALTA** | E2 (>=1 o blue/green) |
| R-F | Migración SMTP divergente (`add_email_campaign_smtp_account` + `@default(PROV)` histórico) | Alta | Alto | **ALTA** | B6 (default DEFAULT) + F1/F2 |
| R-G | Funcionalidad no integrada (`8fe8b9f`, `74bb8d8`+`e799400`, Niubiz) en riesgo de pérdida | Media | Alto | **ALTA** | Tag `backup/pre-*` antes de limpiar; integrar por PR |
| R-H | `master` local divergente (`ahead 2, behind 89`) | Media | Medio | MEDIA | Respaldo `backup/local-master-e799400` + decisión de integración |
| R-I | PostgreSQL local (QA) vs RDS (PROD) → drift de comportamiento | Media | Medio | MEDIA | F4 |
| R-J | Migraciones manuales, no compatibles con rollout | Media | Medio | MEDIA | F1 + F2 (expand/contract) |
| R-K | Doble build (`next build` en gates + Dockerfile) | Baja | Bajo | BAJA | C2 (perf) |
| R-L | Reconstrucción por entorno sin promoción de artefacto | Alta | Medio | MEDIA | C3 + E1 |

---

## 4. Cambios aprobables inmediatamente (sin AWS/schema/secretos)

1. **B3** — Merge por PR de `18deb84` (`follow-redirects` 1.16.1) a `master`. Solo `package.json` + `package-lock.json`; no toca infra ni schema.
2. **B1/B2** — Branch protection + ruleset + secret scanning en `master` (decisión de configuración GitHub, sin código).
3. **B4/B5** — Fijar `deployment_branch_policy` de los entornos `prod` y `qa` (configuración GitHub).
4. **C1/C2** — Workflow reutilizable `build-and-publish` + eliminación del doble build (solo CI; ver parche DOCKER-OPT-02).
5. **F1** — Gate `prisma migrate diff` en PR que toque `schema.prisma` (solo CI, no muta esquema).

## 5. Cambios que requieren autorización previa

1. **B6** — Merge de la rama de integración a `master` con la migración `20261023000000_add_email_campaign_smtp_account` (toca `schema.prisma`/migración).
2. **C3** — Unificar repos ECR o habilitar promoción por retag entre QA y PROD (AWS).
3. **E1/E2/E3/E4** — Adoptar `prod-deploy.yml` sin SHA hardcodeado, `MinHealthyPercentage >= 1`, rol IAM PROD OIDC, y `app_image_tag` gestionado por el pipeline (Terraform PROD).
4. **F2** — Automatizar migraciones `prisma migrate deploy` como job autorizado (RDS).
5. **F3** — Retirar el runbook manual y archivar ramas de entorno.
6. **F4** — Alinear QA a RDS (AWS) o formalizar el drift.
7. **Cualquier `terraform apply`/rotación de secretos/cambio en Secrets Manager o SSM.**

---

## 6. Orden recomendado (dependencias)

```text
P0: B1+B2 (protección)  →  B3 (security fix)  →  E1/E2 (arreglar PROD deploy) 
P1: B4+B5 (branch policy)  →  C1 (build reutilizable)  →  C3 (un solo ECR) 
P2: D1 (QA por deployment)  →  E3/E4 (IAM/app_image_tag)  →  F1+F2 (migraciones)
P3: F3 (retirar manual)  →  F4 (paridad de datos)
```

Criterio de avance: cada etapa se valida con el `release manifest` (digest + commit + aprobador + rollback) y no se promueve a PROD sin que QA haya validado **el mismo digest**.

---

## Resultado obligatorio

```text
RELEASE_ARCH_02_STATUS            = PASS
PLAN_STAGES_DEFINED               = YES
RISK_MATRIX_DELIVERED             = YES
IMMEDIATE_APPROVALS_LISTED        = YES
PRIOR_AUTH_REQUIREMENTS_LISTED    = YES
MERGES_EXECUTED                   = NO
PUSHES_EXECUTED                   = NO
MIGRATIONS_EXECUTED               = NO
QA_MODIFIED                       = NO
PROD_MODIFIED                     = NO
AWS_MODIFIED                      = NO
```
