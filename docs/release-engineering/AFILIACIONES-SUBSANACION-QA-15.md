# AFILIACIONES IIMP — SUBSANACION-QA-15

**Fecha:** 2026-10-26
**Objetivo:** consolidar evidencia de la corrección documental desplegada en QA y preparar su promoción a PROD.

## 1. Evidencia registrada

| Campo | Valor |
|---|---|
| Commit autorizado | `47b56f2927941ae2efafda2a861c4b3d85f0db73` |
| Workflow QA | `qa-deploy.yml` run `40411125003` (success) |
| Imagen desplegada | `qa-47b56f2…-40411125003-1` |
| Digest | `sha256:0cb49fca65f5e032d2d6df147bfacfbb84aa21e96fc9ead26c86d58fdb805e62` |
| Health QA | `live` 200 / `ready` 200 |

## 2. Estado QA

`origin/qa` = `47b56f2…` (desplegado y verificado). QA saludable.

## 3. Escenario funcional E2E (preparado, NO ejecutado)

1. Postulación de prueba autorizada en estado `OBSERVED` (no una real).
2. Documentos sintéticos adjuntos: `identityDocument` (DNI), `photo`, `universityLetter`.
3. Actualización parcial de subsanación (p. ej. solo `academicStudies[0].universityLetter` o un campo de texto).
4. Verificar en BD `membership_documents`: los documentos previos **persisten** (sin `deleteMany`).
5. Reintentar la misma subsanación: verificar que **no** se crean duplicados (idempotencia por `fileUrl`).
6. Revisar `audit_log` con `action = SUBSANACION_DOCUMENT_SYNC` y `entity = MembershipApplication`.
7. Regresión básica de postulaciones (crear/editar/submit).

**Estado:** `E2E_STATUS = PENDING`. Requiere credenciales de prueba (`SEED_USER_PASSWORD`) y una postulación OBSERVED sintética. No se usaron ni modificaron postulaciones reales.

## 4. Diff PROD (qa vs master)

`merge-base = 27e8e0e`. `origin/master = dd39764f` (docs §8/§9 de #32), `origin/qa = 47b56f2` (fix subsanación #34).

Archivos funcionales presentes en `qa` y ausentes en `master` (los 5 de subsanación):
1. `modules/afiliaciones/postulacion/Repositories/ApplicationRepository.ts` (deepMergeDraft en updateDraft)
2. `modules/afiliaciones/postulacion/Services/UpdateDraftService.ts` (ensureDocument, no deleteMany)
3. `modules/afiliaciones/postulacion/utils/deepMerge.ts` (nuevo)
4. `modules/afiliaciones/postulacion/Tests/DocumentSync.test.ts` (nuevo)
5. `modules/afiliaciones/postulacion/Tests/deepMerge.test.ts` (nuevo)

Además, `docs/release-engineering/AFILIACIONES-GIT-GOVERNANCE-02.md` difiere (master tiene §8/§9, qa no) — documentación, sin impacto funcional.

## 5. Readiness de promoción

| Criterio | Estado |
|---|---|
| QA desplegado con SHA aprobado | ✅ |
| QA health 200/200 | ✅ |
| Regresión unitaria (322 tests) | ✅ |
| CI verde (verify + docker-artifact) | ✅ |
| E2E funcional | ⏳ PENDING |
| Sin cambios ajenos en el diff | ✅ (5 archivos + docs) |

**PROMOTION_READINESS = CONDITIONAL** — listo técnicamente; bloqueado solo por la validación E2E pendiente.

## 6. Procedimiento de promoción a PROD (documentado, NO ejecutado)

1. Completar la validación E2E (§3). Si PASS:
2. PR `qa` → `master` (o `fix/subsanacion-document-sync` → `master`) con los 5 archivos.
3. Merge a `master` (CI verde, sin bypass).
4. Commit `ci(prod)` fijando `AUTHORIZED_COMMIT_SHA` + `IMAGE_TAG` al SHA de contenido resultante.
5. `prod-deploy.yml` `build_publish` → ECR (aprobación `environment: prod`).
6. `prod-deploy.yml` `deploy` → terraform acotado + blue/green + health.
7. Registrar SHA + digest + run + ambiente.

```text
QA_STATUS          = PASS (SHA 47b56f2, health 200)
E2E_STATUS         = PENDING
PROD_DIFF          = 5 archivos funcionales de subsanación (+ docs GIT-GOVERNANCE-02)
PROMOTION_READINESS = CONDITIONAL (E2E pendiente)
PROD_MODIFIED      = NO
```
