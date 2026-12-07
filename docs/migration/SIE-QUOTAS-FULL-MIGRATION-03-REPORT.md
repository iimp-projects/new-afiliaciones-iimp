# SIE-QUOTAS-FULL-MIGRATION-03 — PREVIEW masivo con datos reales

| | |
|---|---|
| Fecha | 2026-12-07 |
| Fase | PREVIEW masivo en LOCAL (sin APPLY) |
| Base | `docs/migration/SIE-QUOTAS-FULL-MIGRATION-02-REPORT.md` |
| Fuente de cuotas | SIE LOCAL (Docker, snapshot **2026-05-25**) vía API v2 |
| Destino | PostgreSQL LOCAL `local_bd_afiliaciones` |
| APPLY | **No ejecutado** |
| Dictamen | **`FULL-MIGRATION-03-READY-FOR-APPLY`** (alcance histórico, ver §16) |

> Restricciones respetadas: sin APPLY, sin escrituras en PostgreSQL/SIE/QA/PRODUCCIÓN, sin cambios de esquema, flags, personas, códigos, tarifas ni pagos. El PREVIEW usó memoria + archivos locales; el checkpoint es un archivo, no una tabla.

---

## 1. Resumen ejecutivo

- Se validó la API institucional `secure2.iimp.org:8443`: entrega el **padrón** (11.826 registros, 24 páginas) pero **no** los endpoints de cuotas (v1 y v2 responden **404**). No es suficiente para la migración de cuotas.
- Se recuperó el **stack SIE LOCAL** (Docker ya existía) de forma no destructiva: se iniciaron los contenedores existentes, sin `compose up`, sin re-ejecutar `db-init`, sin restaurar backup y sin reconstruir imágenes. El backend LOCAL expone v2 y el SQL Server tiene `AMSOC10`=12.535 y `AMSOC30`=87.981.
- Se ejecutó el **PREVIEW completo** sobre **11.827 códigos** (API 11.756 ∪ registros 11.827) y se recuperaron **87.237 obligaciones** desde SIE v2. Se identificaron además **778 códigos SIE-only** (56 con 646 cuotas) que no tienen vínculo local y quedan en manifiesto.
- Manifiesto unificado (por obligación): **81.856 ENRICH_REQUIRED**, **2.925 INSERT_REQUIRED**, **1.541 IDENTITY_REPAIR_REQUIRED**, **223 SAFE_REATTRIBUTION**, **305 POTENTIAL_DUPLICATE**, **0 FINANCIAL_CONFLICT**, **7.423 REQUIRES_REVIEW**, **77 SOURCE_ERROR**, **6 UNLINKED**, **387 MATCH**.
- De las **247** cuotas sin código, **223** se emparejaron con `legacyKey` v2 verificada y **24** quedaron en revisión.
- La fuente SIE es un **respaldo 2026-05-25**; el espejo local está sincronizado a **2026-12-03**. Por eso **7.423** obligaciones locales no existen en la fuente (5.804 son de 2026-2027). No se eliminan: se clasifican para revisión.
- El **subconjunto histórico (≤2025)** está listo para APPLY: **79.848** enriquecimientos, **2.905** inserciones, **1.441** reparaciones de identidad y **205** reatribuciones. El subconjunto **2026-2027** debe esperar una fuente actualizada.
- **No se ejecutó APPLY.** Se solicita autorización expresa para aplicar el subconjunto histórico en LOCAL (§16).

---

## 2. Validación de la fuente y ambiente

### 2.1 API institucional (institucional vs QA)

| Prueba | Resultado |
|---|---|
| `POST /ventas/asociados/lista` | **OK** — 11.826 registros, 24 páginas (500/página) |
| `GET .../cuotas-socios/asociados/{socCod}/estado` (v1) | **404** “El recurso solicitado no existe” |
| `GET .../v2/cuotas-socios/asociados/{socCod}/estado` (v2) | **404** “El recurso solicitado no existe” |
| Ambiente | **QA / PRUEBAS** (path `servicio-eventos-pruebas`) |

**Conclusión:** la API institucional no permite recuperar el historial de cuotas. Solo sirve para el padrón. Por eso se recuperó el stack LOCAL, que sí contiene el `AMSOC30` y el WAR v2.

### 2.2 Stack SIE LOCAL (recuperación no destructiva)

- Docker Desktop iniciado (motor 29.8.2).
- Contenedores y volumen **preexistentes**: `sistema-eventos-db-1` (1435→1433), `sistema-eventos-backend-1` (8080), `sistema-eventos-db-init-1` (Exited 0), volumen `sistema-eventos_db_data`.
- Acción: `docker start` de db y backend existentes. **No** se ejecutó `compose up`, **no** se re-ejecutó `db-init`, **no** se restauró el backup, **no** se reconstruyó imagen.
- `siemax3`: `AMSOC10`=**12.535**, `AMSOC30`=**87.981**, `SocPagAni` de 0 a 2030 (hay años inválidos 0).
- Snapshot del respaldo: `siemax20260525.bak` → **2026-05-25**.
- Backend LOCAL 8080: v2 operativo. Muestras: `00205`=73, `00034`=32, `04116`=5, `07656`=6, `00769`=16; latencia ~47–85 ms/código.

---

## 3. Conexiones efectivas y restricciones

| Rol | Conexión mostrada (sin credenciales) |
|---|---|
| Fuente de cuotas | `http://localhost:8080/servicio-eventos/api` (SIE LOCAL, solo lectura) |
| Fuente de padrón complementaria | `AMSOC10` SIE LOCAL (solo `SELECT`) |
| Destino | `postgresql://localhost:5432/local_bd_afiliaciones` (solo lectura en PREVIEW) |
| API institucional | `secure2.iimp.org:8443` — solo padrón, no cuotas |

Salvaguardas del runner:
- Aborta si el destino no es `localhost/local_bd_afiliaciones`.
- No escribe en la base: manifiesto, cobertura y checkpoint son **archivos locales**.
- No expone credenciales.

Detalle en `reports/sie-quotas-full-migration-03/connectivity.txt`.

---

## 4. Universo institucional completo

| Universo | Valor |
|---|---:|
| Códigos en `AMSOC10` (SIE SQL) | **12.535** |
| Códigos en la API (`/ventas/asociados/lista`) | 11.756 |
| Códigos en `sie_associate_records` | 11.827 |
| Unión API ∪ registros (procesada por el PREVIEW) | **11.827** |
| Códigos solo en registros (no API) | 71 |
| Códigos SIE-only (en `AMSOC10`, sin registro local) | **778** |
| — SIE-only con cuotas | 56 (646 obligaciones) |
| — SIE-only sin cuotas | 722 |

Distribución de los 778 SIE-only por `SocStatus`: **X 569, F 137, R 69, E 2, A 1**. Son códigos históricos/inactivos que el padrón de la API no devuelve; se dejan como `UNLINKED_ASSOCIATE` para reprocesar tras la vinculación. No se crean personas.

**Cobertura de obligaciones:** 87.237 recuperadas en los 11.827 códigos procesados + 646 en SIE-only = **87.883** observadas, frente a 87.981 filas de `AMSOC30`. La diferencia (~98) corresponde a los 7 códigos con año inválido, errores de normalización y códigos no consultados por error.

---

## 5. Validación dirigida

### 5.1 586 códigos multi-código sin cuota local

| Estado v2 | Códigos |
|---|---:|
| `HAS_QUOTAS` | **280** |
| `NO_QUOTAS` | **299** |
| `ERROR` | 7 |

Los 299 `NO_QUOTAS` corresponden en su mayoría al outlier de 299 códigos `U` (persona 9207). **280 códigos sí tienen obligaciones** y ahora están incluidos en el manifiesto.

### 5.2 76 códigos adicionales sin cuota local

| Estado v2 | Códigos |
|---|---:|
| `HAS_QUOTAS` | **69** |
| `ERROR` | 7 |

### 5.3 247 cuotas sin código institucional

| Resultado | Filas |
|---|---:|
| Emparejadas y con `legacyKey` v2 verificado (`SAFE_REATTRIBUTION`) | **223** |
| Sin match en v2 (`REQUIRES_REVIEW`) | **24** |
| **Total** | **247** |

Las 223 filas tienen `SIE|OrgCod|SocCod|SocPagIte` resuelto por la consulta v2. Las 24 restantes no tienen correspondencia en el snapshot 2026-05-25 (probable diferencia de snapshot o código posterior) y no se fuerzan.

---

## 6. Metodología del PREVIEW

Reutilización de los componentes de la fase 02: `QuotaCodeUniverseService`, `QuotaSieClient`, `QuotaNormalizer`, `QuotaFinancialPlanner`, `QuotaFinancialIngestionService`, `QuotaIdentityResolver` (vía normalizador), `PrismaQuotaRepository` (comparación en memoria) y la lógica de `listFinancialByCode` (incluye filas sin código del titular).

- **Lotes**: 200 códigos; **concurrencia**: 5; reintentos/backoff/circuito de `QuotaSieClient`.
- **Checkpoint local** `preview-checkpoint.json` con `nextIndex`, acumuladores y cobertura; **reanudación** con `--resume`.
- **Sin escrituras**: el manifiesto se escribe en archivos; no se crean corridas ni checkpoints en PostgreSQL.
- **V1/V2**: match por `legacyKey`, luego `fallbackSourceKey`, luego identidad natural; `allowHistoricalInsert` solo en el plan (no en la base).
- **Antiduplicado**: protección por código/proveedor; filas sin código del titular se emparejan por `sourceKey`; colisiones de inscripción se detectan como `POTENTIAL_DUPLICATE`.

Corrida: 11.827 códigos en ~2 min; ventana `2026-12-07T01:00:58Z`–`2026-12-07T01:03:17Z`.

---

## 7. Manifiesto unificado

`reports/sie-quotas-full-migration-03/manifest-summary.json` y `preview-manifest.jsonl`.

| Categoría | Operaciones | Códigos distintos |
|---|---:|---:|
| `MATCH` | 387 | — |
| `ENRICH_REQUIRED` | **81.856** | 10.929 |
| `INSERT_REQUIRED` | **2.925** | 313 |
| `UPDATE_REQUIRED` | 0 | 0 |
| `IDENTITY_REPAIR_REQUIRED` | **1.541** | 270 |
| `SAFE_REATTRIBUTION` | **223** | 42 |
| `POTENTIAL_DUPLICATE` | **305** | 284 |
| `FINANCIAL_CONFLICT` | 0 | 0 |
| `UNLINKED_ASSOCIATE` | 6 | 6 |
| `AMBIGUOUS_IDENTITY` | 0 | 0 |
| `SOURCE_ERROR` | **77** | 77 |
| `REQUIRES_REVIEW` | **7.423** | 5.829 |
| **Total no-MATCH** | **94.356** | — |

Motivos: `V1_TO_V2_ENRICH` 81.841 + `FINANCIAL_DATA_PENDING` 15; `MISSING_IN_TARGET` 2.925; `CROSS_CODE_LABEL` 1.541; `NULL_CODE_MATCHED` 223; `MULTIPLE_INCOMING_MATCH_SAME_ROW` 37 + `CROSS_CODE_ENROLLMENT` 268; `MISSING_IN_SOURCE_SNAPSHOT` 7.423; `NOT_FOUND` 70 + `NORMALIZATION_FAILED` 7.

**Consistencia:** las obligaciones v2 recuperadas (87.237) coinciden exactamente con la suma de categorías por obligación: 387 + 2.925 + 81.856 + 1.541 + 223 + 305 = **87.237**. `REQUIRES_REVIEW` son filas **locales** ausentes en la fuente; `SOURCE_ERROR`/`UNLINKED` son códigos.

---

## 8. Reconciliación con manifiestos previos

Los conteos nuevos son un manifiesto **por obligación** sobre una foto distinta; **no se suman** con los planes previos.

| Tema | Plan previo | PREVIEW 03 | Lectura |
|---|---:|---:|---|
| Reetiquetación | 1.242 (1.227 pendientes) | **1.541** `IDENTITY_REPAIR_REQUIRED` | Detección global (todos los códigos), no solo el piloto. |
| Importación histórica | 2.804 (2.772 pendientes) | **2.925** `INSERT_REQUIRED` | Incluye obligaciones de otros códigos y del snapshot. |
| 247 sin código | 247 `SAFE_REATTRIBUTION` | **223** safe + **24** review | 24 sin match v2 en el snapshot. |
| Colisiones de inscripción | 579 potenciales | **305** `POTENTIAL_DUPLICATE` | Detección más estricta (colisión concreta). |
| Snapshot | 157 sin verificar | **7.423** `REQUIRES_REVIEW` | La fuente es 2026-05-25; el espejo local llega a 2026-12. |
| Conflictos de identidad | 4 | 0 `AMBIGUOUS` + 6 `UNLINKED` | Los registros locales ya no tienen `CONFLICT`; 6 códigos sin persona. |

---

## 9. Conciliación financiera

Fuente: `financial-reconciliation.json` (SIE v2) y `financial-summary.json` (local). Importes con 4 decimales; **PEN y USD separados**; los `NULL` se cuentan como **desconocidos**, no como cero.

### 9.1 SIE v2 (obligaciones recuperadas)

| Moneda | Obligaciones | Importe original | Abonado | Saldo |
|---|---:|---:|---:|---:|
| USD | 21.855 | 1.029.076,3600 | 792.986,3600 | 236.090,0000 |
| PEN (incl. 5 filas con moneda original `S/.` no normalizada) | 65.382 | 6.560.279,0000 | 4.007.325,5000 | 1.869.335,0000 (1 saldo desconocido) |

### 9.2 Por categoría (resumen)

| Categoría | USD (orig./pagado/saldo) | PEN (orig./pagado/saldo) |
|---|---|---|
| `ENRICH_REQUIRED` | 20.027 · 941.386,36 / 739.046,36 / 202.340,00 | 61.829 · 6.049.551,50 / 3.711.295,50 / 1.710.222,50 |
| `MATCH` | 316 · 12.850,00 / 12.850,00 / 0,00 | 71 · 1.337,50 / 750,00 / 587,50 |
| `INSERT_REQUIRED` | 1.508 · 74.640,00 / 40.890,00 / 33.750,00 | 1.417 · 195.757,50 / 79.807,50 / 102.050,00 |
| `IDENTITY_REPAIR_REQUIRED` | 2 · 100,00 / 100,00 / 0,00 | 1.539 · 227.987,50 / 151.862,50 / 50.475,00 |
| `SAFE_REATTRIBUTION` | — | 223 · 12.850,00 / 6.850,00 / 6.000,00 |
| `POTENTIAL_DUPLICATE` | 2 · 100,00 / 100,00 / 0,00 | 303 · 72.795,00 / 56.760,00 / 0,00 |
| `REQUIRES_REVIEW` (locales sin fuente) | 4 filas · original 200,00; pagado/saldo **desconocidos** | 7.419 · original 597.137,50; pagado/saldo **desconocidos** |

### 9.3 Local (Afiliaciones)

| Métrica | Valor |
|---|---:|
| Filas | 90.027 (v1 89.625; v2 402) |
| Importe v1 `S/` / `US$` | 6.681.981,50 / 952.956,36 |
| v2 original `S/` / `US$` | 1.337,50 / 12.850,00 |
| v2 abonado `S/` / `US$` | 750,00 / 12.850,00 |
| v2 saldo `S/` / `US$` | 587,50 / 0,00 |

### 9.4 Distribuciones

- **SIE v2 por año**: 2020: 4.796; 2021: 5.331; 2022: 5.204; 2023: 6.669; 2024: 6.983; 2025: 7.476; 2026: 2.137; 2027: 14; 2028-2030: 5.
- **SIE v2 por concepto**: CUOTA 81.727; INSCRIPCION 5.510.
- **SIE v2 por estado financiero**: PAGADA 44.231; DESCONOCIDA 22.403; PENDIENTE 20.602; PARCIAL 1.
- **Local por año**: 2026: 6.905; 2027: 1.058; 2025: 7.444; 2024: 6.947; 2023: 6.621.
- **Local por concepto**: CUOTA 84.591; INSCRIPCION 5.436.
- **Local por estado contable**: FACTURADO 37.983; PENDIENTE 52.044.

**As-of:** extracción `2026-12-07T01:00:58Z`–`2026-12-07T01:03:17Z`; snapshot SIE **2026-05-25**.

---

## 10. Cobertura por código

| Estado | Códigos |
|---|---:|
| `HAS_QUOTAS` | 11.445 |
| `NO_QUOTAS` | 299 |
| `ERROR` | 77 |
| `SKIPPED` (unlinked) | 6 |
| **Total procesado** | **11.827** |

`SOURCE_ERROR` (77): **70 `NOT_FOUND`** (códigos de registros locales que no existen en el snapshot 2026-05-25, p. ej. 12545+) y **7 `NORMALIZATION_FAILED`** (año inválido 0; códigos 02520, 07305, 07337, 07455, 07627, 07630, 07869). No se consideran “sin cuotas”.

`REQUIRES_REVIEW` (7.423): 5.804 son de 2026-2027 (posteriores al snapshot); 1.619 son de 2010-2025 y requieren conciliación manual. No se elimina ninguna fila.

---

## 11. Estado de las 247 cuotas sin código

- **223 `SAFE_REATTRIBUTION`**: `SocCod` + `legacyKey` + `socPagIte` verificados por v2. Precondición para APPLY: reatribuir `institutional_code`/`soc_cod` y enriquecer con v2 (idempotente).
- **24 `REQUIRES_REVIEW`**: sin match en el snapshot. No se fuerza código ni `legacyKey`.
- Evidencia: `directed-247-verified.json`.

---

## 12. Compatibilidad V1/V2 y salvaguardas

- Una cuota V1 se reconoce por `fallbackSourceKey` y se **enriquece**; no se duplica con una clave V2.
- Una cuota V2 existente es idempotente (`MATCH`).
- Inserción histórica usa `legacyKey` único.
- Se preservan montos/pagos locales cuando SIE devuelve `NULL`.
- Se protege una cuota nativa (proveedor distinto de SIE).
- No se enriquece una fila etiquetada con otro código: se clasifica para reparación.
- Las 247 se pueden emparejar antes de la reatribución porque `listFinancialByCode` incluye filas sin código del titular.
- **No** se convirtieron las 89.625 filas V1 en masa; solo se planificó su enriquecimiento.

---

## 13. Plan de APPLY por fases y comandos

`reports/sie-quotas-full-migration-03/apply-plan.json`. **No ejecutado.**

| Fase | Operaciones | Alcance |
|---|---:|---|
| 1. Reparación de identidad + reatribución | 1.764 | 1.541 reparaciones + 223 reatribuciones |
| 2. Importación histórica | 2.925 | inserciones con `legacyKey` |
| 3. Enriquecimiento financiero | 81.856 | V1→V2 |
| 4. Revisión | 7.811 | 305 duplicados + 7.423 revisiones + 77 errores + 6 unlinked |
| Ya conciliado | 387 | MATCH |

**Alcance por año (para el APPLY):**

| Año | ENRICH | INSERT | IDENTITY_REPAIR | SAFE | POTENTIAL_DUP | REQUIRES_REVIEW |
|---|---:|---:|---:|---:|---:|---:|
| **≤2025** | **79.848** | **2.905** | **1.441** | **205** | 298 | 1.619 |
| **2026-2027** | 2.008 | 20 | 100 | 18 | 7 | 5.804 |

El subconjunto **≤2025** (84.399 operaciones seguras: 79.848 + 2.905 + 1.441 + 205) es apto para APPLY contra el snapshot actual. El subconjunto **2026-2027** debe esperar una fuente actualizada.

### Comandos PREVIEW (solo lectura)

```powershell
npx tsx scripts/sie-quotas-full-migration-03-preview.ts --api=local --batch-size=200 --concurrency=5
# reanudar: agregar --resume
npx tsx scripts/sie-quotas-full-migration-03-analyze.ts
npx tsx scripts/sie-quotas-full-migration-03-sie-only.ts
```

### APPLY futuro (NO ejecutado; requiere autorización)

```text
POST /api/afiliaciones/quotas/financial/backfill/execute
body: {
  "limit": 200, "offset": 0,
  "codes": ["00004", "00006", "..."],          // opcional; si se omite, usa el padrón
  "allowHistoricalInsert": true,
  "actorUserId": <id>, "correlationId": "<id>",
  "resumeRunId": <opcional>
}
```

Precondiciones: flags `QUOTA_FINANCIAL_V2_ENABLED` y `QUOTA_FINANCIAL_BACKFILL_ENABLED` en LOCAL, permiso `sync:quotas`, respaldo de `associate_quotas`, y ejecutar por lotes con `resumeRunId`. Orden recomendado: (1) reparación/reatribución; (2) importación; (3) enriquecimiento; (4) conciliación; (5) revisión.

---

## 14. Bloqueantes y riesgos

1. **Fuente desactualizada:** el SIE LOCAL es un respaldo **2026-05-25**; el espejo local llega a 2026-12. **7.423** locales no existen en la fuente (5.804 de 2026-2027). No bloquea el subconjunto ≤2025, sí el 2026-2027.
2. **70 códigos `NOT_FOUND`** en el snapshot (códigos de registros locales posteriores); requieren refresco.
3. **7 códigos con año inválido (0)**; revisar en origen.
4. **24/247** sin match v2; revisión manual.
5. **778 códigos SIE-only** sin vínculo local (56 con 646 cuotas); no se crean personas; quedan para una fase de vinculación.
6. **305 `POTENTIAL_DUPLICATE`** y **1.541 `IDENTITY_REPAIR_REQUIRED`** requieren confirmación/reaplicación controlada.
7. La **API institucional QA** no sirve para cuotas; no se usó para conclusiones.

---

## 15. Recomendación para la siguiente fase

1. **Autorizar el APPLY del subconjunto histórico ≤2025** (84.399 operaciones seguras) por lotes, con checkpoint, idempotencia y conciliación, empezando por reparación/reatribución y luego importación/enriquecimiento.
2. **Actualizar la fuente SIE** a un corte ≥2026-12-03 (o al momento del APPLY) antes de procesar 2026-2027 y los 70 `NOT_FOUND`.
3. Resolver manualmente los **24/247**, los **7 años inválidos**, los **305 duplicados** y los **1.619 locales ≤2025 sin fuente**.
4. Planificar la vinculación de los **778 códigos SIE-only** (56 con cuotas) sin crear personas automáticamente.
5. Repetir el PREVIEW y la conciliación tras el refresco; no aplicar el 2026-2027 con la foto actual.

---

## Dictamen final

**`FULL-MIGRATION-03-READY-FOR-APPLY`** — con **alcance histórico (≤2025)**.

El PREVIEW masivo se completó sobre el universo enlazado (11.827 códigos) más los 778 códigos SIE-only, y la totalidad de operaciones quedó clasificada (94.356 operaciones no-MATCH + 387 MATCH). El subconjunto histórico ≤2025 está listo para APPLY en LOCAL (84.399 operaciones seguras), con idempotencia, checkpoint y conciliación. **No se declara APPLY total** porque el subconjunto 2026-2027 y 7.423 obligaciones locales dependen de una fuente SIE actualizada; esos casos quedan explícitamente en revisión. **No se ejecutó APPLY.**

**Se solicita autorización expresa para ejecutar el APPLY en LOCAL del subconjunto histórico ≤2025**, en el orden y con las salvaguardas descritas.
