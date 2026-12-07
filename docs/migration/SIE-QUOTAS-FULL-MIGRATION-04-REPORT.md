# SIE-QUOTAS-FULL-MIGRATION-04 — APPLY histórico controlado en LOCAL

| | |
|---|---|
| Fecha | 2026-12-07 |
| Fase | APPLY controlado en PostgreSQL LOCAL (alcance ≤2025) |
| Base | `SIE-QUOTAS-FULL-MIGRATION-03-REPORT.md` |
| Fuente | SIE LOCAL v2 (snapshot **2026-05-25**) |
| Destino | `localhost:5432/local_bd_afiliaciones` |
| APPLY | **Ejecutado** (identidad/metadatos) |
| Inserciones | **0 aplicadas** (2.925 diferidas) |
| Dictamen | **`FULL-MIGRATION-04-HISTORICAL-PARTIAL`** |

> No se escribió en SIE, SQL Server, QA ni PRODUCCIÓN. No se modificaron pagos, tarifas, personas, códigos, esquema, cuotas 2026–2027 ni cuotas nativas.

---

## 1. Resumen ejecutivo

- Se ejecutó el APPLY controlado en LOCAL sobre el manifiesto autorizado ≤2025: **81.469 operaciones de identidad/metadatos** aplicadas (100 piloto + 81.369 lotes), **0 skips**, **0 fallos**.
  - `ENRICH_REQUIRED` (identidad): **79.823**
  - `IDENTITY_REPAIR_REQUIRED`: **1.441**
  - `SAFE_REATTRIBUTION`: **205**
- **No se aplicaron inserciones** (`INSERT` 0/2.925) ni **enriquecimiento financiero** (paid/balance/status). El snapshot SIE es del **2026-05-25** y no permite demostrar vigencia financiera a diciembre 2026; conforme a la advertencia crítica, se preservaron los valores locales y se limitó el enriquecimiento a **identidad y metadatos verificables**.
- El total de cuotas permanece en **90.027** (no se insertaron filas). V1 89.625, V2 402. `legacy_key` pasó de 402 a **81.871**, sin duplicados. Las 247 filas sin código quedaron en **42** (205 reatribuidas; 42 restantes = 24 en revisión + 18 de 2026).
- **Financiero, pagos, 2026–2027, personas, códigos y tarifas: sin cambios** (agregados idénticos; `updated_at` de esas tablas previo al APPLY).
- **Idempotencia demostrada:** re-planeo sobre el mismo manifiesto → **0 operaciones READY** (81.478 `ALREADY_APPLIED`, 13 `SKIP_YEAR`).
- El dictamen es **PARTIAL**: la identidad histórica quedó aplicada y validada, pero la importación y el enriquecimiento financiero quedan diferidos hasta contar con una fuente SIE actualizada.

---

## 2. Autorización y alcance efectivo

| Concepto | Autorizado | Efectivamente aplicado | Diferido |
|---|---:|---:|---:|
| ENRICH | 79.848 | **79.823** (identidad/metadatos) | 25 (13 `SKIP_YEAR`, 9 ya aplicados, 3 dedup) + financiero |
| INSERT | 2.905 | **0** | **2.905** (≤2025) + 20 (2026) |
| IDENTITY_REPAIR | 1.441 | **1.441** | 0 |
| SAFE_REATTRIBUTION | 205 | **205** | 0 |
| **Total** | **84.399** | **81.469** | **2.930** + financiero |

El APPLY se limitó a `year <= 2025`; los 2026–2027 se excluyeron explícitamente.

---

## 3. Preflight obligatorio (14 verificaciones)

| # | Verificación | Resultado |
|---:|---|---|
| 1 | Destino efectivo PostgreSQL LOCAL | OK — `localhost:5432/local_bd_afiliaciones` (el script aborta si no) |
| 2 | Nombre/host/puerto | OK — `local_bd_afiliaciones` / localhost / 5432 |
| 3 | Identidad del snapshot SIE | SIE LOCAL, respaldo `siemax20260525.bak`; `AMSOC10`=12.535, `AMSOC30`=87.981 |
| 4 | Sin ejecuciones concurrentes | `quota_sync_runs` RUNNING=0; `quota_financial_backfill_runs` RUNNING=0; advisory lock adquirido |
| 5 | Servicios disponibles | PostgreSQL 5432, SIE API LOCAL 8080, SQL Server 1435 |
| 6 | Conteos iniciales | 90.027 cuotas; 89.625 V1; 402 V2; 2026=6.905; 2027=1.058; personas 13.295; códigos 11.827; tarifas 109 |
| 7 | Manifiesto no modificado | Hashes registrados (§4); `planHash` verificado en APPLY |
| 8 | SHA-256 del manifiesto | Registrado en `apply-preflight.json` |
| 9 | Precondiciones por fila | 81.469 READY; 13 `SKIP_YEAR`; 9 `ALREADY_APPLIED`; 0 colisiones/otras |
| 10 | Unicidad por identidad | 0 IDs duplicados; 0 `legacyKey` duplicados en el plan; 0 fuera de año |
| 11 | Exclusión 2026–2027 | OK — 0 READY con año >2025; 13 filas `SKIP_YEAR` |
| 12 | Sin operaciones destructivas | Solo `UPDATE` de identidad; sin `DELETE`/`INSERT` |
| 13 | Sin tocar pagos/tarifas/personas/códigos | Verificado post-APPLY (§9) |
| 14 | Pruebas/typecheck/lint | 34 archivos / **239 pruebas OK**; `tsc --noEmit` OK; ESLint sin hallazgos |

Cobertura: los 778 códigos SIE-only (646 obligaciones) y las 24/247 sin match quedan fuera del APPLY por falta de vínculo/identidad; no bloquean el resto. Los `NULL` financieros no se interpretaron como cero y no se escribieron.

---

## 4. Backup y hashes

### 4.1 Respaldo

| Campo | Valor |
|---|---|
| Fecha | 2026-12-07T01:31:37Z |
| Ambiente | LOCAL `local_bd_afiliaciones` |
| Ruta | `reports/sie-quotas-full-migration-04/backup/pre-apply.dump` |
| Tamaño | 12.473.642 bytes |
| SHA-256 | `f983e935c43138093748da6ca0b4a7e7b5b5a5680ec30fb61bb68982c0e11bfa` |
| Validación | `pg_restore --list` OK; restore aislado OK (`associate_quotas`=90.027) |
| Conteos | 90.027 / 89.625 V1 / 402 V2 / 6.905 (2026) / 1.058 (2027) |

### 4.2 Manifiesto autorizado

| Archivo | SHA-256 |
|---|---|
| `preview-manifest.jsonl` | `bf5100db094824450d50ede796db95238cdc246b9f191d4153b08cb6992e6eef` |
| `manifest-summary.json` | `5e2dd46d13549a5fc1358db3eee3a7a17205e79aea1d33ffdc3a661559b6789e` |
| `apply-plan.json` (fase 03) | `757a88a19adf7b1ddd22399198215050db3a4bc3c9eb26b1e32dd602d6520384` |
| Plan READY (fase 04) | `ca9e44d2f737a3ac662208be118170ea78bdbdd0272c03506ad3d82b1301f037` |

El APPLY verificó el `planHash` antes de escribir; si cambia, aborta.

---

## 5. Piloto APPLY

- **100 operaciones**: 98 ENRICH, 1 IDENTITY_REPAIR, 1 SAFE; 88 US$, 12 S/; 4 con pagos locales; 2 personas multi-código; todas con `updated_at` posterior al snapshot (información financiera potencialmente más reciente).
- **Dry-run:** APPLY dentro de transacción y `ROLLBACK` → baseline idéntico (rollback OK).
- **Real:** 100/100 aplicadas; 0 skips; 0 fallos.
- **Integridad:** conteos sin cambio; financiero sin cambio; 2026–2027 sin cambio; `legacyDelta`=100; 0 duplicados.
- **Idempotencia:** segunda evaluación 100/100 `ALREADY_APPLIED`.

Evidencia: `pilot-plan.json`, `pilot-dryrun.json`, `pilot-result.json`, `pilot-applied.jsonl`.

---

## 6. Resultados por fase

### Fase A — Reparación de identidad histórica
- **1.441** `IDENTITY_REPAIR_REQUIRED` aplicadas.
- Solo se corrigieron `institutional_code`, `soc_cod`, `org_code`, `soc_pag_ite`, `quota_type` y `legacy_key`. Se conservaron ID, `person_id`, finanzas, períodos, comprobantes y pagos.
- No se modificó el código institucional principal de la persona.

### Fase B — Reatribución de cuotas sin código
- **205** `SAFE_REATTRIBUTION` (≤2025) aplicadas con `legacyKey` verificado por v2.
- Quedan **42** sin código: **24** sin match v2 y **18** de 2026 (fuera de alcance). No se infirió `socPagIte` ni se usaron coincidencias aproximadas.

### Fase C — Importación de cuotas faltantes
- **0** inserciones ejecutadas.
- **2.905** históricas + 20 de 2026 **diferidas**: la situación financiera del snapshot no es vigente y no existe un mecanismo seguro para incorporarlas sin afectar membresía/deuda exigible. No se crearon personas.

### Fase D — Enriquecimiento
- **79.823** operaciones aplicadas como **enriquecimiento de identidad/metadatos** (`legacyKey`, `OrgCod`, `SocCod`, `SocPagIte`, `QuotaType`).
- **Campos financieros preservados** (amount, original, paid, balance, financial_status, documentos, períodos, comprobantes): no se escribieron valores del snapshot.
- Diferido: enriquecimiento financiero y 2026–2027 (2.008 ENRICH, 100 REPAIR, 18 SAFE).

---

## 7. Procesamiento por lotes

- Lotes iniciales de **50** (500 operaciones en la corrida 1), luego **200** tras validar estabilidad.
- **100** piloto + **81.369** en lotes (500 corrida 1 + 80.869 corrida 2) = **81.469**.
- **0 skips, 0 fallos**.
- **416** registros en `sys_audit_logs` (`ASSOCIATE_QUOTA_IDENTITY_APPLIED`): 1 piloto + 10 lotes (corrida 1) + 405 lotes (corrida 2).
- **Checkpoint** local `apply-checkpoint.json` (`nextIndex`=81.369, `planHash` verificado), reanudable.
- **Correlation ID:** `FULL-MIGRATION-04-1796607182609`.
- Bloqueo de concurrencia: advisory lock de PostgreSQL (`PostgresQuotaSyncLock`).
- Sin una transacción única para las 84.399; cada lote es una transacción independiente.

---

## 8. Conciliación posterior

| Métrica | Antes | Después |
|---|---:|---:|
| Cuotas totales | 90.027 | **90.027** |
| V1 / V2 | 89.625 / 402 | **89.625 / 402** |
| Con `legacy_key` | 402 | **81.871** |
| Sin `institutional_code` | 247 | **42** |
| Sin `person_id` | 0 | **0** |
| 2026 / 2027 | 6.905 / 1.058 | **6.905 / 1.058** |
| Personas / códigos / tarifas | 13.295 / 11.827 / 109 | **13.295 / 11.827 / 109** |
| `source_key` duplicados | 0 | **0** |
| `legacy_key` duplicados | 0 | **0** |

**Financiero y pagos (sin cambios):**

| Métrica | Valor |
|---|---:|
| Importe agregado | 7.634.937,86 |
| Importe pagado (v2) | 13.600,0000 |
| Saldo (v2) | 587,5000 |
| Con `receipt_number` / `paid_at` | 37.983 / 37.983 |

**2026–2027 intactos:** 2026 = 6.905 filas / importe 431.775,00 / 1.382 comprobantes; 2027 = 1.058 filas / 155.700,00 / 21 comprobantes. Sin cambios.

**Tablas no tocadas:** `persons`, `sie_associate_records` y `quota_tariffs` tienen `updated_at` máximo **2026-12-03**, anterior al APPLY (2026-12-07). No se modificaron.

Evidencia: `post-reconciliation.json`, `post-verify.json`.

---

## 9. Idempotencia

Re-planeo del mismo manifiesto contra la base actual:

| Estado | Operaciones |
|---|---:|
| `ALREADY_APPLIED` | **81.478** (81.469 aplicadas + 9 preexistentes) |
| `SKIP_YEAR` | 13 |
| `READY` | **0** |

- Cero nuevas inserciones para obligaciones aplicadas.
- Cero reatribuciones/reparaciones repetidas.
- Cero duplicidades; 0 pérdida de relaciones.
- Las operaciones diferidas conservan su clasificación y motivo.

> El enriquecimiento **financiero** sigue pendiente por diseño (fuente no vigente); no se reintenta automáticamente.

---

## 10. Operaciones aplicadas (detalle)

| Categoría | Aplicadas |
|---|---:|
| ENRICH identidad/metadatos | 79.823 |
| IDENTITY_REPAIR | 1.441 |
| SAFE_REATTRIBUTION | 205 |
| INSERT | 0 |
| **Total** | **81.469** |

Auditoría detallada: `applied-operations.jsonl` (81.369) + `pilot-applied.jsonl` (100). Cada registro incluye `id`, categoría, código, `legacyKey`, valores anteriores y `correlationId`.

---

## 11. Operaciones diferidas

| Grupo | Cantidad | Motivo |
|---|---:|---|
| INSERT históricas ≤2025 | 2.905 | Fuente 2026-05-25; riesgo de deuda/membresía incorrecta |
| INSERT 2026 | 20 | Fuera de alcance temporal |
| ENRICH 2026–2027 | 2.008 | Fuera de alcance / fuente desactualizada |
| IDENTITY_REPAIR 2026 | 100 | Fuera de alcance |
| SAFE 2026 | 18 | Fuera de alcance |
| 247 sin match | 24 | Sin `legacyKey` v2 verificable (24/247) |
| POTENTIAL_DUPLICATE | 305 | Requiere revisión |
| REQUIRES_REVIEW | 7.423 | 1.619 ≤2025 + 5.804 post-snapshot |
| SOURCE_ERROR | 77 | 70 NOT_FOUND + 7 año inválido |
| UNLINKED | 6 | Sin persona vinculada |
| SIE-only | 778 códigos / 646 cuotas | Sin vínculo local; no se crean personas |

---

## 12. Estado real de PostgreSQL LOCAL

- `associate_quotas`: **90.027** filas; 89.625 V1 y 402 V2; **81.871** con `legacy_key`; 42 sin código; 0 sin persona.
- Identidad histórica de **81.469** obligaciones aplicada (código/OrgCod/SocCod/SocPagIte/QuotaType/legacyKey).
- Datos financieros y de pago **intactos**; 2026–2027 **intactos**.
- Sin duplicados de `source_key` ni `legacy_key`.
- Respaldo pre-APPLY disponible y validado; rollback = restaurar `pre-apply.dump` (no ejecutado).

---

## 13. Plan para completar 2026–2027 y conciliar pagos posteriores

1. **Obtener una fuente SIE actualizada** (respaldo ≥2026-12-03 o acceso de solo lectura a producción autorizado). Restaurarla en un entorno LOCAL aislado; **no** usar la base actual para sobrescribir.
2. **Re-ejecutar el PREVIEW** (fase 03) contra la nueva fuente y comparar con la foto 2026-05-25.
3. **Aplicar el enriquecimiento financiero** de forma controlada, con las mismas protecciones (no revertir pagos, no incrementar saldos con datos obsoletos, preservar comprobantes) y conciliación por moneda/año.
4. **Importar las 2.925 cuotas históricas** y las 20 de 2026 solo si la situación financiera es vigente; en su defecto, insertar identidad/metadatos y marcar `requiresCurrentReconciliation` sin afectar deuda/membresía.
5. **Conciliar los 7.423 locales sin fuente** (1.619 ≤2025 y 5.804 post-snapshot), los **24/247**, los **305 duplicados**, los **77 SOURCE_ERROR** y los **6 UNLINKED**.
6. **Vincular los 778 códigos SIE-only** (56 con 646 cuotas) sin crear personas; luego re-PREVIEW y aplicar.
7. Repetir conciliación e idempotencia; no continuar a QA/PRODUCCIÓN sin autorización expresa.

---

## 14. Riesgos y controles aplicados

| Riesgo | Control |
|---|---|
| Usar datos financieros obsoletos | Se aplicó solo identidad/metadatos; finanzas intactas |
| Duplicar cuotas | Sin INSERT; `legacy_key` único; `NOT EXISTS` por fila; 0 duplicados |
| Perder pagos/comprobantes | UPDATE no toca columnas financieras; agregados y conteos idénticos |
| Modificar 2026–2027 | `WHERE year <= 2025`; verificación específica sin cambios |
| Escritura fuera de alcance | Plan con hash verificado; 0 READY fuera de año; 13 skip |
| Concurrencia | Advisory lock; sin corridas RUNNING |
| Corrupción por lote | Transacción por lote; rollback ante fallo; 0 fallos |
| Pérdida por interrupción | Checkpoint local + idempotencia por `legacy_key IS NULL` |
| Sobrescribir nativas | `provider='SIE'` obligatorio; proveedor distinto se excluye |

---

## 15. Evidencias

`reports/sie-quotas-full-migration-04/`:
`apply-preflight.json`, `preflight-baseline.json`, `preflight-run.log`, `v2-identity-map.json`, `apply-plan.jsonl`, `backup/`, `pilot-*`, `apply-run-1.log`, `apply-run-2.log`, `apply-result.json`, `apply-checkpoint.json`, `applied-operations.jsonl`, `post-verify.json`, `apply-plan-verify.json`, `post-reconciliation.json`, `tests-quota-module.txt`, `typecheck.txt`, `lint.txt`, `README.md`.

---

## Dictamen final

**`FULL-MIGRATION-04-HISTORICAL-PARTIAL`**

Se aplicaron y validaron **81.469 operaciones de identidad histórica** (≤2025) con 0 fallos, 0 duplicados y sin modificar finanzas, pagos, personas, códigos, tarifas ni 2026–2027. La idempotencia quedó demostrada (`READY` restantes = 0).

No se declara completada la migración total: **no se insertaron cuotas** (2.925 diferidas), **no se aplicó enriquecimiento financiero** y **no se procesaron 2026–2027**, porque la fuente SIE es el snapshot **2026-05-25** y no permite demostrar vigencia a diciembre 2026. El siguiente paso es obtener una fuente SIE actualizada, re-ejecutar el PREVIEW y completar importación/enriquecimiento con conciliación de pagos posteriores. **No se avanzó a QA ni PRODUCCIÓN.**
