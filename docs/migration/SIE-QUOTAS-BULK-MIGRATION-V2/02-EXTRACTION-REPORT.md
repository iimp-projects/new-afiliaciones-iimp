# 02 — Reporte de extracción masiva (FASE 02)

| Campo | Valor |
|---|---|
| Extracción | `0c6819b6-45c5-4424-b4dd-07ede4a4defd` |
| API | PRODUCCIÓN `https://secure2.iimp.org:8443/servicio-eventos/api` |
| Inicio / fin | 2026-12-10T16:45:51Z → 2026-12-10T16:47:56Z |
| Reloj servidor (fechaConsulta) | 2026-12-10T16:45:50Z → 2026-12-10T16:47:54Z |
| Tamaño de página | 1,000 |
| Páginas | **94** |
| Registros | **93,844** |
| Claves únicas `SIE|org|socCod|socPagIte` | **93,844** |
| Claves duplicadas | **0** |
| Páginas duplicadas / cursores repetidos | **0** |
| Finalización | `hayMas=false`, `siguienteCursor=null` ✔ |
| SHA-256 staging | `5277b32bb548db42ff871dae43ba796ac67fac17c96739808d72bb1224ca2729` |
| SHA-256 claves | `ac59c93ea01220880f3707bf72890bae94f1986e7432eba156c2c54dfc400b1f` |

## 1. Comando

```bash
npx tsx scripts/sie-quotas-bulk-v2-extract.ts --api=prod
```

Salidas en `.tmp/sie-quotas-bulk-v2/` (ignorado por Git): `raw-pages/` (94 JSON completos), `staging.jsonl`
(93,844 registros), `source-keys.txt`, `extract-checkpoint.json`, `extract-meta.json`, `extract.log`.

## 2. Composición de la extracción

| Dimensión | Distribución |
|---|---|
| Organizaciones | 1 (`001`) |
| Códigos institucionales (SocCod) | 11,610 |
| Tipo de línea | `C` 88,216 · `I` 5,397 · `5` 228 · `R` 3 |
| Moneda normalizada | `PEN` 71,397 · `USD` 22,442 · desconocida 5 |
| Estado financiero | `PAGADA` 45,198 · `DESCONOCIDA` 24,201 · `PENDIENTE` 22,497 · `EXONERADA` 1,947 · `PARCIAL` 1 |
| Estado contable | `PENDIENTE` 54,696 · `FACTURADO` 39,148 |

Totales de origen (importes con 4 decimales):

| Moneda | Original | Abonado | Saldo |
|---|---:|---:|---:|
| PEN | 6,904,556.5000 | 4,103,075.5000 | 2,115,972.5000 |
| USD | 1,057,326.3600 | 809,136.3600 | 248,190.0000 |
| Desconocida | 100.0000 | 100.0000 | 0.0000 |

Indicadores de calidad más frecuentes: `SENTINEL_PAYMENT_DATE` 25,315; `ZERO_AMOUNT_WITHOUT_EXONERATION`
19,271; `SENTINEL_EMISSION_DATE` 13,637; `PERIOD_MISSING` 5,390; `BALANCE_INCONSISTENT` 4,929;
`SERVICE_REFERENCE_NOT_FOUND` 4,803; `SENTINEL_PERIOD_START/END` 3,008; `PERIOD_YEAR_MISMATCH` 37;
`INVALID_CURRENCY` 5; `ASSOCIATE_HEADER_NOT_FOUND` 2; `PAID_OR_BALANCE_UNKNOWN` 1.

## 3. Segunda extracción y ventana de consulta (FASE 07)

Se realizó una segunda extracción completa (misma API, ~26 min después):

| Métrica | 1.ª | 2.ª |
|---|---:|---:|
| Páginas | 94 | 94 |
| Registros | 93,844 | 93,844 |
| Claves únicas | 93,844 | 93,844 |
| Duplicados | 0 | 0 |

Comparación registro a registro por clave: **93,843 idénticas, 1 cambiada, 0 solo-primera, 0 solo-segunda**.
El único cambio fue en `referenciasServiciosContables` de `SIE|001|10736|5` (no hubo cambio de importe,
estado financiero ni fechas). Conclusión: la ventana fue **financieramente estable**; se debe repetir la
extracción al momento del cutover institucional.

## 4. Control de integridad de la extracción

- Toda página cumple el envelope y la validación de `devueltos`.
- El balance acumulado `records = uniqueSourceKeys` (93,844 = 93,844) descarta pérdida o duplicación.
- Checkpoints recuperables por cursor; lock de archivo para impedir ejecuciones concurrentes.
- No se consideró ninguna extracción parcial como completa.
