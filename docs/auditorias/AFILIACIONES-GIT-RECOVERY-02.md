# AFILIACIONES-GIT-RECOVERY-02

## Preservación de código, recuperación funcional y preparación de normalización DEV / QA / PROD

- **Proyecto:** Afiliaciones IIMP
- **Repositorio:** `iimp-projects/new-afiliaciones-iimp` (GitHub)
- **Directorio:** `C:\xampp\htdocs\afiliaciones-desarrollo`
- **Auditoría de referencia:** `AFILIACIONES-GIT-AUDIT-01.md`
- **Fecha:** 2026-10-22
- **Modalidad:** Diagnóstico y preparación, **sin** merges, rebases, cherry-picks, pushes, eliminación de ramas ni despliegues.

Cada hallazgo se clasifica: **CONFIRMADO** · **PROBABLE** · **NO VERIFICADO**.

---

## 1. Resumen ejecutivo

La topología sigue siendo una **cadena lineal** `qa/stable → master → integration/niubiz-cert-02-qa`, sin cambios estructurales desde la auditoría anterior. Lo nuevo verificado en esta intervención:

1. **QA ya desplegó el commit `c153a21`** (Niubiz CERT-02): el workflow `39803278394` finalizó **SUCCESS** (9m23s). El artefacto QA activo es la imagen `qa-c153a21-39803278394-1`.
2. **PROD sigue sin evidencia verificable** de versión activa (sin acceso AWS) → **NO VERIFICADO**. `master` (`5bbb30c`) no ha sido re-desplegado con el fix `follow-redirects` 1.16.1.
3. **El fix documental `8fe8b9f` sigue sin integrarse** en `master` ni en la rama Niubiz: ambos aún usan `deleteMany` destructivo en la sincronización de documentos.
4. **El fix de seguridad `follow-redirects` 1.16.1** solo existe en la rama Niubiz; `master` (PROD) sigue en **1.16.0 (vulnerable)**.
5. **Repositorio sigue PUBLIC**, sin branch protection, sin rulesets y con **secret scanning deshabilitado**.
6. Se detectó una **nueva rama remota** `feature/actualizar-postulacion` (`455a08f`) no integrada.

Todos los commits a preservar siguen accesibles mediante referencias locales y remotas (ver §4).

---

## 2. Estado actual y comprobado de los ambientes (FASE 01)

### 2.1 Head y commits de referencia (CONFIRMADO)

| Referencia | Commit | Mensaje |
|---|---|---|
| `integration/niubiz-cert-02-qa` (HEAD, worktree auditado) | `c153a21` | fix(niubiz): unificar confirmación de facturación y términos y recuperar botón de pago |
| `origin/master` (PROD) | `5bbb30c` | feat(afiliaciones): implement institutional associates verification API |
| `origin/qa/stable` (rama QA) | `869a117` | Merge PR #23 (qa consolidation) |
| `master` (local) | `e799400` | fix(expedientes): adjuntar evidencia opcional (divergente) |

Sin cambios desde AUDIT-01 en estas cabezas.

### 2.2 Worktree y cambios sin confirmar (CONFIRMADO)
El worktree auditado mantiene **8 archivos modificados sin commitear** y **2 sin trackear**:

```
 M AGENTS.md
 M infra/terraform/environments/prod/variables.tf   ← NO SOBRESCRIBIR
 M instrumentation.ts
 M modules/afiliaciones/postulacion/Services/ValidateSponsorService.ts
 M modules/auth/login/repository.ts
 M modules/auth/login/service.ts
 M modules/auth/security/repository.ts
 M next.config.ts
?? AFILIACIONES-GIT-AUDIT-01.md
?? instrumentation-node.ts
```

> `infra/terraform/environments/prod/variables.tf` (CIDRs pgproxy) permanece modificado localmente y **no debe sobrescribirse**. El resto son cambios de desarrollo Niubiz + tolerancia a `must_change_password` + CSP, sin confirmar.

### 2.3 Worktrees activos (CONFIRMADO)
27 worktrees registrados (varios en `detached HEAD` / `prunable`). Ninguno fue limpiado. Los relevantes a preservación: `afiliaciones-iimp` (qa/adjuntos-opcionales), `afiliaciones-iimp-recovery09` (recovery10-subsanacion-integration), `afiliaciones-integracion-api-recovery` (integration/recuperar-api-asociados).

### 2.4 Workflow QA `39803278394` (CONFIRMADO)
| Campo | Valor |
|---|---|
| Run | `39803278394` |
| Rama | `integration/niubiz-cert-02-qa` |
| SHA | `c153a21065341855fcb002b8cf47695b421cadb9` |
| Conclusión | **success** |
| Duración | 9m23s |

### 2.5 Último despliegue QA exitoso (CONFIRMADO)
- Run `39803278394`, SHA `c153a21`, desplegado 2026-10-22T15:25:56Z.
- **Imagen QA publicada:** `qa-c153a21-39803278394-1` (ECR `afiliaciones-qa-app`).
- **Artefacto activo en el servidor QA:** imagen con SHA `c153a21` → **contiene** el fix `follow-redirects` 1.16.1 (CONFIRMADO: se construyó desde `c153a21`, descendiente de `18deb84`).

### 2.6 Versión activa en PROD (NO VERIFICADO)
- No hay workflow PROD ni entorno GitHub `prod`. Sin acceso AWS autorizado.
- Documentado (docs/consolidacion) como `e856422` (imagen `prod-e856422-enrich`); runbook congela `c3a7127`. **No se puede demostrar cuál imagen ejecuta PROD hoy.**

> Distinción explícita requerida por la tarea: **commit del workflow ≠ imagen publicada ≠ artefacto ejecutando en servidor**. Solo para QA se pudo correlacionar las tres (mismo SHA `c153a21`). Para PROD no hay correlación verificable.

---

## 3. Diagrama real de ramas

```
                         feature/actualizar-postulacion (455a08f) ── NO INTEGRADA
                                     │
origin/qa/stable (869a117) ──► origin/master (5bbb30c) ──► integration/niubiz-cert-02-qa (c153a21, HEAD)
   (6 detrás de master)            (PROD, follow-redirects 1.16.0)         (DEV, Niubiz + follow-redirects 1.16.1)
```

Ramas sueltas no integradas a la cadena principal:

```
master (local, e799400) ── 2 commits únicos: 74bb8d8 (SMTP+cuota) + e799400 (adjuntos)
backup/local-master-e799400 ── (respaldo pushado de master local)
release/sie-historicos-qa (a7f55ff) ── provisión SIE PENDING (preservada)
recovery09-subsanacion-fix (8fe8b9f) ── fix documental (NO en master/DEV)
recovery10-subsanacion-integration (d0a0aba) ── d0a0aba = eq. f00a5d3 + 8fe8b9f
integration/recuperar-api-asociados (d6f2845) ── merge API asociados + subsanación (arrastra 8fe8b9f)
feature/actualizar-contenido (134372e) ── PR #19 ABIERTO
hotfix/containment-subsanacion (6da2bfc) ── contención temporal (no activar)
```

---

## 4. Inventario de commits que deben preservarse (FASE 02)

### 4.1 Existencia y referencias (CONFIRMADO)

| Commit (corto) | SHA completo | Fecha | Referencias que lo conservan |
|---|---|---|---|
| `8fe8b9f` | `8fe8b9f414873eee7256bf0b6cb2c6b8137e062f` | 2026-10-19 | `recovery09-subsanacion-fix`, `recovery10-subsanacion-integration`, `integration/recuperar-api-asociados` (+ remotes `origin/recovery10-...`, `origin/integration/recuperar-api-asociados`) |
| `74bb8d8` | `74bb8d82f4d40839f86b10c2dd31f1b95f5d4c53` | 2026-10-09 | `master` (local), `backup/local-master-e799400`, `origin/backup/local-master-e799400` |
| `e799400` | `e799400e45f607bb193fcb14cf1bbe104bbeba14` | 2026-10-10 | `master` (local), `backup/local-master-e799400`, `origin/backup/local-master-e799400` |
| `18deb84` | `18deb84ca601453f45d61ddc3e14209ca8048c0a` | 2026-10-22 | `integration/niubiz-cert-02-qa` (+ `origin/...`) |
| `c153a21` | `c153a21065341855fcb002b8cf47695b421cadb9` | 2026-10-22 | `integration/niubiz-cert-02-qa` (+ `origin/...`) |

### 4.2 Inventario de respaldo

| Commit | Funcionalidad | Archivos | Dependencias | Integración | Riesgo de recuperación |
|---|---|---|---|---|---|
| `8fe8b9f` | Sincronización documental selectiva (no destructiva) + `deepMergeDraft` + flag `SUBSANACION_SYNC_DISABLED` + auditoría `SUBSANACION_DOCUMENT_SYNC` | 8 archivos (UpdateDraftService, ApplicationRepository, deepMerge.ts, env.ts, tests) | ninguna nueva | **NO integrado** (master y Niubiz aún usan `deleteMany`) | ALTO — solo en ramas recovery |
| `74bb8d8` | Selección de cuenta SMTP (DEFAULT/PROV) + cuota diaria + 3 migraciones + plantilla asociados | 24 archivos + 3 migraciones + schema.prisma | ninguna nueva | **NO integrado**; `@default(PROV)` incompatible | ALTO — reintroduce PROV por defecto |
| `e799400` | Adjuntos opcionales (S3→MIME) en correos de cambio de estado | 7 archivos | ninguna nueva | **NO integrado** (solo master local + backup) | MEDIO — independiente y seguro |
| `18deb84` | Fix seguridad `follow-redirects` 1.16.1 | package.json + package-lock.json | follow-redirects ^1.16.1 | **Solo en Niubiz**, NO en master | ALTO — PROD sigue en 1.16.0 |
| `c153a21` | Niubiz: checkbox único, botón PAGA AQUÍ siempre visible, PDF términos | 5 archivos | ninguna nueva | **Desplegado a QA**, NO en master/PROD | MEDIO — pendiente de merge a master |

### 4.3 Cambios sin confirmar que requieren preservación (CONFIRMADO)
- `infra/terraform/environments/prod/variables.tf` — CIDRs pgproxy (infra PROD). **No sobrescribir.**
- `instrumentation.ts` + `instrumentation-node.ts` (nuevo) — refactor de fail-fast startup.
- `next.config.ts` — CSP con fuentes Niubiz.
- `modules/auth/login/repository.ts` + `service.ts` + `security/repository.ts` — tolerancia a columna `must_change_password` ausente + `updateMany`.
- `modules/afiliaciones/postulacion/Services/ValidateSponsorService.ts` — `select: { email }` (evita fuga de datos).

---

## 5. Funcionalidades ausentes o pendientes de integración (FASE 03)

### 5.1 Recuperación documental — commit `8fe8b9f` (CONFIRMADO)
**Comportamiento actual (master y rama Niubiz):** `ApplicationRepository.persistDocuments` y `UpdateDraftService.syncPersistedEntities` ejecutan `tx.applicationDocument.deleteMany({ where: { applicationId } })` y luego `create`, y usan merge superficial `{ ...current, ...proposed }`. Esto puede **borrar referencias documentales históricas** (RECOMMENDATION_LETTER, CV, PAYMENT_VOUCHER, categorías legacy) y sobrescribir secciones omitidas con `null`.

**Comportamiento corregido (`8fe8b9f`):**
- `deepMergeDraft` (merge profundo que conserva valores previos ante `null`/`undefined`).
- `ensureDocument` (insert idempotente por `fileUrl`, nunca `deleteMany`).
- Flag de contención `SUBSANACION_SYNC_DISABLED`.
- Auditoría `SUBSANACION_DOCUMENT_SYNC`.
- Tests `DocumentSync.test.ts`, `deepMerge.test.ts` (deepMerge cubre: preserva sección omitida, conserva valor ante `null`, primitivo gana, array gana, objeto incompatible gana).

**Matriz de validación (conceptual + pruebas):**

| Criterio | Estado |
|---|---|
| Recuperar expediente sin perder documentos | Cumplido por `ensureDocument` (no destructivo) — CONFIRMADO |
| Conservar referencias documentales | Cumplido (sin `deleteMany`) — CONFIRMADO |
| No borrar adjuntos históricos | Cumplido (idempotente por `fileUrl`, respeta múltiples por categoría) — CONFIRMADO |
| Preservar compatibilidad legacy | Cumplido (no toca categorías legacy) — CONFIRMADO |
| No modificar documentos ajenos | Cumplido (solo `applicationId` propio) — CONFIRMADO |
| Integridad de estados y relaciones | Cumplido (transacción + `markCorrectionSubmitted` intacto) — CONFIRMADO |

**Plan de integración (no ejecutado):**
1. Cherry-pick/merge de `8fe8b9f` sobre `master` **o** sobre la rama Niubiz antes de su merge (evitar conflicto con `UpdateDraftService.ts`, que en master también difiere).
2. Verificar que `ensureDocument` no pierda la firma de `ensureDocument` duplicada en `UpdateDraftService` y `ApplicationRepository` (el commit toca ambos; hay que revisar el solapamiento de métodos privados).
3. Regresión: `DraftComparison`, `DocumentSync`, `deepMerge`, subsanación OBSERVED/COMPLETED, OneMine determinista.
4. No activar `SUBSANACION_SYNC_DISABLED` (es flag de contención; `false` por defecto).

---

## 6. Evaluación SMTP y migraciones (FASE 04)

### 6.1 Commit `74bb8d8` (CONFIRMADO)
- Añade `enum EmailSmtpAccount { DEFAULT, PROV }` y `smtpAccount EmailSmtpAccount @default(PROV)`, `pausedByQuota`, `SmtpDailyQuota`.
- 3 migraciones: `20261009000000_add_email_campaign_smtp_account`, `20261009180000_add_smtp_daily_quota`, `20261009190000_add_email_campaign_paused_by_quota`.
- `master` (canónico) **no** tiene estas migraciones; usa SMTP **DEFAULT** + circuit-breaker (40 migraciones).

**Veredicto:**
- La funcionalidad de **cuota diaria persistente y atómica** y la **selección de cuenta** pueden ser deseables, pero:
  - `smtp_account DEFAULT 'PROV'` **reintroduciría PROV como remitente predeterminado**, revirtiendo el fix `38c8fe2` (DEFAULT institucional).
  - Carece del **circuit-breaker** (`35e2597`) y de la clasificación de errores 535/421/429.
- **Restricción cumplida:** no se reintroduce `PROV` como predeterminado. Si se integra, debe cambiarse el default a `DEFAULT` y preservar circuit-breaker + cuota global.

### 6.2 Commit `e799400` (CONFIRMADO)
- `StatusChangeAttachmentService` adjunta documento opcional desde S3 como MIME en correos de cambio de estado (OBSERVED/APPROVED). Sin adjunto, comportamiento idéntico.
- **Independiente y compatible** con el SMTP DEFAULT actual. Puede integrarse sin riesgo de revertir configuraciones.

### 6.3 Riesgos para envíos institucionales (CONFIRMADO)
| Riesgo | Detalle |
|---|---|
| Reintroducir `PROV` | merge directo de `74bb8d8` → campañas saldrían por cuenta no configurada en PROD |
| Perder circuit-breaker | `74bb8d8` no lo incluye |
| Migraciones divergentes | master tiene 40; master-local 43 (3 SMTP). No deben aplicarse sin decisión |
| Cuota por proveedor vs global | decisión arquitectónica pendiente |

---

## 7. Revisión integral de Niubiz (FASE 05)

### 7.1 Estado por elemento (CONFIRMADO por código/evidencia, salvo indicado)

| Elemento | En DEV (Niubiz) | En QA desplegado | En PROD (master) |
|---|---|---|---|
| PDF Términos y Condiciones (`public/docs/terminos-condiciones.pdf`) | SÍ | SÍ | NO |
| Confirmación unificada de facturación | SÍ (`c153a21`) | SÍ | NO |
| Checkbox único de aceptación | SÍ (`PaymentProcessStep`, se elimina `TermsAndConditionsCard`) | SÍ | NO |
| Botón Niubiz siempre visible (deshabilitado hasta aceptar) | SÍ (`c153a21`) | SÍ | NO |
| MDD4 / MDD32 / MDD75 / MDD77 | SÍ (`NiubizPaymentProvider`) | SÍ | NO |
| `dataMap` (6 campos + fallback institucional) | SÍ | SÍ | NO |
| Errores de autorización (APPROVED/BUSINESS_DECLINED/TECHNICAL_UNCERTAIN) | SÍ | SÍ | NO |
| Idempotencia / doble pago (JTI + claim) | SÍ | SÍ | NO (versión anterior de pagos) |
| `follow-redirects` 1.16.1 | SÍ | SÍ | **NO (1.16.0)** |

### 7.2 Comparación Niubiz vs `master` (CONFIRMADO)
La rama Niubiz (`c153a21`) tiene **27 archivos de diferencia** frente a `origin/master`: 22 modificados + 5 añadidos (`InstitutionalContactCard`, `paymentTerms`, `NiubizCertification.test`, `terminos-condiciones.pdf`, `NIUBIZ_CERT_*.md`) + 1 eliminado (`TermsAndConditionsCard.tsx`). No hay cambios de `schema.prisma` ni migraciones.

### 7.3 Estado legal
- **`LEGAL_APPROVAL_STATUS = PENDING`** (mantenido). La integración Niubiz sigue sin aprobación institucional/contractual oficial (callback sin firma Niubiz, MDD75/77 y `TRANSACTION_DATE` por confirmar con la guía V3, `dataMap` institucional por confirmar).
- **No se efectúan pagos reales.** El estado `READY_FOR_PRODUCTION = NO`.

---

## 8. Conflictos detectados

| Conflicto | Ubicación | Riesgo | Resolución propuesta |
|---|---|---|---|
| `deleteMany` documental vs `ensureDocument` | `UpdateDraftService.ts` + `ApplicationRepository.ts` (master/Niubiz vs `8fe8b9f`) | pérdida documental | integrar `8fe8b9f`; resolver por archivo |
| SMTP `@default(PROV)` vs DEFAULT | `prisma/schema.prisma` + 3 migraciones (master-local) | campañas rotas | no mergear sin cambiar default a DEFAULT |
| `follow-redirects` 1.16.0 vs 1.16.1 | `package.json`/lockfile (master vs Niubiz) | seguridad | mergear `18deb84` a master |
| `next.config.ts` CSP (Niubiz fuentes) | sin commitear | CSP bloquea Checkout | commitear junto a Niubiz |
| `infra/terraform/environments/prod/variables.tf` CIDRs | sin commitear | infra PROD | preservar; decidir si commitear |

---

## 9. Riesgos de seguridad (FASE 06)

### 9.1 Gobernanza del repositorio (CONFIRMADO)
| Aspecto | Estado |
|---|---|
| Visibilidad | **PUBLIC** |
| Branch protection `master` | **NO configurada** |
| Rulesets | **ninguno** |
| Secret scanning | **DESHABILITADO** |
| Entorno GitHub | solo `qa`, sin protection rules, sin `deployment_branch_policy` |
| Entorno `prod` | **no existe** |
| Collaboradores (6) | 3 admin (`maxichajaya2`, `neillrivera`, `sistemasiimp`) · 3 push (`lodemias`, `edsonHuamaniIimp`, `johnmoron-pixel`) |
| Teams con acceso | ninguno |

### 9.2 `follow-redirects` (CONFIRMADO)
- `origin/master`: **1.16.0** (vulnerable — GHSA-q3jh-wrc6-jgq8, GHSA-8r9p-f939-6h3c).
- `integration/niubiz-cert-02-qa` (y artefacto QA `c153a21`): **1.16.1** (corregido).
- PROD real: **NO VERIFICADO** (no se declara vulnerable solo por `master`; depende del artefacto desplegado).

### 9.3 Exposición de secretos (PROBABLE)
- Repo público + secret scanning deshabilitado ⇒ exposición no monitoreada.
- `scripts/security/scan-secrets.mjs` corre en CI (`security:secrets`), pero solo cubre commits nuevos. Sin secret scanning de GitHub, el historial completo no está auditado.
- No se detectaron secretos en esta lectura; no se imprimieron credenciales.

---

## 10. Propuesta de protección del repositorio (no ejecutada)

1. **Cambiar visibilidad a `private`** o justificar públicamente (decisión del owner).
2. **Activar branch protection en `master`**: requerir PR, 1+ aprobación, status checks (`verify`, `docker-artifact`), sin push directo.
3. **Crear ruleset** para `master` y `qa/stable`.
4. **Activar secret scanning** (push protection + alertas).
5. **Crear entorno `prod`** con `deployment_branch_policy` restringida a `master` y aprobación obligatoria.
6. **Restringir el entorno `qa`** con `deployment_branch_policy` (solo `qa/stable` y ramas de integración autorizadas) para evitar despliegues desde ramas arbitrarias.
7. **Revisar collaborators**: retirar permisos push innecesarios.

---

## 11. Plan de normalización por fases (FASE 07 — no ejecutado)

Flujo objetivo: **`development` → `qa/stable` → `master`**

### Fase A — Seguridad (inmediata)
1. Mergear `18deb84` (follow-redirects 1.16.1) a `master` → re-desplegar PROD (parche aislado).
2. Activar branch protection + ruleset + secret scanning (según §10).

### Fase B — Integración de funcionalidades pendientes (en orden)
1. Integrar `8fe8b9f` (recuperación documental) — resolver por archivo en `UpdateDraftService`/`ApplicationRepository`.
2. Integrar `e799400` (adjuntos opcionales) — independiente y seguro.
3. Mergear rama Niubiz (`c153a21`) a `master` (previo a aprobación institucional, gated por `LEGAL_APPROVAL_STATUS`).
4. **Decidir** (no activar por defecto): SMTP selection/cuota (`74bb8d8`) cambiando default a DEFAULT; provisión SIE PENDING (`a7f55ff`).

### Fase C — Alinear ramas
1. Crear/alinear `development` desde `master` consolidado.
2. Re-crear `qa/stable` desde `master` + cambios QA autorizados.
3. Mantener `release/*`, `recovery*`, `backup/*` como históricos inmutables.

### Procedimientos
- **Hotfix:** `hotfix/*` desde `master` → merge a `master` → downmerge a `qa/stable`.
- **Cherry-pick/squash:** tratarlos como equivalentes por patch-id; documentar en el PR.
- **Prevención de conflictos:** un solo owner por dominio (SMTP, subsanación, pagos); revisión cruzada de `schema.prisma`.
- **Preservación local:** antes de cualquier operación, taggear `backup/pre-normalizacion-<fecha>` sobre `master` local y worktrees divergentes.
- **Aceptación por ambiente:** DEV = tsc/eslint/vitest/build; QA = smoke + `security:runtime`; PROD = aprobación humana + health checks.
- **Versionado de imágenes:** tags inmutables `qa-<sha>-<run>` / `prod-<sha>`; promover el **mismo artefacto** entre ambientes (compatible: mismo Dockerfile, config por SSM).
- **Rollback:** QA = re-dispatch de run anterior; PROD = re-apuntar `app_image_tag` + instance refresh.

---

## 12. Propuesta de optimización CI/CD (FASE 08)

### 12.1 Métricas reales (run `39803278394`, 9m23s) (CONFIRMADO)

| Etapa | Tiempo | % aprox |
|---|---:|---:|
| `npm ci` | 24s | 4% |
| Prisma generate | 3s | <1% |
| Typecheck + lint + test | 76s | 13% |
| `next build` (validación) | 54s | 10% |
| **Docker build + push** | **283s (4m43s)** | **50%** |
| SSM deploy (poll) | 53s | 9% |
| Setup/teardown Buildx | 26s | 5% |
| Terraform + secret/security gates | ~12s | 2% |

### 12.2 Oportunidades (impacto estimado)

| Acción | Impacto estimado | Riesgo | Requisito |
|---|---|---|---|
| Cache BuildKit para `node_modules` y `.next` en el Dockerfile (mount cache) | **-1 a -3 min** | bajo (cache puede quedar stale; validar con `--no-cache` en release) | reordenar Dockerfile (deps → build → runtime) |
| Evitar doble `next build` (quality-gates + Dockerfile) usando el artefacto como única fuente | **-40s a -1m** | medio (acopla gates al build docker) | refactor del job |
| `npm ci` con lockfile + cache npm ya presente | marginal (24s) | nulo | — |
| Pre-cargar cliente Prisma (cache) | marginal (3s) | nulo | — |
| SSM poll (53s) | no reducible sin cambiar mecanismo | — | — |
| Reutilizar artefacto compilado entre ambientes (promover imagen) | elimina re-build en PROD | bajo | pipeline PROD que promueva la imagen QA validada |

### 12.3 Restricciones
- **No** eliminar quality gates ni `security:runtime`.
- Docker y Next.js deben mantener compatibilidad con cache (BuildKit) sin reintroducir capas invalidadas por `package-lock.json`.
- La imagen debe seguir siendo **inmutable** y con `provenance: false` (ya configurado).

---

## 13. Plan de pruebas y rollback

### Pruebas pre-integración (por cambio)
- `8fe8b9f`: `DocumentSync.test.ts`, `deepMerge.test.ts`, `DraftComparison.test.ts`, subsanación OBSERVED/COMPLETED, OneMine determinista.
- `e799400`: `StatusChangeAttachmentService.test.ts`, regresión de correos de estado.
- `18deb84`: `npm audit --omit=dev`, `security:runtime`.
- Niubiz: `NiubizCertification.test.ts` + suite completa (1867 tests).

### Rollback
- Cada integración en commit separado; revert = `git revert -m 1 <merge>` (historial intacto).
- Imágenes inmutables: re-apuntar tag anterior (QA re-dispatch, PROD Terraform `app_image_tag` + refresh).

---

## 14. Matriz de decisión (FASE 09)

> Estados sustentados en evidencia de esta auditoría y de AUDIT-01.

| Cambio | Origen | En DEV | En QA | En PROD | Acción recomendada | Riesgo |
|---|---|---|---|---|---|---|
| Niubiz CERT-02 | `c153a21` (rama Niubiz) | SÍ | SÍ (desplegado `c153a21`) | NO | Merge a `master` tras aprobación legal | MEDIO |
| PDF y aceptación contractual | `18b7292`/`c153a21` | SÍ | SÍ | NO | Incluir en merge Niubiz | BAJO |
| Corrección `follow-redirects` 1.16.1 | `18deb84` | SÍ | SÍ | **NO (master 1.16.0)** | **Merge inmediato a master** | ALTO |
| Recuperación documental (no `deleteMany`) | `8fe8b9f` | NO | NO* | NO | Integrar a master/DEV | ALTO |
| Compatibilidad legacy (especialidades) | `f00a5d3`/`10e73ba` | SÍ (en master) | SÍ | SÍ | Ya integrada | — |
| SMTP selección + cuota | `74bb8d8` (master local) | NO | NO | NO | Decidir; cambiar default a DEFAULT | ALTO |
| Adjuntos opcionales (expedientes) | `e799400` | NO | NO | NO | Integrar (independiente) | MEDIO |
| SIE PENDING (provisión) | `a7f55ff` | NO | NO | NO | Preservar; decisión de seguridad | MEDIO |
| API verificación de asociados | `5bbb30c` (master) | SÍ | SÍ | SÍ | Ya en master | — |
| Configuración infraestructura (AMI, pgproxy) | `3d2eda2` + local | AMI SÍ / CIDR local | SÍ | AMI SÍ / CIDR NO VERIFICADO | Decidir commit de CIDRs | MEDIO |

\* El fix documental se desplegó a QA el 19-oct vía `integration/recuperar-api-asociados` (`d6f2845`), pero fue **sobrescrito** por el despliegue Niubiz posterior (rama sin el fix). Verificar contra la imagen activa.

---

## 15. Orden exacto de cambios recomendados (ejecución futura)

1. **P0 (seguridad):** merge `18deb84` a `master` → activar branch protection/ruleset/secret scanning → desplegar PROD.
2. **P1 (datos):** integrar `8fe8b9f` (recuperación documental) a `master`.
3. **P1:** integrar `e799400` (adjuntos opcionales) a `master`.
4. **P2 (producto):** merge Niubiz `c153a21` a `master` (gated por `LEGAL_APPROVAL_STATUS`).
5. **P3 (decisión):** SMTP selection/cuota y SIE PENDING, con dueño y aprobación explícita.
6. **P4 (gobernanza):** crear `development` y re-alinear `qa/stable`; restringir entorno `qa`; crear entorno `prod`.
7. **P5 (rendimiento):** optimización Docker BuildKit + promover artefacto único.

---

## FLAGS FINALES

```text
GIT_AUDIT_STATUS              = COMPLETED (solo lectura)
QA_DEPLOYED_SHA               = c153a21065341855fcb002b8cf47695b421cadb9  (run 39803278394, success)
PROD_DEPLOYED_SHA             = NO VERIFICADO  (documentado e856422 / c3a7127; sin acceso AWS)
DOCUMENT_RECOVERY_STATUS      = PENDIENTE  (8fe8b9f no integrado en master/DEV)
NIUBIZ_INTEGRATION_STATUS     = DESPLEGADO_QA / PENDIENTE_PROD  (LEGAL_APPROVAL_STATUS=PENDING)
SMTP_DIVERGENCE_STATUS        = DIVERGENTE  (master-local 74bb8d8 con @default(PROV); no integrar sin cambio)
SECURITY_REVIEW_STATUS        = RIESGO  (repo PUBLIC, sin protection, secret scanning OFF; follow-redirects 1.16.0 en master)
BRANCH_NORMALIZATION_READY    = SI (plan definido; no ejecutado)
CI_CD_OPTIMIZATION_READY      = SI (propuesta con impacto estimado; no ejecutada)
```

---

### Limitaciones registradas
- **AWS:** sin acceso → PROD **NO VERIFICADO**. QA verificado vía API de GitHub (workflows + deployments).
- **GitHub:** acceso autenticado (`maxichajaya2`, scopes `repo`/`workflow`/`read:org`). No se modificó ninguna regla ni entorno.
- No se ejecutaron merges, rebases, cherry-picks, pushes, migraciones ni despliegues. No se eliminaron ramas ni worktrees. No se sobrescribió trabajo local.
