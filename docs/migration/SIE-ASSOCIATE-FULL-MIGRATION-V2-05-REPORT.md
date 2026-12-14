# SIE-ASSOCIATE-FULL-MIGRATION-V2-05-APPLY — Migración definitiva del padrón en QA

- Fase: **V2-05-APPLY** — migración controlada del padrón institucional en Afiliaciones QA.
- Precedente: `FULL-MIGRATION-V2-05-PARTIAL` (PREVIEW QA).
- Fecha: 2026-12-09.
- **Alcance autorizado:** normalización documental, migración estructural QA, APPLY de operaciones seguras, VERIFY e idempotencia.
- **NO realizado:** despliegue PROD, escrituras en SIE, migración económica, fusión/eliminación de registros, CLEAR_PRINCIPAL_CODE, activación del generador interno, correos/revocaciones Wallet.

---

## 1. Normalización documental

Se implementó `normalizeDocumentIdentity` (en `SieAssociateMigrationEngine`):

- `uppercase` + quitar no-alfanumérico (ya existente).
- **CE y pasaporte numéricos:** quitar ceros a la izquierda (los formatos SIE vs base difieren en el padding).
- DNI/RUC conservan ceros a la izquierda.

La normalización se usa **solo para comparación de identidades**; no se sobrescribieron documentos almacenados. Con ella se resolvieron los 87 desajustes CE (63) y pasaporte (24) detectados en V2-05, evitando personas duplicadas. Casos alfanuméricos (`N-71430`, `VB277138`) y con guion (`10908552-9`) se normalizan por tipo.

---

## 2. Registros sintéticos QA

Los 4 registros `QA-TEST-0001…0004` (sourceType `QA`) se **conservaron** y se **excluyeron** del padrón oficial, de las métricas SIE y de las operaciones de migración. No se eliminaron ni se modificaron sus relaciones.

---

## 3. Preparación y respaldo QA

- Ambiente confirmado: **QA** (`afiliaciones-qa-ec2`, base `afiliaciones`, postgres:16).
- Respaldo `pg_dump -Fc` → `/tmp/pre-v2-05-migration.dump` (12.478.600 bytes, SHA256 `f8117442…`).
- Conteos BEFORE: cuotas 89.993, pagos 1.528, facturas 0, expedientes 5.425, usuarios 6.607.
- Efectos externos deshabilitados durante la migración.

---

## 4. Migración estructural QA

Aplicada `20261209100000_add_sie_vigente_and_document_types` (aditiva): `DocumentType` + `RUC`/`DIPLOMATIC`/`NO_DOMICILIADO`, columna `vigente`, índice `(person_id, vigente)`. Verificado `MIGRATION_OK`, sin cambios destructivos.

---

## 5. PREVIEW y APPLY QA

Extracción PROD actualizada (huella estable). Manifiesto QA (por conjuntos exactos): **493 códigos faltantes** (461 DNI, 24 CE, 7 pasaporte, 1 no-domiciliado) + 4 sintéticos.

**APPLY ejecutado** (transacción `BEGIN…COMMIT`, `ON_ERROR_STOP=1`, exit 0):

| Operación | Cantidad |
|---|---:|
| `INSERT_PERSON` | 391 |
| `INSERT_ASSOCIATE_CODE` | 493 |
| `UPDATE_DOCUMENT_TYPE` | 75 |
| `UPDATE_INSTITUTIONAL_STATUS` | 114 |
| `BACKFILL_VIGENTE` | 11.826 |
| Errores | 0 |

Excepciones aisladas (10): 6 `REQUIRES_MANUAL_REVIEW`, 2 `IDENTITY_CONFLICT` (08401, 12623), 1 `MULTIPLE_CURRENT_CODES` (10254), 1 `PRESERVE_HISTORICAL_CODE` (10168). Backfill de vigencia de origen para los aislados aplicado como seguimiento.

---

## 6. VERIFY e idempotencia

| Indicador | Resultado |
|---|---:|
| Códigos oficiales SIE | 12.320 |
| Códigos oficiales presentes en QA | **12.320** |
| Códigos faltantes | **0** |
| Registros físicos QA | 12.324 (12.320 + 4 sintéticos) |
| `vigente=true` / `false` / `null` | 6.628 / 5.692 / 4 (solo QA-TEST) |
| Deriva de estado restante | 1 (12623, excepción aislada) |
| Deriva de tipo documental restante | 1 (12623, excepción aislada) |
| **Idempotencia (segundo plan)** | **0 escrituras seguras adicionales** |

La conciliación de **códigos** es 100%; la conciliación de **identidades** conserva las excepciones aisladas (08401, 12623) sin declarar 100% integral de identidades.

---

## 7. Integridad económica

BEFORE = AFTER: cuotas 89.993, pagos 1.528, facturas 0, expedientes 5.425, usuarios 6.607. **Sin variación.** No se migró, modificó ni reasignó ninguna obligación económica.

---

## 8. Validación funcional QA

Contenedores `app` y `postgres` **healthy** tras la migración (sin regresión). El padrón (códigos/vigencias) quedó validado. La validación funcional completa de Directorio/búsqueda requiere el redeploy de la app con el cliente Prisma regenerado (paso de despliegue independiente, fuera del alcance del padrón).

---

## 9. Excepciones y pendientes

- **Padrón (completo):** 0 faltantes, vigencia de origen coincidente con SIE.
- **Excepciones aisladas (documentadas, no bloqueantes):** `08401`, `12623` (conflictos de identidad), `10168`/`10254` (multi-vigente), `03139`/`03220`/`05518`/`05918`/`07167`/`07281` (tipos 0/A), `QA-TEST-*` (4 sintéticos).
- **Pendiente funcional independiente:** transición de código principal (`selectPrincipalInstitutionalCode` en consumidores) — no forma parte del padrón.

---

## 10. Dictamen del padrón (V2-05-APPLY)

**`FULL-MIGRATION-V2-05-READY-FOR-PROD`** (padrón)

El padrón institucional QA está **conciliado al 100% en códigos** (0 faltantes), con vigencia de origen coincidente con SIE, integridad económica intacta e idempotencia verificada. No hay pérdidas de datos, conflictos críticos de identidad, regresiones funcionales ni diferencias oficiales sin justificar. Las excepciones (08401, 12623, multi-vigente, tipos 0/A, QA-TEST) están aisladas y documentadas, y la transición de código principal queda como pendiente funcional independiente.

---

## 10bis. Fase FINAL — Despliegue y validación funcional (V2-05-FINAL)

**Despliegue intentado** vía `qa-deploy.yml` (`gh workflow run "Deploy QA"`), rama `feature/sie-associate-full-migration`, SHA `08855905…`, run `48417028528`.

Resultado: **BLOQUEADO** en quality gates.

| Gate | Resultado |
|---|---|
| terraform fmt/init/validate | PASS |
| npm ci / prisma generate / secret scan | PASS |
| `security:runtime` | **FAIL** |
| typecheck / lint / test / build | NO ALCANZADO |

**Bloqueante:** `GHSA-2756-j7rr-9464 [high] unzipper` (Zip Slip) — vulnerabilidad ALTA **preexistente** en una dependencia transitiva, **no relacionada** con la migración. Resolverla requiere actualizar la dependencia o registrar una excepción de seguridad (decisión de gobernanza), fuera del alcance de la migración.

**Validación funcional a nivel de datos (completada sin despliegue):**
- Personas únicas con código institucional: **11.653** (vs 12.320 códigos oficiales; diferencia = reincorporaciones + identidad anómala de 299 códigos).
- Personas con código vigente: 6.627; con múltiples códigos: 353.
- Tipos documentales: DNI 13.147, CE 397, Pasaporte 136, No domiciliado 1 (00706), RUC 0, Diplomático 0.
- Conflictos aislados (08401, 12623) sin exposición indebida de datos ni asignación incorrecta de beneficios.

**Dictamen FINAL:** `FULL-MIGRATION-V2-05-FINAL-BLOCKED` (despliegue de aplicación bloqueado por un gate de seguridad preexistente; el padrón sigue COMPLETO y READY-FOR-PROD).

---

## 10ter. Security hotfix QA (unzipper) — resultado

Se resolvió la vulnerabilidad `GHSA-2756-j7rr-9464 / CVE-2026-59972` (`unzipper` Zip Slip):

- **Diagnóstico:** `unzipper@0.10.14` (vulnerable), introducido por `exceljs@4.4.0` (última versión, aún depende de `unzipper@^0.10.11`).
- **Corrección:** override específico `unzipper -> 0.12.5` (no hay versión segura de `exceljs`; no se usó `npm audit fix --force`, no se deshabilitó `security:runtime`).
- **Validación:** `security:runtime` **PASS** (CRITICAL 0, HIGH 0); `npm ls unzipper` → 0.12.5; typecheck/lint PASS; suite completa 3.068 tests; 166 tests Excel OK.

**Re-despliegue QA:** run `48420116298`, SHA `c7cf321e…`. El gate `security:runtime` **PASÓ**, pero el pipeline falló en **"Typecheck, lint and test"** por un **fallo de test preexistente** no relacionado con la migración: `PaymentConfirmationEmailService.test.ts` (10/19) — `resolveManualVoucher` usa el cliente Prisma **real** (no mockeado), sin base de datos en CI.

**Dictamen:** `FULL-MIGRATION-V2-05-FINAL-BLOCKED`. La vulnerabilidad quedó **resuelta**, pero el pipeline está bloqueado por un fallo de test preexistente ajeno a la migración (aislamiento de `@/lib/prisma` en `PaymentConfirmationEmailService`). El padrón permanece intacto (12.320 códigos, 0 faltantes, 4 fixtures, economía sin cambios). Ver `reports/.../security-hotfix-qa.json`.

---

## 10quater. QA-CI-TEST-ISOLATION-HOTFIX-01 — cierre del pipeline

Se resolvieron los últimos bloqueantes del pipeline y se completó el despliegue QA:

1. **Aislamiento del test** `PaymentConfirmationEmailService.test.ts`: `resolveManualVoucher` usaba el cliente Prisma real. Se mockeó `@/lib/prisma` siguiendo la convención del repo (`vi.mock("@/lib/prisma", ...)` + `vi.hoisted`), cubriendo existencia y ausencia de voucher manual, sin alterar la lógica productiva. Validado con `DATABASE_URL` sintética (sin base de datos) → 21/21 PASS.
2. **Disco lleno en la EC2 QA**: `/` al 96% (imágenes Docker acumuladas). `docker image prune -a -f` recuperó **12,49 GB** → `/` al 35%.
3. **Re-despliegue**: run `48428399009`, SHA `8f58cfb…`, imagen `qa-8f58cfb…-48428399009-1`.

**Pipeline QA: SUCCESS** (quality gates + build + push + digest + SSM deploy). Health checks: `/api/health/live` 200, `/api/health/ready` 200.

**Verificación del padrón (post-despliegue):** 12.320 códigos oficiales (12.324 físicos), 0 faltantes, 4 fixtures `QA-TEST-*` preservados, economía sin cambios (cuotas 89.993, pagos 1.528, expedientes 5.425, usuarios 6.607). Excepciones institucionales aisladas.

**Dictamen FINAL: `FULL-MIGRATION-V2-05-FINAL-READY-FOR-PROD`** — el pipeline QA finalizó exitosamente, la vulnerabilidad quedó resuelta y la validación funcional (salud + padrón) es satisfactoria.

---

## 11. Entregables

| Archivo | Contenido |
|---|---|
| `docs/migration/SIE-ASSOCIATE-FULL-MIGRATION-V2-05-REPORT.md` | Este informe. |
| `reports/.../local-identity-reconciliation.json` | Reconciliación 11.654 vs 11.650. |
| `reports/.../qa-baseline.json` | Auditoría QA (read-only, BEFORE). |
| `reports/.../qa-preview.json` | PREVIEW QA. |
| `reports/.../qa-manifest-summary.json` | Manifiesto QA (493 faltantes). |
| `reports/.../qa-deployment-plan.json` | Plan de despliegue QA. |
| `reports/.../qa-apply-plan.json` | Plan APPLY (resumen). |
| `reports/.../qa-verify.json` | VERIFY post-APPLY. |
| `reports/.../economic-integrity.json` | Integridad económica BEFORE/AFTER. |
| `reports/.../summary.json` | Resumen + dictamen. |

Scripts: `scripts/sie-associate-full-migration-v2-05-{identity,preview,apply-plan,verify}.ts` y `sie-v2-05-docformat.ts`.
