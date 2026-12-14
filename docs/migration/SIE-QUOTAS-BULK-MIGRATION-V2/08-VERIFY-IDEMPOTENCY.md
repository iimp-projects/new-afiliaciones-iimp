# 08 — VERIFY e idempotencia real (FASE 09)

| Campo | Valor |
|---|---|
| Verificación | `scripts/sie-quotas-bulk-v2-verify.ts` |
| Evidencia | `reports/sie-quotas-bulk-migration-v2/verify.json` |
| Segunda ejecución | PREVIEW + APPLY con **la misma extracción** |
| Escrituras en 2.º APPLY | **0 / 0 / 0** |

## 1. Verificación después del APPLY

| Verificación | Resultado |
|---|---|
| Cuotas totales | 93,425 (= 90,027 + 3,398) ✔ |
| Con identidad `org/soc/ite` | 93,373 |
| Con `legacyKey` | 93,373 |
| `legacyKey` distintas | 93,373 → **0 duplicadas** ✔ |
| Identidades `(org,soc,ite)` distintas | 93,373 → **0 duplicadas** ✔ |
| Cuotas sin persona | **0** ✔ |
| `contract_version='v2'` | 93,266 |
| Pagos | 1,529 (S/ 385,250.00) — **sin cambios** ✔ |
| Vouchers / Coberturas | 0 / 0 — **sin cambios** ✔ |
| Personas | 13,687 — **sin duplicados** ✔ |
| Registros SIE / multi-código | 12,321 / 353 — **sin cambios** ✔ |
| Códigos institucionales vigentes | **intactos** ✔ |
| Excepciones | preservadas en staging ✔ |

## 2. Idempotencia demostrada (segunda ejecución real)

Se regeneró el PREVIEW con la misma extracción:

| Categoría | Post-APPLY |
|---|---:|
| `MATCH` | 93,254 |
| `INSERT` | **0** |
| `ENRICH` | **0** |
| `SAFE_REATTRIBUTION` | **0** |

`apply-plan.jsonl` = **0 líneas**. El segundo APPLY (con backup gate y lock) reportó:

```json
{ "insert": 0, "enrich": 0, "reattrib": 0, "reconciled": 0, "skipped": 0 }
```

Resultado: **0 inserciones, 0 actualizaciones innecesarias, 0 reasignaciones, 0 duplicados, 0 modificaciones
financieras inesperadas.** La idempotencia se demostró con una segunda ejecución real, no solo con tests.

## 3. Totales económicos BEFORE / AFTER por moneda

| Moneda | BEFORE (v1 `amount`) | AFTER (v1 `amount`) |
|---|---:|---:|
| PEN | 6,681,981.50 | 6,887,939.00 |
| USD | 952,956.36 | 1,043,116.36 |

Campos financieros v2 (4 decimales) BEFORE (solo 402 filas) → AFTER (93,266 filas):

| Moneda | Original | Abonado | Saldo |
|---|---:|---:|---:|
| PEN (after) | 6,857,744.0000 | 4,076,610.5000 | 2,106,935.0000 |
| USD (after) | 1,043,116.3600 | 804,276.3600 | 238,840.0000 |

Por tipo de obligación (AFTER, `original_amount`): `C` S/6,311,799.00 (66,268) + US$1,015,115.18 (21,593);
`I` S/545,945.00 (4,629) + US$27,461.18 (561); `5` S/0.00 (212); `R` US$540.00 (3).

## 4. Conclusión

Todas las verificaciones de integridad e idempotencia pasaron. No hay diferencias económicas inexplicadas.
