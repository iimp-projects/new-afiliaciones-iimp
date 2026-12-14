# SIE-DIRECTORY-INSTITUTIONAL-METRICS-01 — Indicadores institucionales del Directorio

- Objetivo: diferenciar claramente **personas únicas** de **códigos institucionales** en el Directorio de Asociados, sin repetir la migración de datos.
- Fecha: 2026-12-10.
- Alcance: implementación en LOCAL (sin APPLY, sin escrituras de datos).

---

## 1. Cambios implementados

1. **Barra de indicadores institucionales** (`AsociadosMetricsBar`) sobre el Directorio, con etiqueta "Padrón institucional", diferenciada de los resultados de filtros/búsqueda:
   - Personas asociadas (personas únicas).
   - Códigos institucionales.
   - Personas con múltiples códigos (reincorporaciones).
   - Códigos sin vinculación (excepciones).

2. **Cambio de etiqueta:** "asociados registrados" → "personas únicas" (`AsociadosFilterBar` y `AsociadosPagination`).

3. **Lista de códigos por persona** (`InstitutionalCodesList`) en la ficha (pestaña Resumen): muestra todos los códigos institucionales, diferenciando el vigente de los históricos.

4. **Consulta de excepciones** (`UnlinkedCodesDialog`): el indicador "Códigos sin vinculación" abre un diálogo de solo lectura con los códigos institucionales sin persona vinculada, sin permitir asignar identidades.

5. **Consultas dinámicas:** todos los indicadores se calculan con Prisma en cada carga (`getDirectoryInstitutionalMetrics`, `fetchUnlinkedInstitutionalCodesAction`); no hay constantes.

---

## 2. Explicación documental: 11.655 documentos únicos vs 11.650 personas vinculadas

- **11.655** documentos únicos SIE = identidades (TipoDocumento + NumDocumento) distintas en el universo.
- **11.650** personas únicas vinculadas a códigos SIE.
- **Diferencia = 5** = documentos únicos sin persona vinculada: los **6 códigos sin vinculación** (excepciones de tipo 0/A: `03139`, `03220`, `05518`, `05918`, `07167`, `07281`) corresponden a **5 documentos distintos** (dos códigos tipo `0` comparten documento). No son personas: son códigos pendientes de revisión de identidad.

La diferencia entre **personas** y **códigos** (11.650 personas ↔ 12.321 códigos) se explica por las 353 personas con múltiples códigos y los 6 códigos sin vinculación; la barra de indicadores expone exactamente esa distinción.

---

## 3. Incidencia independiente (registrada, no modificada)

**Exportación del Directorio → HTTP 504 (timeout).**

- Endpoint: `GET /api/afiliaciones/asociados/export`.
- Síntoma: 504 con el volumen completo (11.877 personas con todas sus relaciones).
- Clasificación: incidencia de rendimiento separada; **no** forma parte de esta implementación (el proceso de exportación no se modificó).
- Acción sugerida (fuera de alcance): paginación/asincronía en la exportación.

---

## 4. Validación (LOCAL)

- `typecheck` (`tsc --noEmit`): PASS.
- `lint` (`eslint . --quiet`): PASS.
- Suite completa: **3.081 passed, 10 skipped, 0 failed** (354 archivos).
- Suite de asociados (Directorio): 299 passed, 8 skipped.

---

## 5. Archivos modificados

| Archivo | Cambio |
|---|---|
| `modules/afiliaciones/asociados/Services/asociadosMetrics.ts` | (nuevo) métricas dinámicas del padrón. |
| `modules/afiliaciones/asociados/Components/AsociadosMetricsBar.tsx` | (nuevo) barra de indicadores. |
| `modules/afiliaciones/asociados/Components/InstitutionalCodesList.tsx` | (nuevo) lista de códigos vigentes/históricos. |
| `modules/afiliaciones/asociados/Components/UnlinkedCodesDialog.tsx` | (nuevo) consulta de excepciones sin vinculación. |
| `modules/afiliaciones/asociados/Actions/asociados.actions.ts` | + `fetchUnlinkedInstitutionalCodesAction`; + `sieAssociateRecords` en el include histórico. |
| `modules/afiliaciones/asociados/Views/AsociadosWorkspace.tsx.tsx` | integra barra de métricas + diálogo de excepciones. |
| `modules/afiliaciones/asociados/Views/AsociadoDetailContent.tsx` | + `InstitutionalCodesList` en Resumen. |
| `modules/afiliaciones/asociados/Components/AsociadosFilterBar.tsx` | etiqueta "personas únicas". |
| `modules/afiliaciones/asociados/Components/AsociadosPagination.tsx` | etiqueta "personas". |
| `app/(workspace)/intranet/asociados/page.tsx` | calcula métricas y las pasa al workspace. |
