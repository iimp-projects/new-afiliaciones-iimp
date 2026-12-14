# 07 — Reporte de APPLY LOCAL (FASE 08)

| Campo | Valor |
|---|---|
| Script | `scripts/sie-quotas-bulk-v2-apply.ts` |
| Entorno | LOCAL `local_bd_afiliaciones` (guard verificado) |
| Backup gate | SHA-256 + validación `ok` (963 entradas) |
| Concurrencia | `pg_try_advisory_lock(741852963)` |
| Transacciones | Por lotes (`--batch-size`, 1,000) |
| Reanudación | Checkpoint `apply-checkpoint.json` + `planHash` |
| Auditoría | `sys_audit_logs` (`SIE_QUOTAS_BULK_V2_APPLIED`) por lote |

## 1. Resultado del primer APPLY

| Operación | Cantidad |
|---|---:|
| INSERT | **3,398** |
| ENRICH (actualizadas) | **81,377** |
| SAFE_REATTRIBUTION (atribuciones reparadas) | **8,104** |
| Reconciliadas idempotentes | 0 |
| Omitidas por guarda | **1** (`LOCAL_ROW_ALREADY_CLAIMED`) |
| Operaciones del plan | 92,880 |

El piloto (primeros 300 ops) validó escritura correcta; el resto se ejecutó en 92 lotes transaccionales.

## 2. Garantías aplicadas por operación

- Revalidación de la fila local antes de escribir (`findUnique`) y de la identidad
  (`concept/year/quotaNumber`).
- `SAFE_REATTRIBUTION` solo si la fila no tenía `legacyKey` (o era la misma) y no tenía voucher.
- `INSERT` con manejo de colisión única (`P2002`): si la clave ya existía con la misma identidad → se
  reconcilia sin duplicar.
- Preservación de NULL de origen (no se convierte en 0; no se borran pagos/periodos/documentos locales).
- No se modifica `year/concept/quota_number/person_id` de filas existentes (identidad estable).
- No se tocan `voucher_*`, pagos ni coberturas.

## 3. Estado después del APPLY

| Métrica | Antes | Después |
|---|---:|---:|
| Cuotas totales | 90,027 | **93,425** |
| `contract_version='v2'` | 402 | **93,266** |
| Con `legacyKey` | 81,871 | **93,373** |
| Pagos | 1,529 | **1,529** |
| Vouchers | 0 | **0** |
| Coberturas | 0 | **0** |
| Personas | 13,687 | **13,687** |
| Registros SIE | 12,321 | **12,321** |

No se eliminó ninguna fila. No se crearon personas.

## 4. Nota

El APPLY se ejecutó con autorización explícita del requerimiento, exclusivamente en LOCAL. No se realizaron
escrituras en QA ni PRODUCCIÓN. Ver `08-VERIFY-IDEMPOTENCY.md`.
