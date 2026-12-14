# SIE-ASSOCIATE-FULL-MIGRATION-V2-03 — PREVIEW integral de migración y conciliación institucional

- Fase: **PREVIEW** (planificación determinista, sin persistir cambios).
- Precedente: `FULL-MIGRATION-V2-02-READY-FOR-PREVIEW`.
- Fecha: 2026-12-09.
- **No se ejecutó APPLY, no se aplicaron migraciones sobre bases operativas, no se escribió en SIE, no hubo despliegues, no se enviaron correos/notificaciones, no se revocó Wallet, no se activó el generador interno, no se deshabilitó la API institucional.**

---

## 1. Extracción actualizada (PROD)

Nueva extracción completa contra `https://secure2.iimp.org:8443/servicio-eventos/api`
(`POST /ventas/asociados/lista`, `TamanioPagina=500`, sin `Tipo`).

| Indicador | Valor |
|---|---:|
| Registros recibidos | 12.320 |
| Códigos únicos | 12.320 |
| Documentos únicos | 11.654 |
| Páginas | 25 |
| Páginas faltantes | 0 |
| Cambios de `TotalRegistros` | 0 |
| Códigos duplicados | 0 |
| Documentos inválidos | 0 |
| Tipos/estados desconocidos | 0 |
| **Huella verificable (SHA-256)** | `baea666a215d8e9635c8fc6b788b310dd9d1f72080969631b3cd80cc4937d03b` |

**Comparación vs V2-01:** `+0` códigos nuevos, `-0` removidos, `0` cambios de estado,
`0` cambios de vigencia. El universo institucional está **estable** desde la auditoría V2-01.

---

## 2. Motor PREVIEW/APPLY/VERIFY

Implementado `modules/afiliaciones/associates-integration/Services/SieAssociateMigrationEngine.ts`:

- **Lógica de planificación común** para los tres modos (`PREVIEW`/`APPLY`/`VERIFY`).
- **Determinista:** para el mismo universo y estado local, el plan es idéntico
  (operaciones ordenadas por categoría/código/entidad e ids estables).
- **Guarda anti-APPLY** (`assertCanApply`): rechaza APPLY sin `confirm`, con entorno fuera
  de whitelist, en modo distinto a APPLY, o con manifiesto desactualizado (huella distinta).
- **Anti-manifiesto-obsoleto:** `isPlanStale` compara la huella del plan contra la huella
  actual del universo.
- **Sin PII:** solo códigos institucionales y hashes de identidad documental.
- En esta fase solo se ejecutó **PREVIEW**.

---

## 3. Clasificación de operaciones (manifiesto)

Operaciones por entidad (`PERSON` vs `SIE_RECORD`) para no contabilizar varias
actualizaciones de una misma fila como códigos adicionales.

| Operación | Entidad | Cantidad | Segura |
|---|---:|---:|:---:|
| `INSERT_ASSOCIATE_CODE` | SIE_RECORD | 494 | ✅ |
| `INSERT_PERSON` | PERSON | 392 | ✅ |
| `BACKFILL_VIGENTE` | SIE_RECORD | 11.817 | ✅ |
| `UPDATE_INSTITUTIONAL_STATUS` | SIE_RECORD | 205 | ✅ |
| `UPDATE_DOCUMENT_TYPE` | SIE_RECORD | 9 | ✅ |
| `UPDATE_PRINCIPAL_CODE` | PERSON | 115 | ✅ |
| `CLEAR_PRINCIPAL_CODE` | PERSON | 4.556 | ✅ |
| `PRESERVE_LOCAL_DATA` | PERSON | 10.150 | ✅ |
| `UPDATE_PERSONAL_DATA_SAFE` | PERSON | 1.667 | ⚠️ revisión |
| `PRESERVE_HISTORICAL_CODE` | SIE_RECORD | 1 | ⚠️ excepción |
| `MULTIPLE_CURRENT_CODES` | SIE_RECORD | 1 | ⚠️ excepción |
| `IDENTITY_CONFLICT` | SIE_RECORD | 1 | ⚠️ excepción |
| `REQUIRES_MANUAL_REVIEW` | SIE_RECORD | 6 | ⚠️ excepción |
| `LOCAL_ONLY_RECORD` | SIE_RECORD | 1 | ⚠️ excepción |
| `LINK_EXISTING_PERSON` | SIE_RECORD | 0 | ✅ |
| `MATCH` | SIE_RECORD | 0 | ✅ |

Total de operaciones: 29.415 (PERSON 16.880 / SIE_RECORD 12.535). `MATCH=0` es esperado:
en el estado actual (migración V2-02 sin aplicar) **todo** registro local tiene
`vigente=null`, por lo que todo requiere `BACKFILL_VIGENTE`. Tras el backfill, una corrida
VERIFY reportaría `MATCH` para los registros ya conciliados.

---

## 4. Simulación de la nueva estructura

Se usó la estructura V2-02 **en memoria** (la migración Prisma sigue **sin aplicar** en
bases operativas): `DocumentType` ampliado, `SieAssociateRecord.vigente`, y los selectores
`selectPrincipalInstitutionalCode` / `detectMultipleVigenteCodes`.

- El estado local se cargó con `vigente = null` (columna inexistente en la base actual),
  lo que activa `BACKFILL_VIGENTE` para los 11.817 registros vinculados.
- No se aplicó la migración sobre LOCAL, QA ni PROD.

---

## 5. Conciliación proyectada

| Indicador | SIE | Afiliaciones antes | Afiliaciones proyectado | Diferencia |
|---|---:|---:|---:|---:|
| Códigos institucionales oficiales | 12.320 | 11.827 | 12.320 | 0 |
| Identidades documentales únicas | 11.654 | 11.240 | 11.654 | 0 |
| Códigos vinculados a personas | 12.320 | 11.826 | 12.320 | 0 |
| Códigos vigentes de origen | 6.628 | — (null) | 6.628 | 0 |
| Códigos principales efectivos | 6.627 | 6.714 (legacy) | 6.627 | 0 |
| Códigos históricos | 5.692 | 5.021 | 5.692 | 0 |
| Personas con múltiples códigos | 354 | 283 | 354 | 0 |
| Personas sin código vigente | 5.027 | 4.521 | 5.027 | 0 |
| Códigos faltantes | 0 | 494 | **0** | 0 |
| Registros locales especiales | 0 | 1 | 1 | 0 |
| Conflictos de identidad | 1 | 1 | 1 | 0 (aislado) |

- Registros físicos proyectados: **12.321** (12.320 oficiales + 1 local especial `99990004`).
- `codesMissingBefore=494` → `codesMissingAfter=0`.
- Identidades conciliadas: 11.257; identidades con excepción de vinculación: 397
  (las nuevas altas + conflictos aislados). No se confunden documentos únicos con
  personas locales vinculadas.

> **No se declara conciliación 100% de vinculación** mientras persistan el conflicto de
> identidad `08401` y las 6 revisiones manuales de tipo documental; sí se alcanza el 100%
> de **códigos oficiales presentes** (0 faltantes).

---

## 6. Unificación de la selección institucional (consumidores)

Inventario completo en `reports/.../consumer-impact.json`. Resumen:

- **`selectCurrentInstitutionalCode` (legacy, 6 consumidores):** autenticación/contexto,
  activación de cuenta, control de accesos, directorio, carnet virtual y vinculación de
  persona. Deben transicionar a `selectPrincipalInstitutionalCode` tras el backfill.
- **`selectPrincipalInstitutionalCode` (nuevo):** usado por el motor de migración.
- **`Person.associateCode` (código interno `A-XXXXX`):** legado interno, distinto del código
  SIE; permanece y no se confunde.
- **`SieAssociateRecord.externalCode`:** contenedor correcto (N por persona).
- **Anti-patrón "first record"** (5 consumidores toman `sieAssociateRecords[0]` o
  `orderBy id asc take 1` en vez del principal): `PrismaVoucherRequestStore`,
  `FacturacionNotificationService`, `PrismaQuotaAdminRepository`, `AssociateAccessService` y
  `access.dto`. Deben alinearse al principal para no contradecir el código oficial.
- **`SiePersonLink`:** vínculo 1:1 de identidad, no afectado.

**Comportamiento de `vigente=null` durante el backfill:** el selector delega en la selección
legacy (sin reactivar históricos). Una sincronización parcial **no** reactiva códigos
históricos: si `vigente=false`, el principal es `null` aunque el `sourceType` local siga en `A`.

---

## 7. Simulación de cambios de estado (A→X y otras derivas)

205 códigos con deriva: **A→X (197), A→R (7), X→A (1)**.

| Clasificación de personas afectadas | Cantidad |
|---|---:|
| Personas con deriva (distintas) | 205 |
| Mantienen otro código vigente | 92 |
| Pierden su último código vigente | 113 |
| Con carnet emitido | 3 |
| Con pases Wallet sincronizados | 0 |
| Con cuotas (histórico económico) | 204 |
| Con cuotas pagadas | 0 |
| Con cuotas pendientes | 0 |

Se diferencia **vigencia institucional** de **elegibilidad funcional**. Durante PREVIEW no se
deshabilitan usuarios, no se revocan carnets, no se envían notificaciones. La propagación de
elegibilidad al directorio/pagos/carnet/Wallet se prepara (selector + flag), sin ejecutarse.

---

## 8. Excepciones institucionales

Ver `reports/.../exceptions.json`. Resumen:

| Excepción | Estrategia | ¿Bloquea la migración integral? |
|---|---|---|
| `08401` (CE con varias personas locales) | No fusionar; preservar; revisión manual | No (bloquea solo esa operación) |
| `10168` / `10254` (multi-vigente) | Preservar ambas vigencias; principal = 10254 | No |
| Identidad con 299 códigos anulados | Preservar todos; sin fusión automática; escalar al IIMP | No |
| `99990004` (local-only) | Preservar; excluir de indicadores oficiales | No |
| `00706` (No domiciliado) | Incorporar con `NO_DOMICILIADO` | No |
| 1.667 diferencias de nombres | Normalizar y comparar; no sobrescribir con null | No (se aíslan) |

Las excepciones que bloquean una **operación individual** no impiden completar la migración
integral: se aíslan como pendientes de validación institucional.

---

## 9. Validación de integridad económica (BEFORE = PROJECTED)

| Entidad | Conteo |
|---|---:|
| `associate_quotas` | 90.027 |
| `payments` | 1.529 |
| `invoices` | 0 |
| `membership_applications` | 5.428 |
| `auth_users` | 6.612 |

El motor **no genera ninguna operación económica**; los conteos BEFORE y PROJECTED son
idénticos. La migración de asociados no modifica ni reasigna cuotas, pagos ni comprobantes, y
la relación económica por código institucional (`institutionalCode`, `orgCode`, `socCod`,
`socPagIte`, `legacyKey`) permanece intacta. Se verificó que los nuevos punteros institucionales
no alteran la consulta del historial económico.

---

## 10. Validaciones técnicas

| Validación | Resultado |
|---|---|
| `prisma validate` | PASS |
| `prisma generate` | PASS (cliente con enum ampliado + `vigente`) |
| `typecheck` (`tsc --noEmit`) | PASS |
| `lint` | PASS |
| Suite de regresión completa | **3.065 passed, 10 skipped, 0 failed** (354 files) |
| Pruebas del motor (determinismo, clasificación, unicidad, principal, multi-código, anti-APPLY) | 14/14 PASS |
| Pruebas de selección de principal (V2-02) | PASS |

**10 tests omitidos:** son pruebas de integración condicionadas por entorno (SIE local 8081,
base real, OpenSSL). **No afectan el alcance de la migración** (ver `test-results.json`).

**Nota de idempotencia:** la pureza del selector evidencia determinismo del PREVIEW, pero no es
evidencia suficiente de idempotencia del APPLY. Las pruebas transaccionales (rollback por lote,
checkpoint, optimistic locking) quedan preparadas para la fase de APPLY.

---

## 11. Preparación del rollback

Ver `reports/.../rollback-plan.json`. Reversión **de datos** compatible con el esquema aditivo:

- Imagen anterior (BEFORE) de cada registro modificado y de cada fila insertada.
- Restauración por categoría: `INSERT_*` → desvincular/eliminar solo lo insertado;
  `LINK_*`/`UPDATE_*`/`BACKFILL_VIGENTE` → restaurar desde BEFORE; principal → revertir registros.
- Protección contra concurrencia (`SELECT ... FOR UPDATE`, fingerprint, optimistic locking).
- Recuperación por lotes con checkpoint + `AuditLog`.
- **No se elimina la columna `vigente`** como rollback ordinario tras migrar datos.

---

## 12. Restricciones respetadas

No se ejecutó APPLY, no se aplicaron migraciones, no se escribió en SIE, no hubo despliegues,
no se eliminaron/fusionaron personas, no se reasignaron cuotas/pagos, no se enviaron correos,
no se revocó Wallet, no se activó el generador interno, no se deshabilitó la API institucional.

---

## 13. Dictamen final

**`FULL-MIGRATION-V2-03-READY-FOR-LOCAL-APPLY`**

No hay inconsistencias matemáticas (`codesMissingAfter=0`, registros físicos proyectados
12.321), no hay conflictos de unicidad sin aislar (los 1+1+6 casos están aislados), y no hay
impactos funcionales críticos sin resolver (la transición de consumidores está inventariada y
planificada).

**Se autorizarían para LOCAL APPLY (fase posterior, no ejecutada):**
`INSERT_PERSON (392)`, `INSERT_ASSOCIATE_CODE (494)`, `UPDATE_DOCUMENT_TYPE (9)`,
`UPDATE_INSTITUTIONAL_STATUS (205)`, `BACKFILL_VIGENTE (11.817)`,
`UPDATE_PRINCIPAL_CODE (115)`, `CLEAR_PRINCIPAL_CODE (4.556)`, `PRESERVE_LOCAL_DATA (10.150)`.

**Quedan pendientes de validación institucional (aisladas, no bloquean):**
`UPDATE_PERSONAL_DATA_SAFE (1.667)`, `MULTIPLE_CURRENT_CODES (1)`,
`PRESERVE_HISTORICAL_CODE (1)`, `IDENTITY_CONFLICT (1)`, `REQUIRES_MANUAL_REVIEW (6)`,
`LOCAL_ONLY_RECORD (1)`.

**Atención funcional:** `CLEAR_PRINCIPAL_CODE (4.556)` representa el cambio de principal
derivado para personas solo-históricas (dejan de mostrar código vigente). Es el comportamiento
correcto ("no promover histórico a vigente"), pero requiere coordinar la transición de
directorio, carnet y control de accesos en la fase de APPLY.

---

## 14. Entregables

| Archivo | Contenido |
|---|---|
| `docs/migration/SIE-ASSOCIATE-FULL-MIGRATION-V2-03-REPORT.md` | Este informe. |
| `reports/sie-associate-full-migration-v2-03/summary.json` | Resumen + dictamen + autorización de operaciones. |
| `reports/sie-associate-full-migration-v2-03/integrity.json` | Integridad de extracción + diff vs V2-01. |
| `reports/sie-associate-full-migration-v2-03/reconciliation-projected.json` | Conciliación proyectada. |
| `reports/sie-associate-full-migration-v2-03/manifest-summary.json` | Manifiesto (conteos + muestras protegidas). |
| `reports/sie-associate-full-migration-v2-03/consumer-impact.json` | Inventario de consumidores. |
| `reports/sie-associate-full-migration-v2-03/exceptions.json` | Estrategia de excepciones. |
| `reports/sie-associate-full-migration-v2-03/economic-integrity.json` | Integridad económica BEFORE=PROJECTED. |
| `reports/sie-associate-full-migration-v2-03/rollback-plan.json` | Plan de reversión. |
| `reports/sie-associate-full-migration-v2-03/test-results.json` | Validaciones técnicas. |
| `reports/sie-associate-full-migration-v2-03/state-simulation.json` | Simulación de cambios de estado. |
| `reports/sie-associate-full-migration-v2-03/universe-hashed.jsonl` | Universo hasheado (sin PII). |

Scripts: `scripts/sie-associate-full-migration-v2-03-preview.ts`,
`scripts/sie-associate-full-migration-v2-03-analysis.ts`.
Motor: `modules/afiliaciones/associates-integration/Services/SieAssociateMigrationEngine.ts`.
