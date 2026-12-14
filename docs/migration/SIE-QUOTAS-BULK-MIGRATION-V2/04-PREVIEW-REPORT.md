# 04 — Reporte de PREVIEW y clasificación (FASE 05)

| Campo | Valor |
|---|---|
| Motor | `scripts/sie-quotas-bulk-v2-plan.ts` (solo lectura) |
| Entrada | 93,844 obligaciones SIE + 90,027 cuotas locales |
| Escrituras en PREVIEW | **0** |
| Manifiesto | `.tmp/sie-quotas-bulk-v2/classification.jsonl` (+ `apply-plan.jsonl`) |

## 1. Categorías (PREVIEW inicial, antes del APPLY)

| Categoría | Obligaciones | Significado |
|---|---:|---|
| `ENRICH` | 81,377 | Existe con misma identidad; faltan/actualizan campos financieros |
| `SAFE_REATTRIBUTION` | 8,105 | Fila local sin código SIE; única coincidencia natural por persona |
| `INSERT` | 3,398 | Existe en SIE y no en Afiliaciones |
| `MATCH` | 387 | Coincidencia completa sin diferencias |
| `ORPHAN_ASSOCIATE` | 358 | Sin persona local vinculable |
| `POTENTIAL_DUPLICATE` | 105 | Ya representada localmente bajo otro código histórico |
| `REUSED_LEGACY_KEY` | 102 | `SocPagIte` reutilizado por el SIE (año/periodo distinto) |
| `SOURCE_ERROR` | 7 | Año de origen inválido (0 o 202) |
| `FINANCIAL_CONFLICT` | 5 | Local pagado/a cubierto vs. origen pendiente con saldo |
| **Total** | **93,844** | |

Identidades locales consideradas: 90,027 filas, 81,871 con `legacyKey`.

## 2. Reglas de compuerta de seguridad

- **Nunca** se sobrescribe una fila con voucher/pago/cobertura local vinculada (0 casos locales).
- **Nunca** se degrada un estado local conocido a deuda: si local es pagado y el origen indica saldo/pendiente → `FINANCIAL_CONFLICT` (no se aplica).
- `SocPagIte` reutilizado (identidad de año/tipo/número distinta) → `REUSED_LEGACY_KEY` (no se sobrescribe).
- Coincidencia natural múltiple o fila ya codificada con otro `legacyKey` → `POTENTIAL_DUPLICATE` (no se inserta).
- Sin persona resoluble → `ORPHAN_ASSOCIATE` (no se inserta, no se crea persona).
- Año inválido → `SOURCE_ERROR` (se preserva en staging).
- Emparejamiento solo por `legacyKey` exacta o identidad natural única (persona + concepto + año + número).

## 3. PREVIEW posterior al APPLY (idempotencia)

| Categoría | Post-APPLY |
|---|---:|
| `MATCH` | 93,254 |
| `ORPHAN_ASSOCIATE` | 358 |
| `POTENTIAL_DUPLICATE` | 106 |
| `REUSED_LEGACY_KEY` | 102 |
| `FINANCIAL_CONFLICT` | 17 |
| `SOURCE_ERROR` | 7 |
| `INSERT` | **0** |
| `ENRICH` | **0** |
| `SAFE_REATTRIBUTION` | **0** |

`apply-plan.jsonl` quedó con **0 líneas** ⇒ el segundo APPLY no tiene operaciones que escribir.

## 4. Explicación de los cambios de categoría post-APPLY

- `ENRICH`/`INSERT`/`SAFE_REATTRIBUTION` → convergen a `MATCH` (93,254).
- `POTENTIAL_DUPLICATE` 105 → 106: la única reatribución omitida por guarda (`LOCAL_ROW_ALREADY_CLAIMED`)
  ahora aparece como posible duplicado (su fila tomó el `legacyKey` de la otra obligación).
- `FINANCIAL_CONFLICT` 5 → 17: 12 filas enriquecidas muestran una **inconsistencia interna de origen**
  (`estadoFinanciero=PENDIENTE` con `saldo>0` pero también con documento/fecha de pago y calidad
  `BALANCE_INCONSISTENT`). No se degradó ninguna obligación local previamente pagada: las 5 filas
  protegidas permanecen sin enriquecer (`financial_enriched_at = null`).
