# Plan incremental de implementación — Cuotas

| | |
|---|---|
| Fase | SIE-QUOTAS-MIGRATION-00 (preparación) |
| Estado | Documento de planificación; **no se implementó nada** |
| Regla | Cada fase requiere autorización expresa; no se avanza sin criterios de aceptación cumplidos |
| Fuente | `docs/SIE-QUOTAS-AUDIT-01.md`, `CUOTAS-01-CONTRACT.md`, `TARIFAS-MODEL-PROPOSAL.md`, `FINANCIAL-CONTRACT-PROPOSAL.md`, `RECONCILIATION-DESIGN.md`, `SOURCE-OF-TRUTH-MATRIX.md` |

## 1. Fases

### Fase 0 — Gobierno, respaldo y línea base

| Campo | Contenido |
|---|---|
| Objetivo | Un solo escritor, respaldo verificado y métricas base reproducibles |
| Alcance | Registrar el estado de GeneXus; confirmar SIE como generador; respaldo local; conteos/importes por moneda/año/estado; acta de fuente de verdad. **El apagado de GeneXus no es requisito para la implementación local de Tarifas**; sí lo es para el cutover de generación. |
| Dependencias | Ninguna |
| Archivos | Documentación; scripts de solo lectura (no versionados como productivos) |
| Cambios de datos | Ninguno |
| Riesgos | Reactivar GeneXus antes del cutover; generar en dos sistemas |
| Aceptación | Acta firmada; baseline reproducible; estado de GeneXus documentado (apagado exigible antes del cutover de generación, no antes de Tarifas) |
| Pruebas | Conteos y sumas por moneda; conciliación de snapshot |
| Condición para avanzar | Baseline aprobado y fuente de verdad confirmada |

### Fase 1 — Tarifas (recomendada como primera implementación)

| Campo | Contenido |
|---|---|
| Objetivo | Modelo nativo de tarifas con paridad 1:1 con `ABTSO10` |
| Alcance | `QuotaTariff`, `QuotaTariffRevision`, `QuotaTariffImportRun`; importación; UI de lista/edición; permisos; auditoría |
| Dependencias | Fase 0; decisión D1 (propiedad) y D2 (categoría/variante/moneda). **No requiere apagado de GeneXus.** |
| Archivos | `prisma/schema.prisma`, migración (solo tras autorización), `modules/afiliaciones/quotas`, `app/(workspace)/intranet/eventos/cuotas`, `modules/shared/Components` |
| Cambios de datos | Importar 29 configuraciones → 116 variantes → 109 tarifas (7 ausencias de colaborador); no sobrescribir; revisiones |
| Riesgos | Importes mal migrados; colisión por `membershipType`; moneda inválida |
| Aceptación | Paridad 1:1; colaborador diferenciado; historial; conciliación 0 diferencias; pruebas de borde |
| Pruebas | Año repetido, colaborador > activo, estudiante 0, moneda inválida, tarifa inexistente, tarifa futura, retiro lógico |
| Condición para avanzar | Tarifas aprobadas y conciliadas |

### Fase 2 — Contrato financiero y espejo

| Campo | Contenido |
|---|---|
| Objetivo | Representar saldo, abonado, documento, período y claves legacy |
| Alcance | Ampliar `CuotaEstadoResponse` (v2), `AssociateQuota`, sync y conciliación |
| Dependencias | Fase 1; autorización de cambio de contrato SIE; D3 (saldo/documento) |
| Archivos | SIE `dto/CuotaEstadoResponse.java`, `AsociadoService`, `Repository`; Afiliaciones `QuotaNormalizer`, `QuotaIngestionService`, `prisma/schema.prisma` |
| Cambios de datos | Backfill de cuotas; nuevas columnas; no recalcular saldos |
| Riesgos | Cambio de contrato; datos históricos inconsistentes; sync parcial |
| Aceptación | Conciliación por `SocCod+SocPagIte`; `FACTURADO≠PAGADO`; `PENDIENTE≠IMPAGO`; 0 diferencias no explicadas |
| Pruebas | Conciliación, faltantes, duplicados, monedas, reincorporados |
| Condición para avanzar | Contrato v2 aprobado y desplegado en local |

### Fase 3 — Elegibilidad, períodos y numeración

| Campo | Contenido |
|---|---|
| Objetivo | Motor de decisión equivalente al SIE |
| Alcance | `QuotaEligibilityService`, `QuotaPeriodService`, `QuotaNumberService`; reglas A/E, >3, anticipadas, reincorporación |
| Dependencias | Fases 1–2; D4 (código vigente), D5 (regla de importe/moneda) |
| Archivos | `modules/afiliaciones/quotas/Services`, tests |
| Cambios de datos | Ninguno |
| Riesgos | Divergencia de reglas; bloqueo de reincorporados |
| Aceptación | Matriz de decisión idéntica a SIE en casos de prueba; reincorporados resueltos |
| Pruebas | 0/1/2/3/4+ pendientes, anticipadas, sin historial, estados no elegibles, múltiples `SocCod` |
| Condición para avanzar | Paridad de decisión aprobada |

### Fase 4 — Generación individual nativa (sombra + flag)

| Campo | Contenido |
|---|---|
| Objetivo | Crear cuota en Afiliaciones con idempotencia y auditoría |
| Alcance | `QuotaGenerationRequest`, outbox, flag, comparación con SIE; **sin cutover** |
| Dependencias | Fase 3; autorización de escritura; D6 (idempotencia) |
| Archivos | `QuotaCreationService` (evolución), nuevas tablas, API, UI |
| Cambios de datos | Nuevas tablas; no reescribir históricos |
| Riesgos | Duplicado, divergencia, timeout incierto |
| Aceptación | Sombra 100 % igual; idempotencia por período/intención; rollback probado |
| Pruebas | §15 del informe (individuales) + reintentos con clave nueva |
| Condición para avanzar | Cutover individual aprobado |

### Fase 5 — Generación masiva

| Campo | Contenido |
|---|---|
| Objetivo | Lotes con vista previa, límites, reanudación y reporte |
| Alcance | Selección, filtros, lotes, errores por ítem, reanudación, auditoría |
| Dependencias | Fase 4 |
| Archivos | Nuevos servicios/endpoints; UI de Generación |
| Cambios de datos | Registros de corrida/ítems |
| Riesgos | Duplicados, saturación, fallos parciales |
| Aceptación | Lote de prueba revertido; conciliación; reanudación sin duplicar |
| Pruebas | §15 (masivas), recuperación, límites |
| Condición para avanzar | Lote controlado aprobado |

### Fase 6 — Generación automática

| Campo | Contenido |
|---|---|
| Objetivo | Reemplazar el proceso diario de SIE |
| Alcance | Scheduler, interruptor, lock, tope, reintentos, morosos |
| Dependencias | Fases 4–5; SIE deja de generar; GeneXus apagado |
| Archivos | Scheduler, servicios, tablas de corrida |
| Cambios de datos | Registros de corrida/outbox |
| Riesgos | Duplicación si coexisten; fallos silenciosos |
| Aceptación | Una corrida diaria equivalente; 0 duplicados; conciliación |
| Pruebas | §15 (automáticas), reinicio, concurrencia |
| Condición para avanzar | Cutover automático aprobado |

### Fase 7 — Facturación y pagos (decisión de alcance)

| Campo | Contenido |
|---|---|
| Objetivo | Decidir si Afiliaciones asume facturación/pagos o permanecen en SIE |
| Alcance | Estados, vouchers, documentos, saldos, anulaciones |
| Dependencias | Fases 2, 4–6; D7 (alcance) |
| Archivos | `payments`, `quotas`, integraciones |
| Cambios de datos | Histórico financiero |
| Riesgos | Inconsistencia contable |
| Aceptación | Conciliación y auditoría; documentos/pagos preservados |
| Pruebas | Pagos, anulaciones, parciales |
| Condición para avanzar | Decisión de negocio y pruebas |

### Fase 8 — Migración histórica y cierre

| Campo | Contenido |
|---|---|
| Objetivo | Consolidar historia y retirar la generación legacy |
| Alcance | Backfill, conciliación final, rollback, documentación |
| Dependencias | Todas |
| Cambios de datos | Cuotas históricas, saldos, documentos |
| Riesgos | Pérdida/duplicación |
| Aceptación | Conciliación 100 % explicada; rollback probado; pagos/documentos preservados |
| Pruebas | Reconciliación integral; rollback |
| Condición para avanzar | Cierre autorizado |

## 2. Matriz de decisiones pendientes

| ID | Decisión | Opciones | Recomendación | Bloquea | Responsable |
|---|---|---|---|---|---|
| D1 | Propiedad de Tarifas | Afiliaciones administra / solo replica SIE | Afiliaciones administra, con importación 1:1 | Fase 1 | Negocio + Arquitectura |
| D2 | Modelo de tarifa | Solo `membershipType` / categoría+variante+moneda | Categoría + variante + moneda | Fase 1 | Arquitectura |
| D3 | Contrato financiero | Mantener actual / ampliar con saldo/documento/período | Ampliar (v2) | Fase 2 | Negocio + SIE |
| D4 | Código vigente en reincorporación | Último `SocCod` / estado / manual | Último `SocCod` con historial de ambos | Fase 3 | Negocio |
| D5 | Importe/moneda nativos | Copiar última cuota / tarifa del año | Unificar con tarifa y moneda explícita | Fase 3 | Negocio |
| D6 | Idempotencia | Solo clave / clave + período | Clave + período/intención + `UNIQUE` | Fase 4 | Arquitectura |
| D7 | Alcance de facturación/pagos | Afiliaciones / SIE | Mantener en SIE hasta Fase 7 | Fase 7 | Negocio |
| D8 | Límite de anticipadas | Sin límite / N años / 3 pendientes | Definir límite y aprobación | Fase 3 | Negocio |
| D9 | Separación automática >3 | Sí / No / con aprobación | Mantener con auditoría | Fase 6 | Negocio |
| D10 | Numeración visible | `SocPagIte` / `numero` funcional | Mantener ambos; `SocPagIte` para conciliación | Fase 4 | Negocio |
| D11 | Tipo 5 / R | Ignorar / mapear / retirar | Documentar y mapear explícitamente | Fase 2 | Negocio |
| D12 | Moneda del proceso | Respetar última / normalizar `S/` | Respetar la moneda de la obligación | Fase 3 | Negocio |
| D13 | Permisos | Mantener `create:quotas` / separar `manage` y `reconcile` | Separar funciones | Fase 1 | Seguridad |
| D14 | Rollback | Restaurar todo / preservar obligaciones | Preservar pagos, documentos y obligaciones | Transversal | Negocio + Arquitectura |

## 3. Criterios de aceptación por fase

| Fase | Criterios medibles |
|---|---|
| 0 | Acta de fuente de verdad; baseline con conteos y sumas por moneda; estado de GeneXus documentado (su apagado se exige antes del cutover de generación, no para Tarifas local) |
| 1 | 29 configuraciones → 116 variantes → 109 tarifas; 0 diferencias no explicadas; colaborador diferenciado; historial de cambios; pruebas de borde en verde |
| 2 | Contrato v2 expone `SocCod`, `SocPagIte`, `ICu`, `ACt`, `Sdo`, período y documento; conciliación 0 diferencias no explicadas |
| 3 | Matriz de elegibilidad idéntica; reincorporados resueltos; sin bloqueo por múltiples códigos |
| 4 | Sombra 100 %; idempotencia por período; reintento con clave nueva no duplica; rollback probado |
| 5 | Lote de prueba revertido; reanudación sin duplicar; reporte de omitidos |
| 6 | Corrida diaria equivalente; 0 duplicados; lock y tope verificados; reinicio seguro |
| 7 | Facturación/pagos conciliados; documentos/pagos preservados; anulaciones correctas |
| 8 | Conciliación final 100 % explicada; rollback preserva obligaciones; documentación cerrada |

## 4. Orden recomendado

1. **Fase 0** (gobierno; el apagado de GeneXus puede esperar al cutover de generación).
2. **Fase 1** (Tarifas) — primera implementación recomendada; no requiere apagar GeneXus.
3. **Fase 2** (contrato financiero).
4. **Fase 3** (elegibilidad/períodos/numeración).
5. **Fase 4** (individual en sombra).
6. **Fase 5** (masiva).
7. **Fase 6** (automática).
8. **Fase 7** (facturación/pagos, si se aprueba).
9. **Fase 8** (histórico/cierre).

**Tarifas debe adelantarse** porque la generación depende de ella y es la de menor riesgo (no toca cuotas ni pagos).

## 5. Dictamen

**QUOTAS-MIGRATION-00-READY.**

- La preparación está completa: auditoría corregida, contrato funcional, modelo de Tarifas, contrato financiero, conciliación, fuentes de verdad, navegación, plan y criterios de aceptación.
- **Sí se puede avanzar con la implementación local de Tarifas**, con autorización expresa y sujeto a:
  1. aprobación de D1 (propiedad) y D2 (categoría/variante/moneda);
  2. aprobación del modelo Prisma y de la migración (no aplicar antes);
  3. importación 1:1 y conciliación de `ABTSO10`;
  4. **no** modificar generación, pagos, facturación ni estados en esa fase;
  5. mantener el entorno local y el modo solo lectura de las fuentes hasta la validación;
  6. **no** se requiere apagar GeneXus para Tarifas local; el apagado se exige antes del cutover de generación (Fase 6).
- El resto del módulo (**generación individual/masiva/automática nativa**) **no está listo** para implementarse: depende de D3–D6, del contrato financiero v2 y de la conciliación.
- No se apagó ningún servicio, no se aplicó ninguna migración, no se generó ninguna cuota, no se registró ningún pago y no se emitió ningún documento.

**Me detengo aquí. No inicio la fase de implementación sin autorización expresa.**
