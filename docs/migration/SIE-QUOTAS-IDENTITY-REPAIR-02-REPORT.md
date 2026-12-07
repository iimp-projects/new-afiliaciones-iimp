# SIE-QUOTAS-IDENTITY-REPAIR-02 — Piloto de reparación

| | |
|---|---|
| Fecha | 2026-12-03 |
| Alcance | LOCAL, piloto controlado |
| Datos de SIE | Solo lectura (SQL y v2) |
| Cuotas reetiquetadas | **15** |
| Cuotas históricas importadas | **32** |
| Tarifas | **109 intactas** (`c4b4f3a726d25b73f9b3b219e541a0fc`) |
| Dictamen | **IDENTITY-REPAIR-02-PILOT-VALIDATED** |

---

## 1. Servicios corregidos

| Servicio | Cambio |
|---|---|
| `QuotaSieClient` | `queryBySocCod` y `queryFinancialBySocCod` exponen `queriedBy`/`expectedInstitutionalCode`; v2 rechaza si `state.socCod !== socCod` (`SIE_IDENTITY_MISMATCH`). |
| `QuotaSyncService` | Si el candidato tiene `SocCod`, **no hay fallback documental**; sin `queryBySocCod` falla con `SIE_CODE_QUERY_UNAVAILABLE`. |
| `QuotaIngestionService` | Rechaza `expectedInstitutionalCode` distinto (`IDENTITY_CONFLICT`) y consulta documental con código (`DOCUMENT_QUERY_WITH_CODE`), sin escribir. |
| `QuotaIdentityResolver` | Nuevo `resolveLegacyKey` = `provider|OrgCod|SocCod|SocPagIte`, usado por el normalizador v2. |
| `QuotaFinancialIngestionService` | Rechaza una respuesta v2 cuyo `socCod` no corresponde al candidato; no escribe. |
| `PrismaQuotaRepository` | v1 ya no puede sobrescribir una identidad v2 verificada (`contractVersion='v2'` + `legacyKey`): solo actualiza presencia. |
| `QuotaCreationService` | Mantiene el bloqueo de creación para personas con más de un código; verificado por pruebas. |

No se modificaron pagos, tarifas, morosidad, carnet ni facturación.

---

## 2. Resultado de las pruebas dirigidas

| Validación | Resultado |
|---|---|
| Typecheck Afiliaciones | **OK** |
| `QuotaSyncService` (incluye no-fallback) | 14/14 |
| `QuotaIngestionService` | OK |
| `QuotaFinancialIngestionService` (identidad v2) | 2/2 |
| `QuotaIdentityResolver` | OK |
| `QuotaNormalizer` / normalizador financiero | OK |
| `QuotaFinancialPlanner` / `QuotaUpsertPlanner.financial` | OK |
| Targeted total | **70/70** en 8 archivos |
| Segunda pasada creación/identidad | **36/36** (incluye `QuotaCreationService`) |

No se ejecutó suite completa ni build, conforme a la restricción.

---

## 3. Manifiesto de reparación

`reports/sie-quotas-identity-repair-01/repair-manifest.json` (dry run, sin escrituras):

| Riesgo | Filas |
|---|---:|
| `SAFE_RELABEL` | **1.242** |
| `SAFE_HISTORICAL_IMPORT` | **2.804** |
| `POTENTIAL_ENROLLMENT_COLLISION` | 579 |
| `SNAPSHOT_UNVERIFIED` | 157 |
| `IDENTITY_CONFLICT` | 4 |
| **Total** | **4.786** |

Cada fila incluye: `id` interno, `personId`, `SocCod` actual/propuesto, `OrgCod`, `SocPagIte`, `sourceKey` actual, `legacyKey` propuesta, evidencia (año/concepto/número y estados/altas), hash previo, acción y riesgo.

El manifiesto completo y el `pilot-manifest.json` se generaron con consultas agrupadas por `SocEpeCod`/`SocCod` (sin solicitudes HTTP masivas). La selección del piloto excluye `12703`, `9207`, colisiones potenciales de inscripción y snapshot no verificado.

---

## 4. Cuotas reetiquetadas

**15** cuotas, preservando `id`, `person_id`, `source_key`, importes, moneda, estado contable, períodos y comprobantes. Se asignó `soc_cod`, `org_code`, `soc_pag_ite`, `legacy_key`, `contract_version='v2'` y calidad `identityVerified`.

| personId | Actual | Correcto | Cuotas | Años |
|---:|---|---|---:|---|
| 5673 | `00034` | **`04116`** | 5 | 2015–2018 |
| 5913 | histórico | **`12473`** | 2 | 2026 |
| 1866 | histórico | **`12454`** | 2 | 2026 |
| 2863 | histórico | **`11703`** | 3 | 2025–2026 |
| 2528 | histórico | **`11626`** | 3 | 2025–2026 |

---

## 5. Cuotas históricas importadas

**32** cuotas de `00034` (1982–2013), importadas como espejo histórico verificado desde SIE v2 (`allowHistoricalInsert`), no como obligaciones nuevas.

- `importStatus = SUCCEEDED`.
- `personId = 5673`.
- 32 `legacyKey` únicas; `sourceKey` v1; importe total S/ 1.947,50.
- Corrida registrada en `quota_financial_backfill_runs`.

---

## 6. Conciliación del piloto

| Verificación | Resultado |
|---|---|
| SIE v2 confirmó los códigos | `04116`, `12473`, `12454`, `11703`, `11626`, `00034` |
| Filas verificadas contra SIE v2 | **47** |
| `legacyKey` únicas del piloto | **47** |
| `04116` local | **5/5** |
| `00034` local | **32/32** |
| 4 personas adicionales | **10/10** |
| Total cuotas locales | **90.027** (89.995 + 32 importadas) |
| `contract_version='v2'` | **402** (355 previas + 15 reetiquetadas + 32 importadas) |
| Tarifas | **109** |

**Alcance de la conciliación:** identidad institucional (código/legacy/ítem). Las 15 reetiquetadas conservan datos financieros v1 y quedan con `financialEnrichmentPending`; las 32 importadas sí tienen datos v2. No se declara conciliación financiera completa de las 15; el enriquecimiento v2 posterior queda fuera del piloto.

---

## 7. Resultado de la segunda ejecución

| Métrica | Resultado |
|---|---:|
| Reetiquetadas | **0** |
| Sin cambio (ya correctas) | **15** |
| Importadas | **0** |
| Coincidentes (import) | **32** |
| Estado import | `SUCCEEDED` |
| `legacyKey` | 47 |
| Integridad | idéntica |

El piloto es **idempotente**.

---

## 8. Excepciones pendientes

- **`12703`**: dos `SocEpeCod` (`P0000204609`, `P0000204610`); 4 cuotas; **no tocado**.
- **`9207`**: 299 códigos `U`, 0 cuotas locales/SIE; anomalía de vinculación; **no tocado**.
- **579** filas `POTENTIAL_ENROLLMENT_COLLISION` (114 personas con múltiples inscripciones); **no tocadas**.
- **157** filas `SNAPSHOT_UNVERIFIED` (2026–2027, sync local 2026-12-03 vs respaldo SIE 2026-05-25); **no tocadas**.
- **1.227** `SAFE_RELABEL` y **2.772** `SAFE_HISTORICAL_IMPORT` restantes del manifiesto; **no ejecutados**.
- **283** personas con doble `LINKED` y **283** personas multi-código: los vínculos no se modificaron; `QuotaCreationService` sigue bloqueando la creación en códigos ambiguos.
- El código institucional vigente **no se modificó automáticamente** en ninguna persona.

---

## 9. Estrategia de rollback

Evidencia:

- `pilot-original-rows.json`: 15 filas originales con valores y hashes.
- `pilot-imported-rows.json`: 32 IDs/`legacyKey` importados.
- `pilot-rollback.md`: instrucciones.
- `rollback-transactional.json`: prueba real de rollback sobre la fila 342 (`04116`), sin cambio (`540.0000 → 540.0000`).

Rollback:

1. Restaurar en las 15 filas `institutional_code`, `org_code`, `soc_cod`, `soc_pag_ite`, `legacy_key`, `contract_version` y `financial_data_quality` desde `pilot-original-rows.json`, preservando importes y períodos.
2. Eliminar solo las 32 filas creadas por el piloto (IDs de `pilot-imported-rows.json`) y su auditoría de piloto.
3. No tocar datos SIE, pagos, documentos, tarifas ni otras cuotas.
4. Reconciliar tras el rollback; el piloto de reetiquetado es transaccional por lote.

---

## 10. Condiciones para una reparación masiva

1. Aprobar el piloto y el manifiesto completo.
2. Ejecutar por lotes controlados (preview + checkpoint + hash) solo las filas `SAFE_RELABEL`/`SAFE_HISTORICAL_IMPORT`; nunca las 579 potenciales, 157 snapshot, 4 conflictos ni el outlier.
3. Exigir confirmación SIE v2 por `socCod` y `legacyKey` única; abortar el lote ante cualquier conflicto.
4. Mantener transacciones por persona/código, respaldo previo, idempotencia y rollback probado.
5. Resolver `12703`, `9207`, las 114 colisiones de inscripción y los 157 snapshot antes de ampliar.
6. No fusionar personas ni obligaciones; no cambiar el código vigente por número/fecha; resolver el código de referencia con evidencia y aprobación.
7. Mantener bloqueada la creación en códigos ambiguos hasta resolver el vínculo/current code.
8. Repetir la conciliación de identidad y, cuando se enriquezcan las 15 filas, la conciliación financiera.
9. No ejecutar reparación masiva sin autorización expresa.

---

## Dictamen

**`IDENTITY-REPAIR-02-PILOT-VALIDATED`.**

El endurecimiento está implementado y probado; el piloto reetiquetó 15 cuotas y importó 32 históricas con identidad verificada, idempotencia y rollback. No se ejecutó la reparación masiva ni se modificaron vínculos, estados, pagos, tarifas ni carnet. Las 1.227 reetiquetaciones y 2.772 importaciones restantes, junto con las excepciones, quedan pendientes de autorización.
