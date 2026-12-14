# 05 — Integridad financiera (FASE 04/06)

| Campo | Valor |
|---|---|
| Precisión monetaria | `DECIMAL`/`NUMERIC` 4 decimales (`original/paid/balance`), 2 decimales (`amount`) |
| Uso de `Float` | **0** |
| Conversión de moneda | **0** (PEN y USD nunca sumados entre sí) |
| NULL → 0 automático | **No** (NULL = desconocido; se preserva) |
| Redondeo de importes de origen | **No** (se conservan 4 decimales; solo `amount` v1 se deriva a 2 dp) |
| Borrados / TRUNCATE / resets | **0** |
| Pagos locales modificados | **0** (1,529 pagos, S/ 385,250.00 sin cambios) |
| Coberturas / vouchers alterados | **0** (0 y 0) |

## 1. Tratamiento aplicado

- **Importes**: se guardan cadenas exactas a 4 decimales; `amount` (v1) se deriva a 2 decimales solo como campo
  de compatibilidad, preservando el valor exacto en `original_amount`.
- **Monedas**: se preservan `monedaOriginal` y `monedaNormalizada` (`PEN`/`USD`); 5 registros con moneda inválida
  quedan con `currency_normalized=NULL` e indicador `INVALID_CURRENCY`; no se convierten.
- **Estados**: `PAGADA/PENDIENTE/PARCIAL/EXONERADA/DESCONOCIDA` se preservan. Un estado `DESCONOCIDA` no se
  transforma en pagado ni pendiente; si un estado local conocido existía, se conserva.
- **FACTURADO ≠ PAGADO**: el estado contable no se usa como sinónimo de pago. No se infieren pagos por documento
  ni por referencias contables.
- **Fechas centinela 1753**: se conservan como NULL funcional, con `*Original` en la fuente original (en staging).
- **Referencias contables**: se preservan en `service_references` (JSON). No multiplican obligaciones (1 fila por
  `SocPagIte`; 124 referencias en la primera página y ~4,803 indicadores `SERVICE_REFERENCE_NOT_FOUND`).

## 2. Protección de información local (FASE 06)

- No se ejecutó `TRUNCATE`, `DELETE` masivo ni replay destructivo.
- La ausencia de una obligación en la extracción **no** se usó para eliminarla (0 borrados).
- Obligaciones localmente pagadas/cubiertas con origen pendiente: se protegieron (`FINANCIAL_CONFLICT`).
- El estado financiero de origen SIE (`financial_status`, `original/paid/balance`) se diferencia del estado
  efectivo local (`accounting_status`, `paid_at`, pagos/coberturas), que no se modificó.

## 3. Conciliación económica (fuente ↔ destino)

Totales de origen (93,844 registros) vs. categorías aplicadas vs. excepciones:

| Moneda | Origen original | Aplicado original | Excepción original | Diferencia no explicada |
|---|---:|---:|---:|---:|
| PEN | 6,904,556.5000 | 6,857,644.0000 | 46,912.5000 | **0** |
| USD | 1,057,326.3600 | 1,043,116.3600 | 14,210.0000 | **0** |
| Desconocida | 100.0000 | 100.0000 | 0.0000 | **0** |

`Destino original PEN` = 6,857,744.0000 = aplicado PEN 6,857,644.0000 + 100.0000 (5 registros de moneda
desconocida que usan `currency` v1 = `S/`). `Destino USD` = 1,043,116.3600.

Saldo/abonado conciliados igualmente (`appliedSums` + `exceptionSums` = `sourceAggregates`; ver
`reports/sie-quotas-bulk-migration-v2/reconciliation.json`). **Diferencias económicas inexplicadas: 0.**

| Moneda | Aplicado abonado | Aplicado saldo | Excepción abonado | Excepción saldo |
|---|---:|---:|---:|---:|
| PEN | 4,076,510.5000 | 2,106,935.0000 | 26,565.0000 | 9,037.5000 |
| USD | 804,276.3600 | 238,840.0000 | 4,860.0000 | 9,350.0000 |

## 4. Bloqueo declarado (FASE 07)

No se dispone de **totales institucionales oficiales del SIE para el mismo corte** (no fueron provistos).
Por ello, la conciliación se cierra de forma **interna** (origen = aplicado + excepciones, exacta) pero **no**
contra un total institucional externo. Este es el bloqueo explícito para declarar conciliación institucional
definitiva y avanzar a QA/PROD.
