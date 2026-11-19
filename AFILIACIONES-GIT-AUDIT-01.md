# AFILIACIONES-GIT-AUDIT-01

## Auditoría integral DEV / QA / PROD, ramas huérfanas y rendimiento CI/CD

- **Sistema:** Afiliaciones IIMP
- **Repositorio:** `iimp-projects/new-afiliaciones-iimp` (GitHub)
- **Modalidad:** Diagnóstico de solo lectura (sin merges, rebases, resets, force-push, migraciones ni cambios AWS)
- **Fecha de auditoría:** 2026-10-22
- **Remote:** `origin` = https://github.com/iimp-projects/new-afiliaciones-iimp.git
- **Worktree auditado:** `C:\xampp\htdocs\afiliaciones-desarrollo`

Cada hallazgo se marca como **CONFIRMADO**, **PROBABLE** o **NO VERIFICADO**.

---

## 1. Estado actual de las ramas (FASE 01)

### 1.1 Remotos
| Remoto | URL | Rol |
|---|---|---|
| `origin` | https://github.com/iimp-projects/new-afiliaciones-iimp.git | Único remoto (fetch y push) |

**CONFIRMADO** — No existen remotos adicionales (`dev`, `qa`, `prod`, mirrors, etc.).

### 1.2 Rama actual y HEAD
- Rama actual: `integration/niubiz-cert-02-qa`
- HEAD: `c153a21` `fix(niubiz): unificar confirmación de facturación y términos y recuperar botón de pago`
- Autor: Max Ichajaya · 2026-10-22 10:16:19 -0500
- Rama con `upstream` **sin configurar** (tracking roto/ausente).

### 1.3 Repositorio
| Propiedad | Valor |
|---|---|
| Visibilidad | **PUBLIC** |
| Rama por defecto | `master` |
| Último push | 2026-10-22T15:16:26Z |

### 1.4 Recuento de ramas
- **Ramases remotas (`origin/*`):** 33
- **Ramas locales:** 49
- **Worktrees:** 27 (varios en `detached HEAD` y `prunable`)

### 1.5 Tags / releases
- Tags: **1** — `v2.0-auth-architecture` (`468077b2`)
- Releases de GitHub: **ninguna**

### 1.6 Ramas sin upstream o tracking roto (CONFIRMADO)
Las siguientes ramas locales **no tienen upstream configurado**:

`backup/integration-4ec0240`, `backup/local-master-e799400`, `feature/api-verificacion-asociados`, `feature/correos-masivos-worker`, `feature/mejoras-generales-sistema`, `feature/niubiz-cert-01`, `hotfix/qa-whatsapp-wamid-tracing`, `integration/afiliaciones-consolidacion-20261016`, `integration/niubiz-cert-02-qa` (HEAD), `integration/recuperar-api-asociados`, `recovery09-subsanacion-fix`, `release/carnet-notifications-prod`, `release/carnet-preview-prod`, `release/correos-masivos-prod`, `release/correos-masivos-worker-prod`, `release/directorio-unificado-prod`, `release/prod-summary-80032`, `release/sie-historicos-qa`

Otras con tracking a rama remota borrada (`gone`): `feature/consulta-pagos-configuracion`, `feature/mejoras-integrales-afiliaciones`.

### 1.7 Tracking con divergencia notable (CONFIRMADO)
| Rama local | Upstream | Estado |
|---|---|---|
| `master` | `origin/master` | **ahead 2, behind 89** (divergente, local desactualizado) |
| `deploy/prod-c9dccbe` | `origin/master` | behind 1 |
| `development/afiliaciones-post-consolidacion` | `origin/master` | behind 1 |
| `release/qa-post-consolidacion` | `origin/master` | behind 47 |
| `qa/adjuntos-opcionales` | `origin/qa/adjuntos-opcionales` | ahead 1 |

### 1.8 Modificaciones sin confirmar en el worktree auditado (CONFIRMADO)
```
 M AGENTS.md
 M infra/terraform/environments/prod/variables.tf
 M instrumentation.ts
 M modules/afiliaciones/postulacion/Services/ValidateSponsorService.ts
 M modules/auth/login/repository.ts
 M modules/auth/login/service.ts
 M modules/auth/security/repository.ts
 M next.config.ts
?? instrumentation-node.ts
```
> Cambios de desarrollo en curso (Niubiz + tolerancia a `must_change_password` + CSP). **No forman parte de ningún commit.** El cambio en `infra/terraform/environments/prod/variables.tf` (CIDRs de pgproxy) es infraestructura PROD sin confirmar.

---

## 2. Topología real de ambientes (FASE 02)

### 2.1 Rama de desarrollo (DEV)
- **CONFIRMADO:** `integration/niubiz-cert-02-qa` (`c153a21`). Es la rama de trabajo activa (certificación Niubiz CERT-02). Contiene todo `master` + 5 commits Niubiz.

### 2.2 Rama de QA
- **Rama nominal QA:** `qa/stable` (`origin/qa/stable` = `869a117`).
- **CONFIRMADO:** la rama `qa/stable` está **desactualizada** (6 commits por detrás de `master`). El despliegue QA **no está atado a `qa/stable`**: se hace por `workflow_dispatch` de **cualquier rama** (histórico de deployments lo demuestra: `master`, `qa/*`, `feature/*`, `integration/*`, `recovery*`).

### 2.3 Rama de producción (PROD)
- **Rama PROD:** `master` (`origin/master` = `5bbb30c`).
- **CONFIRMADO:** **no existe workflow de despliegue PROD** en el repositorio (solo `qa-deploy.yml` y `security.yml`). PROD se despliega **manualmente** vía Terraform + SSM + ECR (`afiliaciones-prod-app`), según `docs/PROD_DEPLOYMENT_RUNBOOK.md`.
- **NO VERIFICADO:** commit exacto desplegado en PROD. Documentado como `e856422` (imagen `prod-e856422-enrich`, `docs/consolidacion`); el runbook congela `c3a7127`. El `app_image_tag` en Terraform PROD sigue con `default = "pending"`. No hay acceso AWS para confirmar.

### 2.4 Commit desplegado actualmente (QA)
- **CONFIRMADO (evidencia GitHub):**
  - Último despliegue QA exitoso: run `39797247964`, SHA `18deb84` (2026-10-22T14:40:05Z).
  - Despliegue QA en curso al momento de la auditoría: run `39803278394`, SHA `c153a21` (HEAD).
  - Previos: `d6f2845` (recuperar-api-asociados, 19-oct), `d0a0aba` (recovery10, 19-oct), `5bbb30c` (master, 18-oct).

### 2.5 Commit desplegado actualmente (PROD)
- **NO VERIFICADO / PROBABLE `e856422`.** Sin workflow ni entorno GitHub `prod`; imposible demostrar desde el repositorio sin acceso AWS.

---

## 3. Matriz comparativa DEV / QA / PROD (FASE 03)

La topología actual es una **cadena lineal** (CONFIRMADO):

```
qa/stable (869a117)  →  master/PROD (5bbb30c)  →  integration/niubiz-cert-02-qa/DEV (c153a21)
```

| Comparación | Ahead | Behind | Cambios exclusivos | Riesgo |
|---|---:|---:|---|---|
| **DEV ↔ QA** (`c153a21` vs `869a117`) | 11 | 0 | 5 Niubiz (`dd0aecb`,`af878a8`,`18b7292`,`18deb84`,`c153a21`) + 6 de master (API verificación asociados, enriquecimiento SIE, fix AMI, consolidación prod) | **ALTO** — `qa/stable` es una rama obsoleta; el "QA real" no está en esta rama |
| **QA ↔ PROD** (`869a117` vs `5bbb30c`) | 0 | 6 | `6aad2e3` enriquecimiento SIE, `662983a`/`1d66f78` consolidación prod (PR #24), `3d2eda2`/`c9dccbe` fix AMI (PR #25), `5bbb30c` API verificación asociados | **ALTO** — rama `qa/stable` no contiene la verificación institucional de asociados ni el fix de AMI |
| **DEV ↔ PROD** (`c153a21` vs `5bbb30c`) | 5 | 0 | `dd0aecb`, `af878a8`, `18b7292`, `18deb84`, `c153a21` (Niubiz CERT + fix follow-redirects) | **ALTO** — Niubiz y el fix de seguridad `follow-redirects` **no están en PROD** |

Detalles (CONFIRMADO):

- **Prisma / migraciones:** **sin diferencias** DEV ↔ PROD (`git diff --name-status origin/master...HEAD -- prisma/` = vacío). Las correcciones Niubiz son solo código + tests + docs.
- **Dependencias / lockfile:** DEV agrega 1 línea en `package.json` (override `"follow-redirects": "1.16.1"`) y ajusta `package-lock.json`. **PROD (`master`) NO tiene este override.**
- **Infraestructura:** `infra/terraform/environments/prod/variables.tf` difiere entre ramas (CIDRs pgproxy), con modificación local **sin commitear**.

---

## 4. Inventario de ramas sueltas (FASE 04)

Convenciones: INTEGRADA = tip es ancestro de `master`; SQUASH/CHERRY-PICK = contenido en master vía PR con squash o patch-id equivalente; PENDIENTE = contenido no presente en master; DIVERGENTE = contenidos incompatibles; OBSOLETA = superada por otra.

| Rama | Commit | Clasificación | Notas |
|---|---|---|---|
| `qa/stable` (`origin/qa/stable`) | `869a117` | INTEGRADA (base de master) | rama nominal QA, 6 detrás de master |
| `feature/actualizar-contenido` | `134372e` | **PENDIENTE** | PR #19 ABIERTO desde 01-oct (contenido/textos) |
| `feature/carnet-virtual-mvp` | `613ff4d` | SQUASH/CHERRY-PICK | PR #20 mergeado; tip tiene 1 test extra (`613ff4d`) no incorporado |
| `fix/ci-prisma-generate` | `951b544` | SQUASH | PR #21 mergeado; contenido ya en `security.yml` |
| `fix/afiliaciones-legacy-specialty-compatibility` | `c579216` | OBSOLETA | superada por `f00a5d3` (en master) |
| `hotfix/containment-subsanacion` | `6da2bfc` | OBSOLETA (no activar) | contención temporal, superada por fix canónico |
| `recovery09-subsanacion-fix` | `8fe8b9f` | **PENDIENTE** | fix `sincronizar documentos sin borrar referencias` (deepMerge) NO está en master |
| `recovery10-subsanacion-integration` (`origin/recovery10-...`) | `d0a0aba` | PARCIAL | `d0a0aba` (compat legacy) = eq. a `f00a5d3` (ya en master); pero arrastra `8fe8b9f` |
| `integration/recuperar-api-asociados` | `d6f2845` | PARCIAL | merge de API asociados + subsanación legacy; arrastra `8fe8b9f` |
| `integration/niubiz-cert-02-qa` | `c153a21` | **PENDIENTE** (DEV activo) | Niubiz CERT + fix follow-redirects, no en master |
| `feature/niubiz-cert-01` / `feature/api-verificacion-asociados` | `5bbb30c` | INTEGRADA | punta = master (ya fusionada) |
| `master` (local) | `e799400` | **DIVERGENTE / LOCAL** | 2 commits únicos no pusheados (ver §5.3) |
| `release/directorio-unificado-prod` | `6aad2e3` | INTEGRADA (vía PR #24) | enriquecimiento histórico ya en master |
| `release/sie-historicos-qa` | `a7f55ff` | DIVERGENTE (provisión PENDING) | provisión PENDING exclusiva, preservada en origen |
| `hotfix/fijar-ami-prod` | `3d2eda2` | INTEGRADA (PR #25) | fix AMI, ya en master |
| Resto `qa/*`, `fix/*` (correos-masivos) | — | INTEGRADA (ancestros de master) | ver lista `git branch -r --merged origin/master` |

### 4.1 Funcionalidades existentes en una rama pero ausentes en QA o PROD (CONFIRMADO)

| Funcionalidad | Origen | ¿En PROD/master? | ¿En DEV? | Riesgo de pérdida |
|---|---|---|---|---|
| **Niubiz CERT-02** (UX pago, PDF términos, confirmación facturación) | `integration/niubiz-cert-02-qa` | NO | SÍ | si no se mergea a master |
| **Fix `follow-redirects` 1.16.1** (GHSA-q3jh-wrc6-jgq8, GHSA-8r9p-f939-6h3c) | `18deb84` (Niubiz) | NO | SÍ | **SEGURIDAD** — PROD vulnerable |
| **Sincronización documental "sin borrar referencias" + `deepMerge`** | `recovery09`/`recovery10`/`recuperar-api-asociados` (`8fe8b9f`) | NO | NO | **ALTO** — solo en ramas recovery; se desplegó a QA el 19-oct y nunca se mergeó |
| Selección SMTP + cuota por proveedor | `master` local `74bb8d8` | NO (local) | NO | ALTO — solo en `master` local divergente |
| `fix(expedientes): adjuntar evidencia opcional` | `master` local `e799400` / `qa/adjuntos-opcionales` | NO (local) | NO | MEDIO — local + `backup/local-master-e799400` |
| Provisión SIE PENDING | `release/sie-historicos-qa` (`a7f55ff`) | NO | NO | BAJO (decisión de seguridad, preservada) |
| Variante SIE del carnet (validaciones activas) | worktree original (untracked) | NO | NO | MEDIO (respaldo local) |

---

## 5. Conflictos identificados (FASE 05)

### 5.1 Archivos con modificaciones simultáneas entre ramas (CONFIRMADO)
La consolidación previa (docs/consolidacion) ya resolvió la mayoría; los puntos calientes residuales son:

- `modules/communications/Services/MailService.ts` y `CampaignMailService` — **SMTP DEFAULT (master) vs PROV (master-local `e799400`)**. Si se mergeara `master` local, reintroduciría `new MailService("PROV")` sin circuit-breaker.
- `prisma/schema.prisma` + migraciones SMTP — master-local tiene **3 migraciones extra** (`20261009000000_add_email_campaign_smtp_account`, `20261009180000_add_smtp_daily_quota`, `20261009190000_add_email_campaign_paused_by_quota`), la primera define `DEFAULT 'PROV'`.
- `infra/terraform/environments/prod/*` — difiere entre ramas (pgproxy/security/campaign-send-tick); la modificación local no commiteada amplía CIDRs.
- `modules/auth/context/repository.ts` — modificado en `18b7292` (fix typecheck) y también en el working tree sin commitear.

### 5.2 Commits revertidos / cherry-picks duplicados (PROBABLE)
- Carnet MVP (#20) y CI Prisma (#21) están en master como **squash/merge**, con las ramas `feature/carnet-virtual-mvp` y `fix/ci-prisma-generate` avanzando después del merge (tip no es ancestro). Documentado previamente como cherry-picks equivalentes (`1192d4b`, `5f6971d`).

### 5.3 Commits realizados solo en `master` local (CONFIRMADO — riesgo de pérdida)
`master` local (`e799400`) está **ahead 2, behind 89** de `origin/master`:

- `74bb8d8` `feat(correos-masivos): seleccion de cuenta SMTP y cuota diaria por proveedor` (+ 3 migraciones)
- `e799400` `fix(expedientes): adjuntar evidencia opcional en correos de cambio de estado`

Estos 2 commits **nunca fueron pusheados** y hoy son inalcanzables desde `origin/master`. Solo subsisten en `master` local y en `backup/local-master-e799400` (y `e799400` también en `qa/adjuntos-opcionales` → `41dcba2` en origin).

### 5.4 Commits realizados directamente en QA o PROD (CONFIRMADO para QA)
- El flujo QA permite `workflow_dispatch` desde **cualquier rama** (no hay `deployment_branch_policy`). Se han desplegado a QA ramas `feature/*`, `qa/*`, `recovery*` e `integration/*` directamente, sin pasar por `master`. Esto explica por qué el "QA desplegado" (18deb84/Niubiz) está por delante de `qa/stable`.

### 5.5 Cambios de esquema Prisma incompatibles (CONFIRMADO)
- Master-local (`e799400`) tiene 3 migraciones SMTP que **no están** en `origin/master` ni en DEV. La migración `add_email_campaign_smtp_account` introduce `DEFAULT 'PROV'`, incompatible con el fix canónico `38c8fe2` (DEFAULT institucional).

### 5.6 Pull requests abiertos / bloqueados (CONFIRMADO)
| PR | Estado | Título | Rama | Notas |
|---|---|---|---|---|
| #19 | **OPEN** | "Se actualiza contenido y se levanta observaciones de texto" | `feature/actualizar-contenido` | abierto 01-oct, sin movimiento |
| #1 | CLOSED | "Landingpage" | `landingpage` | cerrado sin merge |

No hay PRs bloqueados pendientes de revisión adicionales.

---

## 6. Restricciones de GitHub y CI/CD (FASE 06)

### 6.1 Protección de ramas y rulesets (CONFIRMADO)
- **Branch protection en `master`: NO configurada** (`GET /branches/master/protection` → 404 "Branch not protected").
- **Rulesets: ninguno** (`[]`).

### 6.2 Entornos (CONFIRMADO)
- Único entorno: **`qa`** (id `22498711825`), creado 22-sep-2026.
  - `protection_rules: []` (sin reglas de protección).
  - `can_admins_bypass: true`.
  - `deployment_branch_policy: null` (no restringe qué rama puede desplegar).
- **No existe entorno `prod`.**

### 6.3 Workflows y permisos (CONFIRMADO)
| Workflow | Disparadores | Permisos | Concurrencia |
|---|---|---|---|
| `qa-deploy.yml` | `workflow_dispatch` (input `confirm_deploy` booleano) | `contents: read`, `id-token: write` (OIDC AWS) | `group: deploy-qa`, `cancel-in-progress: false` |
| `security.yml` | `pull_request`, `push` a `master` | `contents: read` | por `github.ref`, `cancel-in-progress: true` |

### 6.4 Quality gates activos (CONFIRMADO)
- `security:secrets` (escaneo de secretos commitados) — blocking.
- `security:runtime` (`npm audit --omit=dev --omit=optional`, CRITICAL/HIGH, excepciones en `scripts/security/audit-exceptions.json`) — **BLOCKING**.
- `security:dependencies` (`npm audit` árbol completo) — reporting (`continue-on-error`).
- `check` = typecheck + eslint + vitest — blocking.
- `build` + smoke de Chromium/PDF + fail-fast sin config + health/readiness — blocking.

### 6.5 Hallazgo del workflow fallido `39725978480` y commit `18b7292` (CONFIRMADO)
- Run `39725978480` (Deploy QA, rama `integration/niubiz-cert-02-qa`, HEAD `18b7292`, `workflow_dispatch`, run #124).
- **Causa:** falló en el step **"Check runtime dependencies"** (`npm run security:runtime`) — **SECURITY_RUNTIME_GATE bloqueó** por advisory de `follow-redirects` (GHSA-q3jh-wrc6-jgq8 / GHSA-8r9p-f939-6h3c) presente en `18b7292`.
- Duración total: 1m01s. El job `Build, publish and deploy QA` quedó `skipped`.
- **Resolución posterior:** commit `18deb84` `fix(security): actualizar follow-redirects a 1.16.1` → run `39797247964` exitoso (SHA `18deb84`).

### 6.6 Bloqueos por dependencias / auditoría (CONFIRMADO)
- `security:runtime` es el gate que ha bloqueado despliegues históricamente (run `39725978480` y varios runs previos de `qa/correos-masivos*`).
- Excepciones vigentes en `scripts/security/audit-exceptions.json`: 2 advisory de `nodemailer` (GHSA-p6gq-j5cr-w38f, GHSA-2x7j-588g-ccc2), clasificadas `NOT_REACHABLE`, con vencimiento 2026-12-19.
- Confirmación de despliegue: el workflow exige `confirm_deploy=true` como input manual (no hay entorno de aprobación real).

---

## 7. Análisis de rendimiento de workflows (FASE 07)

### 7.1 Desglose por etapa — run QA exitoso `39797247964` (14m55s total)

**Job `Quality gates` (2m47s):**
| Etapa | Tiempo |
|---|---:|
| Checkout | 2s |
| Terraform init/validate | ~11s |
| Instalar dependencias (`npm ci`) | 29s |
| Generar cliente Prisma | 2s |
| Escaneo de secretos | 1s |
| Dependencias runtime | <1s |
| **Typecheck + ESLint + Tests** | **66s** |
| Smoke /consulta (browser) | 1s |
| **Build (`next build`)** | **46s** |

**Job `Build, publish and deploy QA` (8m12s):**
| Etapa | Tiempo |
|---|---:|
| Configurar AWS (OIDC) + login ECR | ~1s |
| Configurar Docker Buildx | 10s |
| **Build + push imagen QA (ECR)** | **378s (6m18s)** |
| Verificar imagen en ECR | 5s |
| **Deploy por SSM (poll 180×5s)** | **58s** |
| Post-buildx / teardown | 30s |

### 7.2 Diagnóstico de lentitud (CONFIRMADO)
- **Cuello de botella dominante: `docker build && push` = 6m18s (≈ 42% del total)**, a pesar de usar `cache-from/to: type=gha`. El `next build` se ejecuta **dos veces** (una en `quality-gates`, otra dentro del `Dockerfile`), y la capa de `node_modules` + build de Next.js domina el tiempo de imagen.
- **SSM deploy = 58s** (poll con `sleep 5`, hasta 15 min). Es I/O de AWS, poco optimizable, pero suma latencia fija.
- **`npm ci` = 29s** con `cache: npm`; el cliente Prisma se regenera en 2s (bien).
- **Cola entre jobs:** ~3s (job 2 espera a job 1). Sin retries ni reintentos observados.
- **No hay pruebas de Docker layer caching efectiva** para `next build` (el cache GHA no evita recompilar si cambia `package-lock.json`/capas previas).

### 7.3 Tiempos históricos de QA (CONFIRMADO)
- Rango típico de deploys exitosos: **6m28s – 14m55s**.
- Runs fallidos rápidos (1–8 min) corresponden casi siempre al **security:runtime gate** o a `npm ci`/build, no a infra.

---

## 8. Riesgos de seguridad y pérdida de cambios

| Riesgo | Severidad | Estado |
|---|---|---|
| **Repo público** sin protección de rama `master` ni rulesets | **CRÍTICA** | CONFIRMADO |
| **PROD expuesto a `follow-redirects` vulnerable** (fix solo en rama Niubiz) | **ALTA** | CONFIRMADO |
| Fix documental "sin borrar referencias" (`8fe8b9f`) no integrado a master ni DEV | **ALTA** | CONFIRMADO |
| `master` local divergente (SMTP selection + quota + fix expedientes) nunca pusheados | **ALTA** | CONFIRMADO |
| QA desplegable desde cualquier rama (sin `deployment_branch_policy`) | MEDIA | CONFIRMADO |
| Modificación PROD infra (pgproxy CIDRs) sin commitear en el worktree | MEDIA | CONFIRMADO |
| `security:runtime` es la única barrera que evita despliegue con vulnerabilidades (funciona, ver §6.5) | POSITIVO | CONFIRMADO |
| Sin entorno/proceso PROD automatizado → riesgo de "deploy manual" inconsistente y sin trazabilidad | MEDIA | CONFIRMADO |

---

## 9. Plan de normalización priorizado (FASE 08 — no ejecutado)

Flujo objetivo simple y seguro: **Desarrollo → QA → Producción**, promoviendo el **mismo artefacto (imagen ECR inmutable)** entre ambientes.

### P0 — Seguridad y protección (inmediato)
1. Hacer `master` privado o habilitar **branch protection** + **ruleset** (requiere decisión del owner; el repo es público).
2. **Mergear a `master` el fix `follow-redirects` 1.16.1** (`18deb84`) y re-desplegar PROD (parche de seguridad aislado, sin tocar Niubiz).
3. Crear entorno GitHub `prod` con `deployment_branch_policy` restringida y reglas de protección.

### P1 — Integración de funcionalidades pendientes (en este orden)
1. `integration/niubiz-cert-02-qa` → `master` (Niubiz CERT-02; ya incluye el fix de seguridad).
2. Recuperar el fix documental `8fe8b9f` (deepMerge + `DocumentSync`) desde `recovery10-subsanacion-integration` e integrarlo a `master` — **evitar perderlo** si se limpian ramas recovery.
3. Decidir (no activar por defecto): selección SMTP + cuota (`master` local `74bb8d8`, 3 migraciones) y provisión SIE PENDING (`a7f55ff`).
4. Preservar `master` local (`e799400`) como rama `backup/*` antes de cualquier limpieza.

### P2 — Orden de integración recomendado
```
qa/stable → master (ya es ancestro)  →  recuperar 8fe8b9f  →  mergear Niubiz CERT-02  →  alinear qa/stable desde master
```
- Resolver conflictos por archivo (no `ours`/`theirs` ciego). Mantener SMTP **DEFAULT** + circuit-breaker; no reintroducir `PROV`.
- Cherry-picks/squashes existentes deben tratarse como **equivalentes por patch-id**, no como funcionalidad faltante.

### P3 — Hotfixes de producción
- Estrategia `hotfix/*` desde `master`, merge rápido de vuelta a `master` (y `downmerge` a QA), como ya se hizo con `hotfix/fijar-ami-prod` (PR #25).

### P4 — Optimización CI/CD (con impacto estimado)
| Acción | Impacto estimado | Notas |
|---|---|---|
| Cachear la capa de build de Next.js en Docker (BuildKit mount cache para `.next`/`node_modules`) | **-3 a -5 min** | hoy el Docker build es 6m18s y recompila Next por segunda vez |
| Evitar doble build (`next build` en quality-gates + dentro del Dockerfile) usando imagen como artefacto único | **-46s a -1m** | evaluar construir solo imagen y correr tests contra el artefacto |
| `npm ci` con lockfile cache persistente | **-10 a -20s** | ya usa `cache: npm`; margen bajo |
| Pre-cargar cliente Prisma en cache | marginal | ya es 2s |
| Mantener SSM poll (58s) | — | latencia AWS, no optimizable sin cambiar mecanismo |

### P5 — Controles anti-regresión
- Mantener `security:runtime` blocking; **no** relajar excepciones salvo revisión.
- Añadir `prisma migrate diff` como check en PRs cuando se toque `schema.prisma`.
- Requerir aprobación + entorno `prod` para cualquier `terraform apply` de PROD.

### P6 — Rollback
- QA: re-dispatch de un run anterior (imagen inmutable `qa-<sha>-<run>`); SSM deploy es idempotente por tag.
- PROD: re-apuntar `app_image_tag` en Terraform al tag anterior + `start-instance-refresh` (documentado en el runbook PHASE 6).

---

## 10. Resumen ejecutivo

1. **Topología = cadena lineal** `qa/stable → master → integration/niubiz-cert-02-qa`. No hay divergencias "en dos direcciones" entre las ramas principales; la divergencia real está en ramas sueltas (`master` local, recovery/*, feature/actualizar-contenido).
2. **La lentitud de publicación** se debe casi exclusivamente al **Docker build+push (6m18s)** con build de Next.js duplicado, no a tests ni a colas.
3. **El fallo del workflow `39725978480`** fue el **SECURITY_RUNTIME_GATE** bloqueando `follow-redirects` en `18b7292`; corregido por `18deb84` y desplegado OK.
4. **Riesgos más graves:** repo público sin protección de `master`; fix de seguridad `follow-redirects` sin mergear a PROD; fix documental (`8fe8b9f`) y commits de `master` local en riesgo de pérdida.
5. **No se ejecutó ningún cambio** — solo lectura, sin merges, sin migraciones, sin alteraciones AWS.

---

### Limitaciones registradas
- **AWS:** sin acceso/credenciales → commit desplegado en PROD **NO VERIFICADO** (documentado `e856422`/`prod-c3a7127`); QA verificado vía API de GitHub deployments/workflows.
- **GitHub:** acceso autenticado disponible (cuenta `maxichajaya2`, scopes `repo`/`workflow`/`read:org`). No se modificó ninguna regla de protección ni entorno.
- **Worktrees ajenos:** 27 worktrees (varios detached/prunable) conservados sin tocar; no se limpió ninguno.
