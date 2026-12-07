# SIE-QUOTAS-FULL-MIGRATION-02 — Corrección de cobertura e identidad de cuotas

| | |
|---|---|
| Fecha | 2026-12-07 |
| Fase | Implementación LOCAL (corrección de código y pruebas aisladas) |
| Base | `docs/migration/SIE-QUOTAS-FULL-MIGRATION-01-REPORT.md` |
| Dictamen anterior | `FULL-MIGRATION-01-PARTIAL` |
| APPLY | **No ejecutado** |
| Dictamen | **`FULL-MIGRATION-02-PARTIAL`** |

> Restricciones respetadas: sin APPLY, sin escrituras de datos, sin cambios de esquema, sin cambios de flags, sin modificar personas/códigos/tarifas/pagos, sin SQL Server, sin QA/PRODUCCIÓN.

---

## 1. Diagnóstico actualizado

- El bloqueo principal de la Fase 01 queda **corregido en código**:
  1. El **universo** ya puede enumerarse **por código** (sin colapsar por documento) desde la API (`POST /ventas/asociados/lista`) o desde los registros de vinculación, preservando ceros a la izquierda como cadena.
  2. El **backfill** ya no parte solo de códigos que tienen cuotas locales: ahora usa el **padrón institucional** completo (códigos `LINKED` con persona) y admite un universo explícito de códigos.
  3. Se agregó **compatibilidad V1/V2** más estricta (guarda por código/proveedor, preservación de montos/pagos cuando SIE devuelve `NULL`).
  4. Se generó un **manifiesto PREVIEW** de las 247 cuotas sin `institutional_code`.
- El bloqueo de **conectividad** persiste: el stack SIE LOCAL (Docker → SQL Server 1435 + backend 8080) está detenido. El puerto 1433 es otra instancia y no se usó. Por eso no se pudo validar en vivo la situación real de los 586 códigos ni el `legacyKey` de las 247.
- **No se declara READY-FOR-PREVIEW** porque la validación del universo completo contra la fuente viva todavía no es posible en LOCAL (ver §12).

---

## 2. Archivos modificados

### Código (nuevo)

| Archivo | Cambio |
|---|---|
| `modules/afiliaciones/quotas/Models/QuotaCodeUniverse.ts` | Tipos de universo por código y clasificación (`LINKED/UNLINKED/MISSING_RECORD/SPECIAL_CODE/AMBIGUOUS_IDENTITY/INVALID_DOCUMENT`). |
| `modules/afiliaciones/quotas/Services/QuotaCodeUniverseService.ts` | Enumeración por código desde API (paginada) o registros; preserva ceros; resuelve `SocCod → personId`; identifica especiales/inválidos/ambiguos/no vinculados. |
| `scripts/sie-quotas-code-universe-preview.ts` | PREVIEW de solo lectura del universo y de los 586 códigos multi-código sin cuota. |
| `scripts/sie-quotas-247-reattribution-preview.ts` | Manifiesto PREVIEW de las 247 cuotas sin código. |

### Código (modificado)

| Archivo | Cambio |
|---|---|
| `modules/afiliaciones/quotas/Repositories/Interfaces/IQuotaUniverseRepository.ts` | `UniverseSieRecord.linkStatus`. |
| `modules/afiliaciones/quotas/Repositories/PrismaQuotaUniverseRepository.ts` | Selecciona `linkStatus`. |
| `modules/afiliaciones/quotas/Repositories/PrismaQuotaFinancialBackfillRepository.ts` | Candidatos desde `sie_associate_records` (todos los `LINKED` con persona) + opción `codes`. |
| `modules/afiliaciones/quotas/Services/QuotaFinancialBackfillService.ts` | `FinancialBackfillRequest.codes` propagado a `listCandidates`. |
| `modules/afiliaciones/quotas/Services/QuotaFinancialPlanner.ts` | Guarda por proveedor (protege nativas), guarda por código (no enriquece filas mal etiquetadas) y comparación tolerante a `NULL` (no pisa pagos/saldos conocidos). |
| `modules/afiliaciones/quotas/Repositories/PrismaQuotaRepository.ts` | `financialUpdateData` conserva montos/moneda/documento locales cuando SIE devuelve `NULL`; `listFinancialByCode` incluye las filas sin código del mismo titular para evitar insertar duplicados de las 247 antes de reatribuirlas. |

### Pruebas (nuevas)

| Archivo | Cobertura |
|---|---|
| `modules/afiliaciones/quotas/Tests/QuotaCodeUniverseService.test.ts` | Escenarios 1, 2, 3, 4, 8, 11, 12, 13, 14, 19, 20 y códigos especiales/inválidos. |
| `modules/afiliaciones/quotas/Tests/QuotaFinancialCompatibility.test.ts` | Escenarios 3, 4, 5, 6, 7, 9, 10, 12, 13, 14, 16, 17, 18. |

**Sin cambios:** `prisma/schema.prisma`, migraciones, flags, `.env*`, personas, códigos, tarifas, pagos.

---

## 3. Componentes reutilizados

- `AssociatesApiClient.listAssociates` (padrón paginado) y `getFinancialQuotaStateBySocCod` (v2 por código).
- `QuotaSieClient` (reintentos, backoff, circuito, clasificación de errores).
- `QuotaNormalizer.normalizeFinancial` y `QuotaIdentityResolver.resolveLegacyKey`.
- `QuotaFinancialPlanner` / `QuotaFinancialIngestionService` (MATCH/ENRICH/INSERT/CONFLICT).
- `QuotaFinancialBackfillService` (preview/execute con checkpoint) y `quota_financial_backfill_runs`.
- `PrismaQuotaRepository` (upsert, lock `FOR UPDATE`, auditoría).
- `sie_associate_records` como fuente de vinculación `SocCod → personId`.
- `QuotaFinancialReconciliationService` (conciliación posterior).

No se creó tabla paralela de cuotas.

---

## 4. Universo anterior vs nuevo universo de códigos

| Universo | Mecanismo | Valor |
|---|---|---:|
| Anterior del sync (Fase 01) | `QuotaUniverseService` colapsa por documento | **11.235** personas/documento |
| Anterior del backfill | `distinct institutional_code` en `associate_quotas` | **11.159** códigos |
| **Nuevo universo por código (registros)** | `QuotaCodeUniverseService.resolveFromRecords` | **11.827** códigos |
| **Nuevo universo backfill** | `sie_associate_records` con `LINKED` + persona | **11.821** códigos |

Composición del nuevo universo: **11.821 LINKED**, **6 UNLINKED**, 0 `MISSING_RECORD`, 0 `SPECIAL_CODE`, 0 `AMBIGUOUS_IDENTITY`, 0 `INVALID_DOCUMENT`.

Los 6 códigos no vinculados: `03139`, `03220`, `05518`, `05918`, `07167`, `07281` (quedan en manifiesto; no se crean personas).

---

## 5. Diferencias de cobertura

| Diferencia | Valor |
|---|---:|
| Códigos nuevos alcanzables por el backfill | **+662** (11.821 − 11.159) |
| De ellos, multi-código sin cuota local | **586** |
| Otros códigos vinculados sin cuota local | 76 |
| Códigos que el sync anterior no consultaba (colapso por documento) | ~592 (11.827 − 11.235) |
| Filas sin código reincorporadas al alcance | **247** |

El backfill ahora puede procesar un **asociado sin cuotas locales**: se verificó con el código `00769` (personId 5913), que no tiene cuota local y sí se resuelve como candidato.

---

## 6. Estado de los 586 códigos identificados

- Los 586 pertenecen a personas multi-código y **no tienen ninguna cuota local**.
- En los registros de vinculación, los 586 están **`LINKED`** con persona y documento válidos (0 unlinked dentro de este subconjunto).
- **No se asume que tengan obligaciones pendientes.** Su situación real de cuotas requiere `GET .../v2/.../estado` por `SocCod`, lo cual **no se pudo ejecutar** porque la API LOCAL (8080) está detenida.
- Estado: **pendiente de consulta viva**. El mecanismo para consultarlos ya está implementado y probado con fixtures.

---

## 7. Clasificación de las 247 cuotas sin código institucional

Manifiesto: `reports/sie-quotas-full-migration-02/247-reattribution-preview.json`. **Solo lectura; no se ejecutó ninguna reatribución.**

| Clasificación | Filas | Personas |
|---|---:|---:|
| `SAFE_REATTRIBUTION` | **247** | **42** |
| `NATIVE_QUOTA_PROTECTED` | 0 | 0 |
| `ALREADY_CORRECT` | 0 | 0 |
| `AMBIGUOUS_IDENTITY` | 0 | 0 |
| `POTENTIAL_DUPLICATE` | 0 | 0 |
| `REQUIRES_REVIEW` | 0 | 0 |

Evidencia por fila: `sourceKey`, año, concepto, número de cuota, importe, moneda, período, comprobantes, `personId`, código único vinculado y coincidencia de hash de documento.

Criterio aplicado:
- Todas las personas tienen **exactamente un código `LINKED`** (no hay un código histórico alternativo que pueda ser el origen).
- El hash del documento de la cuota coincide con el documento de la persona.
- **No existe** otra fila ya codificada con el mismo `person + concept + year + quotaNumber` (0 duplicados).
- `institutional_code`/`soc_cod` propuesto = único código vinculado.
- **`legacy_key` queda `PENDING_V2`**: se asignará al consultar v2 por `SocCod` (requiere API LOCAL). No se inventa `socPagIte`.

Estas 247 filas siguen sin `legacy_key` y no son visibles para `listFinancialByCode(code)` hasta que se ejecute la reatribución (APPLY futuro). Por eso el orden seguro es: reatribuir código → consultar v2 → enriquecer/`legacyKey`.

---

## 8. Manifiesto de operaciones seguras y excepciones

| Categoría | Cantidad | Acción |
|---|---:|---|
| `SAFE_REATTRIBUTION` (247) | 247 | Reatribuir `institutional_code`/`soc_cod` en APPLY futuro autorizado; `legacy_key` vía v2. |
| `ALREADY_SYNCED` (v2) | 402 | Sin cambio. |
| `INSERT_REQUIRED` (histórico pendiente) | 2.772 | Importar con `allowHistoricalInsert` en fase autorizada. |
| `IDENTITY_REPAIR_REQUIRED` | 1.227 | Reparación histórica previa (no mezclar con importación general). |
| `UNLINKED_ASSOCIATE` | 6 | Manifiesto; no crear personas. |
| `POTENTIAL_DUPLICATE` (inscripciones) | 579 | Revisión; usar `legacyKey` para distinguir. |
| `REQUIRES_REVIEW` (snapshot) | 157 | Refrescar foto SIE. |
| `AMBIGUOUS_IDENTITY` | 4 | Revisión manual (persona 12703). |
| `NATIVE_QUOTA_PROTECTED` | 0 | No hay cuotas nativas hoy; el guard ya las protege a futuro. |

No se ejecutó ninguna operación de este manifiesto.

---

## 9. Compatibilidad V1/V2

Garantías verificadas por pruebas:

1. **V1 existente no se duplica:** una cuota V1 se reconoce por `fallbackSourceKey` (identidad natural persona+año+concepto+número) y se **enriquece**, no se inserta una V2 nueva.
2. **V2 existente es idempotente:** segunda ejecución = `MATCH`.
3. **Inserción histórica** usa `legacyKey` (`SIE|OrgCod|SocCod|SocPagIte`) como `sourceKey` para no colisionar.
4. **Inscripciones de códigos distintos** no colisionan: cada una usa su `legacyKey`.
5. **Protección de cuotas nativas:** si el proveedor local no es `SIE`, la fila queda en `IDENTITY_CONFLICT` y no se reescribe.
6. **No se reescribe una fila etiquetada con otro código:** se clasifica `IDENTITY_CONFLICT` (requiere reparación explícita, no enriquecimiento ciego).
7. **Preservación de pagos/saldos:** si SIE devuelve `NULL` (desconocido), no se compara como diferencia ni se sobrescribe el valor local conocido.
8. **Sin conversión indiscriminada:** solo se asigna `legacyKey` a filas efectivamente emparejadas; las 89.625 V1 restantes no se convierten en masa.
9. **Antiduplicado de las 247:** `listFinancialByCode` ahora incluye las filas sin código del mismo titular, de modo que una obligación de las 247 se empareja por `fallbackSourceKey` y se enriquece en lugar de insertarse dos veces, incluso antes de la reatribución formal.

---

## 10. Resultados de pruebas automatizadas

| Validación | Resultado |
|---|---|
| Módulo de cuotas (`npx vitest run modules/afiliaciones/quotas`) | **34 archivos / 239 pruebas OK** |
| Suites nuevas dirigidas | Incluidas en las 239 |
| `npm run typecheck` | **OK** |
| `npx eslint` (archivos modificados) | **Sin hallazgos** |
| APPLY | No ejecutado |

Evidencia: `reports/sie-quotas-full-migration-02/tests-quota-module.txt`, `typecheck.txt`, `lint.txt`.

### Mapa de los 20 escenarios obligatorios

| # | Escenario | Dónde se valida |
|---:|---|---|
| 1 | Un único SocCod | `QuotaCodeUniverseService` "1." |
| 2 | Múltiples códigos históricos | "2." (3 códigos, sin colapso) |
| 3 | Asociado sin cuotas locales | "3." + sonda `00769` + backfill "3/14" |
| 4 | Cuotas V1 previas | `QuotaFinancialCompatibility` "4." |
| 5 | Cuota V2 existente | "5/16." |
| 6 | Cuota histórica faltante | "6." |
| 7 | Cuota sin código | "7." |
| 8 | Ceros a la izquierda | Universe "4." |
| 9 | Cuota nativa | Compat "9." |
| 10 | Pagos locales | Compat "10." (`NULL` no borra) |
| 11 | Código sin vinculación | Universe "11." |
| 12 | Identidad ambigua | Universe "12." + Compat "12." |
| 13 | Historial vacío | Universe "13." + Compat "13." |
| 14 | Timeout/error API | Universe "14." + Compat "14/14b" |
| 15 | Interrupción/reanudación | `QuotaFinancialBackfillService` "reanuda desde checkpoint" |
| 16 | Segunda ejecución idempotente | Compat "5/16." |
| 17 | Diferencias de importe/moneda | Compat "17." |
| 18 | Colisión de inscripciones | Compat "18." |
| 19 | Respuesta paginada/incompleta | Universe "19." y "19b." |
| 20 | Sin conectividad SQL Server | Universe "20." + `connectivity.txt` |

---

## 11. Estado de conectividad con el SIE

| Fuente | Estado |
|---|---|
| PostgreSQL Afiliaciones | Disponible (solo `SELECT` para evidencia) |
| API SIE LOCAL `localhost:8080` | **No disponible** (backend detenido) |
| SQL Server SIE LOCAL `localhost:1435` (Docker) | **No disponible** (daemon Docker detenido) |
| SQL Server `1433` | Instancia nativa distinta; login `siemax3` rechazado; **no se usó** |
| API QA `secure2.iimp.org:8443` | Responde, pero **no se usó** (fase LOCAL) |

Hallazgo relevante: `dotenv/config` carga `.env`, cuyo `ASSOCIATES_API_BASE_URL` apunta a **QA**. Los scripts de esta fase cargan `.env` y luego `.env.local` con override para forzar **LOCAL**. La evidencia API obtenida accidentalmente contra QA fue **descartada**.

**¿La API v2 basta sin SQL Server?** Sí: `POST /ventas/asociados/lista` (padrón) + `GET .../v2/.../estado` (historial por código) permiten una foto completa. El acceso directo a SQL Server solo aporta reconteos de `AMSOC30`.

La validación con datos vivos queda **bloqueada** hasta levantar el stack SIE LOCAL. Levantar Docker/infraestructura está fuera del alcance autorizado.

---

## 12. Comandos reales para PREVIEW y APPLY

### PREVIEW (solo lectura; seguro)

```powershell
# Universo por código desde registros locales (disponible ahora)
npx tsx scripts/sie-quotas-code-universe-preview.ts --source=records

# Universo por código desde la API LOCAL (requiere backend 8080 arriba)
npx tsx scripts/sie-quotas-code-universe-preview.ts --source=api --page-size=500 --max-pages=100

# Manifiesto de las 247 cuotas sin código (solo lectura)
npx tsx scripts/sie-quotas-247-reattribution-preview.ts

# Backfill PREVIEW por código (no escribe; requiere flags LOCAL y permiso)
# POST /api/afiliaciones/quotas/financial/backfill/preview
# body: { "limit": 50, "offset": 0, "codes": ["00769"], "allowHistoricalInsert": true }
```

### APPLY (NO ejecutado; requiere autorización expresa)

```text
# Backfill APPLY por lotes (crea corrida y checkpoint en quota_financial_backfill_runs)
POST /api/afiliaciones/quotas/financial/backfill/execute
body: { "limit": 50, "offset": 0, "codes": [...], "allowHistoricalInsert": true,
        "actorUserId": <id>, "correlationId": "<id>", "resumeRunId": <opcional> }

# Sync v1 (no recomendado para histórico; mantiene compatibilidad)
npm run quotas:sync -- --execute --limit=50 --offset=0
```

Orden recomendado de APPLY futuro: (1) reparación histórica 1.227; (2) reatribución 247; (3) importación 2.772; (4) importación general por enumeración de códigos; (5) enriquecimiento v2; (6) conciliación.

---

## 13. Bloqueantes restantes

1. **Stack SIE LOCAL detenido** (Docker/1435/8080): impide validar en vivo el universo completo, los 586 y el `legacyKey` de las 247.
2. **586 códigos** con situación de cuotas no verificada (requiere v2 LOCAL).
3. **247 filas** con `legacy_key` pendiente de v2 (el código propuesto es seguro; el ítem no).
4. **1.227 reetiquetaciones + 2.772 importaciones** históricas: validadas en manifiesto, no ejecutadas.
5. **Sin marcador nativo** en el esquema (hoy 0 cuotas nativas; el guard por proveedor protege a futuro).
6. **6 códigos sin vinculación** y **4 conflictos/outlier**: revisión manual.

Ninguno de estos bloqueantes impide seguir corrigiendo/preparando; todos impiden declarar el universo **validado en vivo**.

---

## 14. Recomendación para la siguiente fase

1. **Infraestructura (fuera de este alcance):** levantar el stack SIE LOCAL (Docker → 1435 + 8080) y confirmar identidad del contenedor antes de usarlo. No usar 1433.
2. **Con API LOCAL arriba:** ejecutar el PREVIEW del universo por API y la consulta v2 de los 586 códigos (por lotes, con gap), clasificando `HAS_QUOTAS/NO_QUOTAS/NOT_FOUND/ERROR`.
3. **Verificar v2** el `legacy_key` de las 247 y actualizar el manifiesto a `READY`.
4. **Recién entonces** solicitar autorización de APPLY por fases, empezando por la reparación histórica y la reatribución de las 247, con checkpoint, idempotencia y conciliación.

---

## Dictamen final

**`FULL-MIGRATION-02-PARTIAL`**

Las correcciones de cobertura e identidad están **implementadas y probadas** en LOCAL (239 pruebas, typecheck y lint OK), pero **no se declara READY-FOR-PREVIEW** porque el stack SIE LOCAL está detenido: no es posible validar de manera segura el universo completo (especialmente los 586 códigos y el `legacyKey` de las 247) contra la fuente viva. No se ejecutó APPLY ni ninguna escritura. Se espera autorización expresa para la siguiente fase.
