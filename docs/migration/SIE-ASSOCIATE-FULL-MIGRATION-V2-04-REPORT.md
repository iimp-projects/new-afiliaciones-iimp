# SIE-ASSOCIATE-FULL-MIGRATION-V2-04 — LOCAL APPLY, VERIFY e idempotencia (cierre)

- Fase: **LOCAL APPLY** (primera migración real del padrón) + **VERIFY** + **idempotencia**.
- Precedente: `FULL-MIGRATION-V2-03-READY-FOR-LOCAL-APPLY`.
- Fecha: 2026-12-09.
- **Cierre de alcance:** no se continuó con refactorizaciones de consumidores; solo se completó la conciliación institucional y su validación.
- **NO realizado:** escrituras en SIE, despliegues QA/PROD, migración económica, eliminación/fusión automática, correos/notificaciones, revocaciones Wallet, activación del generador interno, deshabilitación de la API, `CLEAR_PRINCIPAL_CODE` (4.915), push/merge.

---

## 1. Objetivo alcanzado

La migración de asociados desde la API institucional SIE de PRODUCCIÓN quedó aplicada en LOCAL con el padrón **conciliado al 100% en códigos institucionales**:

| Indicador | Resultado |
|---|---:|
| SIE: códigos oficiales | 12.320 |
| Afiliaciones LOCAL: códigos oficiales | **12.320** |
| Códigos faltantes | **0** |
| Registros físicos | 12.321 |
| Registro especial local | 1 (`99990004`) |
| Cuotas / pagos / facturas / expedientes / usuarios | sin variación |

---

## 2. Validaciones previas (preflight)

- Ambiente **LOCAL** (`localhost/local_bd_afiliaciones`), PostgreSQL 17.4.
- Huella del universo verificada (`baea666a…`, sin cambios desde V2-03).
- Resolución de diferencias declaradas (bloqueante resuelto):
  1. **29.415 vs 29.414:** `sum(counts)=29.415=operationTotal`; sin discrepancia.
  2. **11.826 vs 11.817 (BACKFILL_VIGENTE):** los 9 restantes son las excepciones aisladas.
  3. **392 vs 391 (INSERT_PERSON):** per-código vs per-identidad.

---

## 3. Respaldo y recuperación

Before-image verificable de `sie_associate_records` (11.827, hash `e3f9b648…`) y `persons` (13.296, hash `e8c9a6ed…`), guardado fuera del repositorio. `maxRecordId=11.855`, `maxPersonId=13.299` para identificar filas insertadas.

---

## 4. Migración estructural + APPLY (LOCAL)

- `prisma migrate deploy` aplicó `sie_associate_records.vigente` + `DocumentType` (RUC/DIPLOMATIC/NO_DOMICILIADO) + índice.
- APPLY en 117 lotes transaccionales con `AuditLog`:
  - `INSERT_PERSON` 391 · `INSERT_ASSOCIATE_CODE` 494 · `UPDATE_DOCUMENT_TYPE` 9 · `UPDATE_INSTITUTIONAL_STATUS` 205 · `BACKFILL_VIGENTE` 11.826.
  - 0 errores. 9 excepciones aisladas.

---

## 5. Conciliación definitiva (códigos e identidades)

`reports/.../reconciliation-final.json`:

| Indicador | SIE | Afiliaciones |
|---|---:|---:|
| Códigos oficiales | 12.320 | **12.320** |
| Códigos faltantes | 0 | **0** |
| `vigente=true` / `false` / `null` | 6.628 / 5.692 / 0 | 6.628 / 5.692 / 1 (`99990004`) |

Conjuntos exactos: intersección 12.320, `SIE−Afiliaciones` 0, `Afiliaciones−SIE` 1. Se diferencia la conciliación de **códigos** (100%), de **identidades** (11.257 conciliadas + excepciones aisladas) y **funcional** (transición de principal aislada).

---

## 6. Verificación de integridad de datos migrados

- `INSERT_ASSOCIATE_CODE` protegido por `@@unique(externalCode)`: 494 códigos nuevos, sin duplicados.
- `vigente` coincide exactamente con el origen SIE (6.628 true / 5.692 false; el único `null` es `99990004`).
- Idempotencia real: segundo PREVIEW sobre el estado post-APPLY → **0 escrituras institucionales**; `MATCH` = 12.311.
- Integridad económica BEFORE = AFTER: cuotas 90.027, pagos 1.529, facturas 0, expedientes 5.428, usuarios 6.612.

---

## 7. Validación del Directorio de Asociados

`reports/.../directorio-validation.json`:

| Métrica | Valor |
|---|---:|
| Total de personas (incluye postulantes) | 13.687 |
| **Personas únicas con código institucional** | **11.650** |
| Códigos institucionales oficiales | 12.320 |
| Personas con código vigente | 6.627 |
| Personas sin código vigente | 5.023 |
| Personas con múltiples códigos | 353 |

El Directorio muestra **personas únicas** (11.650 asociados), mientras que hay **12.320 códigos institucionales**. La diferencia (670 códigos) corresponde a reincorporaciones (personas con más de un código histórico). No debe confundirse "personas" con "códigos": una persona puede poseer varios códigos.

---

## 8. Excepciones y cambios pendientes

`reports/.../exceptions.json`:

- **`08401`** (conflicto de identidad, CE con varias personas): no fusionar; revisión manual.
- **`10168` / `10254`** (multi-vigente): ambas vigencias preservadas; principal 10254; sin eliminación.
- **Identidad con 299 códigos anulados**: preservar; escalar al IIMP.
- **`99990004`**: preservar; excluido del padrón.
- **`00706`** (No domiciliado): incorporado con `NO_DOMICILIADO`.
- **6 registros tipo 0/A**: backfill de vigencia preservado; revisión de vinculación.
- **1.669 diferencias de nombres**: aisladas; no sobrescribir con null.

**Cambios pendientes (NO ejecutados):**
- `UPDATE_PRINCIPAL_CODE` (1) y `CLEAR_PRINCIPAL_CODE` (4.915): **no ejecutados**; requieren evaluación funcional independiente antes de modificar punteros institucionales.
- Refactorizaciones de consumidores (vouchers, facturación, cuotas, acceso, carnet): **revertidas** (ver §9).

---

## 9. Cierre de alcance (separación de cambios)

Mediante `git diff` se identificaron y **revertieron** las refactorizaciones no indispensables para la migración:

- `modules/afiliaciones/vouchers/Repositories/PrismaVoucherRequestStore.ts`
- `modules/afiliaciones/payments/Services/FacturacionNotificationService.ts`
- `modules/afiliaciones/quotas/Repositories/PrismaQuotaAdminRepository.ts`
- `modules/afiliaciones/asociados/Services/AssociateAccessService.ts`
- `modules/afiliaciones/control-accesos/DTOs/access.dto.ts`

No se revirtieron cambios preexistentes (p. ej. `.env.example`) ni se usaron comandos destructivos. La migración institucional **no depende** de estas refactorizaciones.

---

## 10. Validaciones técnicas

| Validación | Resultado |
|---|---|
| `prisma validate` / `migrate deploy` / `generate` | PASS |
| `typecheck` (`tsc --noEmit`) | PASS |
| `lint` | PASS |
| Suite completa | **3.065 passed, 10 skipped, 0 failed** (354 files) |

Los 10 tests omitidos son integración por entorno (SIE 8081, base real, OpenSSL); no afectan el alcance.

---

## 11. Dictamen final

**`FULL-MIGRATION-V2-04-PARTIAL`**

La migración de códigos institucionales está **completa y verificada** (12.320/12.320, 0 faltantes, idempotente, integridad económica intacta, sin errores). El dictamen es **PARCIAL** (no `READY-FOR-QA`) por:

1. **Transición de código principal no ejecutada** (`CLEAR_PRINCIPAL_CODE` 4.915) — pendiente de evaluación funcional independiente.
2. **Excepciones institucionales pendientes** (08401, 10168/10254, 299 códigos, 6 tipos 0/A, 1.669 nombres).

**Preparación para QA:** el padrón institucional está conciliado al 100% en códigos y **listo para trasladar el alcance de migración a QA**, trasladando las excepciones y la transición de principal como pendientes explícitos. No se despliega QA ni PROD automáticamente.

---

## 12. Entregables

| Archivo | Contenido |
|---|---|
| `docs/migration/SIE-ASSOCIATE-FULL-MIGRATION-V2-04-REPORT.md` | Este informe. |
| `reports/.../summary.json` | Resumen + dictamen + preparación QA. |
| `reports/.../backup-verification.json` | Respaldo verificable. |
| `reports/.../preflight.json` | Validaciones previas + resolución de diferencias. |
| `reports/.../apply-results.json` | Resultados del APPLY. |
| `reports/.../reconciliation-final.json` | Conciliación final por conjuntos. |
| `reports/.../directorio-validation.json` | Total del Directorio (personas únicas vs códigos). |
| `reports/.../economic-integrity.json` | Integridad económica BEFORE/AFTER. |
| `reports/.../consumer-validation.json` | Cierre de alcance (refactorizaciones revertidas). |
| `reports/.../idempotency.json` | Idempotencia real. |
| `reports/.../test-results.json` | Validaciones técnicas. |
| `reports/.../exceptions.json` | Excepciones institucionales. |

Scripts: `scripts/sie-associate-full-migration-v2-04-{backup,apply,verify,finalize,directorio}.ts`.
