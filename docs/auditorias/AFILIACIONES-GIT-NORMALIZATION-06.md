# AFILIACIONES-GIT-NORMALIZATION-06

## Integración final Niubiz + recuperación documental y creación de development

- **Proyecto:** Afiliaciones IIMP
- **Repositorio:** `iimp-projects/new-afiliaciones-iimp` (GitHub)
- **Base consolidada:** `8c4de8e`
- **Commit pendiente:** `6a77039`
- **Fecha:** 2026-10-22
- **Modalidad:** Integración controlada en worktree aislado + publicación fast-forward. Sin despliegues, sin migraciones, sin tocar `master`/`qa/stable`.

Hallazgos clasificados: **CONFIRMADO** · **PROBABLE** · **NO VERIFICADO**.

---

## 1. Resumen ejecutivo

1. Se integró `6a77039` (importe real + código postal) sobre la consolidación `8c4de8e`, **sin conflictos** (el cherry-pick fue limpio). **CONFIRMADO.**
2. Nueva consolidación `184dfb5` publicada a `origin/consolidation/afiliaciones-consolidacion-03` por **fast-forward** (`8c4de8e..184dfb5`), sin force push. **CONFIRMADO.**
3. Se creó `origin/development` desde `184dfb5` (rama nueva, sin force push). **CONFIRMADO.**
4. Validaciones: **typecheck 0 · ESLint 0 · 1892 tests PASS · build PASS · security:runtime PASS (0 CRITICAL/HIGH) · secrets PASS · prisma validate válido.**
5. `master` (`5bbb30c`) y `qa/stable` (`869a117`) permanecen **intactas**.

---

## 2. Commits integrados (FASE 02)

| Commit | Contenido | Método |
|---|---|---|
| `8c4de8e` (base) | recuperación documental no destructiva (`8fe8b9f`) + Niubiz + follow-redirects | ya en base |
| `6a77039` | importe real (`GET /api/payments/amount`) + `postalCode` → `Address.zipCode` | cherry-pick limpio → `184dfb5` |

### 2.1 Conflictos encontrados y resolución
- **Resultado: 0 conflictos.** El cherry-pick de `6a77039` aplicó limpiamente (`Auto-merging` sin marcadores).
- Los 4 archivos señalados como «solapados» en la auditoría previa **no** produjeron conflicto real: `6a77039` solo añade `zipCode` en `persistPrimaryAddress` de `ApplicationRepository.ts` y `UpdateDraftService.ts` (línea única), mientras `8fe8b9f` tocó `update`/`persistDocuments`/`syncPersistedEntities`. `env.ts` y `onemine/route.test.ts` **no fueron modificados por `6a77039`** (solo diferían entre árboles por la presencia de `8fe8b9f`).
- No se usó resolución automática `ours`/`theirs`.

### 2.2 Preservación simultánea (CONFIRMADO)
- `ensureDocument` + sincronización no destructiva: presente (`ApplicationRepository:625`, `UpdateDraftService:413`).
- `deepMergeDraft`: presente (`ApplicationRepository:13,167`).
- Compatibilidad legacy (`isLegacy` + `DocumentCategory` históricas): presente.
- `postalCode` → `Address.zipCode`: presente (ambas `persistPrimaryAddress`).
- Importe real (`GET /api/payments/amount`): presente.
- SMTP DEFAULT: intacto (no tocado).

---

## 3. Archivos modificados (FASE 02/05)

Integración `184dfb5` (10 archivos, igual a `6a77039`):
```
A  app/api/payments/amount/route.ts
M  modules/afiliaciones/consulta/Components/PaymentStepper/PaymentProcessStep.test.tsx
M  modules/afiliaciones/consulta/Components/PaymentStepper/PaymentProcessStep.tsx
M  modules/afiliaciones/consulta/Components/StatusPaymentReady.tsx
M  modules/afiliaciones/payments/Services/PaymentApi.ts
M  modules/afiliaciones/postulacion/Components/ApplicationStepper/PersonalDataStep.tsx
M  modules/afiliaciones/postulacion/Models/PersonalInformation.ts
M  modules/afiliaciones/postulacion/Repositories/ApplicationRepository.ts   (zipCode)
M  modules/afiliaciones/postulacion/Services/UpdateDraftService.ts          (zipCode)
M  modules/afiliaciones/postulacion/Tests/PrimaryAddressPersistence.test.ts
```

Sin cambios en `prisma/schema.prisma` ni migraciones.

---

## 4. Validación funcional (FASE 03)

### 4.1 Niubiz (CONFIRMADO por código + tests)
| Ítem | Estado |
|---|---|
| Importe real de pago | PRESENTE (`GET /api/payments/amount`, `PaymentApi`) |
| Código postal del titular | PRESENTE (`postalCode` → `Address.zipCode`) |
| Dirección real en dataMap | PRESENTE (`0345d13`, `NiubizPaymentProvider`) |
| MDD4 / MDD32 / MDD75 / MDD77 | PRESENTE (`NiubizCertification.test.ts`) |
| Confirmación unificada + checkbox obligatorio | PRESENTE (`c153a21`, `PaymentProcessStep`) |
| PDF Términos y Condiciones | PRESENTE (`public/docs/terminos-condiciones.pdf`) |
| Botón de pago funcional | PRESENTE |
| Protección doble pago (JTI + claim) | PRESENTE |

### 4.2 Recuperación documental (CONFIRMADO)
| Ítem | Estado |
|---|---|
| No pérdida de referencias históricas | SÍ (sin `deleteMany`; categorías CV/RECOMMENDATION_LETTER/PAYMENT_VOUCHER/DEGREE_CERTIFICATE intactas) |
| Actualización de borradores | SÍ (`deepMergeDraft`) |
| Compatibilidad legacy | SÍ (`isLegacy`) |
| Conservación multi-categoría | SÍ (TEST-07 `DocumentSync.test.ts`) |
| Selección del documento vigente | **GAP DOCUMENTADO** — `findSwornDeclaration` usa `findFirst` sin `orderBy` (ver §6) |
| Concurrencia/duplicación | **GAP DOCUMENTADO** — idempotencia por `fileUrl` a nivel de aplicación, sin `@@unique` en BD (ver §6) |

---

## 5. Validaciones técnicas (FASE 04)

| Validación | Resultado |
|---|---|
| Typecheck (`tsc --noEmit`) | **PASS** (0 errores) |
| ESLint (`eslint . --quiet`) | **PASS** (0 errores) |
| Vitest completo | **PASS** — 212 archivos, **1892/1892** |
| Pruebas específicas Niubiz + documental | **PASS** — 58/58 (5 archivos) |
| Build (`next build`) | **PASS** (exit 0) |
| Security runtime | **PASS** — 0 CRITICAL, 0 HIGH (2 moderate no bloqueantes) |
| Security secrets | **PASS** — sin coincidencias de alta confianza |
| `prisma validate` | **PASS** — schema válido |

**SKIPPED (infraestructura no disponible):** pruebas Niubiz en Sandbox real, SMTP real, autenticación contra PostgreSQL real, `migrate deploy`.

---

## 6. Riesgos funcionales pendientes

| Riesgo | Severidad | Estado |
|---|---|---|
| **Selección del documento vigente:** `findSwornDeclaration` (`ApplicationRepository:212`) usa `findFirst` sin `orderBy`; con 2 filas de la misma categoría devuelve una arbitraria | MEDIA | CONFIRMADO |
| **Unicidad/concurrencia:** `ApplicationDocument` sin `@@unique`; `ensureDocument` (findFirst→create) puede duplicar bajo concurrencia | MEDIA | CONFIRMADO (PROBABLE sin índice) |
| Solución a §6 requiere tocar `schema.prisma` + migración → **bloqueada** por AGENTS.md (sin autorización) | — | CONFIRMADO |
| `LEGAL_APPROVAL_STATUS = PENDING` (Niubiz sin aprobación contractual) | ALTA | CONFIRMADO |
| `master` sigue en `follow-redirects` 1.16.0 | ALTA | CONFIRMADO |
| Repo PUBLIC, sin branch protection, secret scanning OFF | ALTA | CONFIRMADO |

---

## 7. Estado de seguridad (FASE 07)

| Aspecto | Estado |
|---|---|
| Dependabot | 81 alertas en `master` (9 critical / 33 high) — **mayormente STALE** (versiones resueltas ya parcheadas; `security:runtime` 0 CRITICAL/HIGH) |
| Secret scanning | **DESHABILITADO** (sin cambios) |
| Branch protection `master` | **NO configurada** (sin cambios) |
| Rulesets | **ninguno** (sin cambios) |
| Dependencias runtime | `follow-redirects` 1.16.1 (consolidación) · 1.16.0 (`master`) |
| Workflows | sin cambios (`qa-deploy.yml`, `security.yml`) |
| Permisos | 6 collaborators (3 admin + 3 push) |

> Cambios de seguridad se separan de la integración funcional (acciones independientes, pendientes de autorización).

---

## 8. SHAs finales

| Referencia | SHA |
|---|---|
| Consolidación final | `184dfb50dd4fe6a08d4e69aa69dfdcc6498903e2` |
| `origin/consolidation/afiliaciones-consolidacion-03` | `184dfb5` |
| `origin/development` | `184dfb50dd4fe6a08d4e69aa69dfdcc6498903e2` |
| `origin/master` (intacta) | `5bbb30c` |
| `origin/qa/stable` (intacta) | `869a117` |

---

## 9. Plan para promover development → qa/stable (posterior, no ejecutado)

1. Revisar `origin/development` (`184dfb5`).
2. PR `development → qa/stable` (o re-alinear `qa/stable` desde `development`).
3. Desplegar QA desde `qa/stable` (no desde ramas arbitrarias).
4. Validar en QA: pago (importe real + postalCode), términos, recuperación documental.
5. Decidir (separado) la solución a los gaps de §6 (documento vigente + unicidad).

### Bloqueos antes de PROD
- `LEGAL_APPROVAL_STATUS = PENDING`.
- Callback Niubiz sin firma del proveedor.
- `follow-redirects` 1.16.1 aún no mergeado a `master`.
- Protección de ramas / secret scanning / visibilidad.
- SHA real de PROD **NO VERIFICADO**.

---

## FLAGS FINALES

```text
INTEGRATION_STATUS           = COMPLETED (6a77039 integrado sin conflictos → 184dfb5)
CONSOLIDATION_FINAL_SHA      = 184dfb50dd4fe6a08d4e69aa69dfdcc6498903e2
DEVELOPMENT_SHA              = 184dfb50dd4fe6a08d4e69aa69dfdcc6498903e2
DEVELOPMENT_PUBLISHED        = SI (origin/development, sin force push)
CONSOLIDATION_PUBLISHED      = SI (fast-forward 8c4de8e..184dfb5)
MASTER_QA_INTACT             = SI (5bbb30c / 869a117)
TEST_STATUS                  = PASS (typecheck 0, eslint 0, 1892/1892, build OK, security:runtime OK)
DOCUMENT_RECOVERY_STATUS     = INTEGRADO (con gaps: documento vigente + unicidad BD)
NIUBIZ_STATUS                = INTEGRADO (LEGAL_APPROVAL_STATUS=PENDING)
SMTP_DEFAULT_PRESERVED       = SI
SECURITY_STATUS              = PARCIAL (follow-redirects OK; repo PUBLIC, sin protección, secret scanning OFF)
READY_FOR_QA                 = SI (pendiente despliegue desde qa/stable)
READY_FOR_PROD               = NO (LEGAL PENDING + follow-redirects en master + protección)
```

---

### Limitaciones registradas
- **AWS/PROD:** sin acceso → SHA real de PROD **NO VERIFICADO**.
- **Rama local `development`:** no se pudo crear el ref local `refs/heads/development` por conflicto de nombres con la rama local existente `development/afiliaciones-post-consolidacion` (Git no permite `development` y `development/*` simultáneamente). La rama **remota** `origin/development` se creó correctamente; el ref local puede crearse tras resolver (renombrar/archivar) `development/afiliaciones-post-consolidacion`, decisión pendiente.
- **No se ejecutó:** push a `master`/`qa/stable`, migraciones, despliegues, cambios AWS, ni modificación de configuraciones de seguridad.
- **Trabajo local:** preservado (cambios sin commitear del worktree principal intactos).
