# Migración Cuotas — SIE 2.0 → Afiliaciones

Índice de la fase **SIE-QUOTAS-MIGRATION-00** (preparación, sin implementación).

| | |
|---|---|
| Fecha | 2026-12-03 |
| Dictamen | **QUOTAS-MIGRATION-00-READY** |
| Implementación local de Tarifas | Autorizada, ejecutada y cerrada en **SIE-TARIFFS-01**; dictamen **LOCAL-VALIDATED** |
| Generación nativa de cuotas | **No iniciada**; requiere autorización expresa |
| Primer paso recomendado | **Tarifas** (local, sin tocar generación/pagos) |

## Documentos

| # | Entregable | Documento |
|---|---|---|
| 1 | Auditoría anterior corregida | [`../SIE-QUOTAS-AUDIT-01.md`](../SIE-QUOTAS-AUDIT-01.md) (incluye “Registro de correcciones”) |
| 2 | Contrato funcional CUOTAS-01 | [`CUOTAS-01-CONTRACT.md`](./CUOTAS-01-CONTRACT.md) |
| 3 | Propuesta del modelo de Tarifas | [`TARIFAS-MODEL-PROPOSAL.md`](./TARIFAS-MODEL-PROPOSAL.md) |
| 4 | Propuesta de ampliación financiera | [`FINANCIAL-CONTRACT-PROPOSAL.md`](./FINANCIAL-CONTRACT-PROPOSAL.md) |
| 5 | Matriz de fuentes de verdad | [`SOURCE-OF-TRUTH-MATRIX.md`](./SOURCE-OF-TRUTH-MATRIX.md) |
| 6 | Estrategia de conciliación | [`RECONCILIATION-DESIGN.md`](./RECONCILIATION-DESIGN.md) |
| 7 | Propuesta de navegación administrativa | [`ADMIN-NAVIGATION-PROPOSAL.md`](./ADMIN-NAVIGATION-PROPOSAL.md) |
| 8 | Plan incremental de implementación | [`IMPLEMENTATION-PLAN.md`](./IMPLEMENTATION-PLAN.md) |
| 9 | Matriz de decisiones pendientes | §2 de [`IMPLEMENTATION-PLAN.md`](./IMPLEMENTATION-PLAN.md) |
| 10 | Criterios de aceptación por fase | §3 de [`IMPLEMENTATION-PLAN.md`](./IMPLEMENTATION-PLAN.md) |

## Correcciones aplicadas a la auditoría

1. 46.157 cuotas sin servicio = **56,0 %** de 82.448 (no 53 %).
2. Las bases locales no son necesariamente el mismo snapshot.
3. Las diferencias de conteo no prueban pérdida ni duplicación.
4. Saldo pendiente ≠ estado de facturación.
5. Compartir año no implica duplicado.
6. Identidad con múltiples `SocCod` (346 personas) y bloqueo actual de Afiliaciones.
7. Generación masiva de **servicios** ≠ generación masiva de **cuotas**.
8. Inventario completo de vías de escritura (§7.5 de la auditoría).
9. Una clave nueva no debe crear otra obligación para la misma intención/período.

## Correcciones documentales adicionales (SIE-TARIFFS-01 §21)

Aplicadas a las propuestas de migración futura:

1. **`documentType` duplicado:** se separó `personDocumentType` (identidad de la persona) de `documentType` (código del documento de la cuota) en `FINANCIAL-CONTRACT-PROPOSAL.md`.
2. **`paidAmount` desconocido:** ahora es nullable, sin `@default(0)`; desconocido ≠ cero.
3. **`balanceAmount`:** ahora es nullable; no se aproxima.
4. **Clave legacy:** incluye `OrgCod` → `@@unique([provider, orgCode, socCod, socPagIte])`.
5. **`SocPagTip`:** es atributo de comparación, **no** parte de la PK real de `AMSOC30` (`OrgCod, SocCod, SocPagIte`). Corregido en `FINANCIAL-CONTRACT-PROPOSAL.md` y `RECONCILIATION-DESIGN.md`.
6. **Historial sin Cascade:** `QuotaTariffRevision` usa `onDelete: Restrict` en `TARIFAS-MODEL-PROPOSAL.md`.
7. **Datos inválidos:** se documentan códigos `INVALID_*`, `MISSING_*`, `COLLABORATOR_*`, `DUPLICATE_SOURCE_KEY`, `LOCAL_NOT_IN_SOURCE`; no se importan como operativos ni se corrigen solos.
8. **29 configuraciones ≠ 29 tarifas:** documentado 29 → 116 variantes → 109 tarifas → 7 ausencias de colaborador.
9. **Snapshot:** `SNAPSHOT_DIFFERENCE` exige evidencia (`asOf`, actividad, conteos); no es comodín para toda discrepancia.
10. **GeneXus:** su apagado **no** es requisito para la implementación local de Tarifas; se exige antes del cutover de generación. Corregido en `IMPLEMENTATION-PLAN.md` y `SOURCE-OF-TRUTH-MATRIX.md`.

## Resumen de decisiones bloqueantes

- **D1/D2:** propiedad y modelo de Tarifas (bloquea Fase 1).
- **D3:** ampliación del contrato financiero (bloquea Fase 2).
- **D4/D5:** código vigente en reincorporación y regla de importe/moneda (Fase 3).
- **D6:** idempotencia por período/intención (Fase 4).
- **D7:** alcance de facturación/pagos (Fase 7).
- **D8–D14:** anticipadas, separación, numeración, tipo 5/R, moneda, permisos y rollback.

## Reglas de esta fase

- Exclusivamente **LOCAL**.
- Solo lectura de bases de datos.
- Solo documentación; **sin** cambios de lógica productiva, migraciones, cuotas, pagos, documentos, estados, schedulers, QA/PROD, Terraform, commits ni push.
- Las reglas **PROPOSED** no se implementan sin aprobación.
- Las reglas **BUSINESS_DECISION_REQUIRED** no se asumen.

## Dictamen

**QUOTAS-MIGRATION-00-READY.**

**Sí se puede avanzar con la implementación local de Tarifas** una vez autorizada y aprobadas D1/D2, sin tocar generación, pagos ni facturación. De hecho, esa implementación ya fue autorizada, ejecutada y cerrada en **SIE-TARIFFS-01** con validación visual autenticada, pruebas reales contra PostgreSQL y build local (dictamen **SIE-TARIFFS-01-LOCAL-VALIDATED**).

La generación nativa (individual, masiva, automática) **no está lista** hasta cerrar D3–D6 y el contrato financiero v2. **No se inicia la generación nativa sin autorización expresa.**
