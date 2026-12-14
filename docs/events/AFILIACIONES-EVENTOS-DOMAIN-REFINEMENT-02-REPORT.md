# AFILIACIONES-EVENTOS-DOMAIN-REFINEMENT-02 — Informe técnico

- **Ámbito:** LOCAL exclusivamente.
- **Sistema de referencia (solo lectura):** `C:\xampp\htdocs\inscripciones-perumin` (PERUMIN 38).
- **Sistema destino:** `C:\xampp\htdocs\afiliaciones-desarrollo`, rama `fix/directorio-contador`.
- **Fase previa:** `AFILIACIONES-EVENTOS-PERUMIN-PARITY-01` (supersedida).
- **Fecha:** 2026-12-12.
- **Dictamen:** **`LOCAL-PARTIAL`**.

---

## 1. Resumen ejecutivo

La fase 01 había creado un **dominio paralelo de eventos** (`EventEdition`, `EventRegistration`, `EventOrder`, `EventPayment`, `EventSieSync`, etc.) copiando conceptos de PERUMIN 38. Ese dominio duplicaba entidades ya existentes en Afiliaciones y mostraba en la interfaz términos ajenos: **Credencial, Modalidad, Tarifas CV/01/01, códigos técnicos, tarjetas de métricas y variables de entorno**.

En esta fase 02 se corrigió el alcance:

- Se retiró el dominio paralelo del **código activo** (modelos Prisma, servicios, APIs, mapper, outbox y fixtures).
- **Eventos → Inscripciones** y **Eventos → SIE** se reconstruyeron sobre el dominio real de Afiliaciones: `AssociateQuota` con `concept = INSCRIPCION`, el SIE real de cuotas (`QuotaSyncRun`/`QuotaSyncItem`), `Person`, categorías, comprobantes y monedas reales.
- Se eliminaron las 8 tarjetas de métricas, las columnas Credencial/Modalidad/Tarifa, los códigos técnicos como información principal y el mensaje con variables de entorno.
- Se agregó navegación contextual **Eventos > Inscripciones / SIE** en lugar de “Dashboard > Resumen”.
- Se preservó el SIE de asociados, cuotas, membresías, carnet y migraciones existentes.

La base LOCAL contiene datos reales: **5,507 inscripciones** (`INSCRIPCION`), **87,918 cuotas** (`CUOTA`), **10 corridas SIE exitosas** y **11,826 ítems sincronizados**. Las nuevas pantallas consumen esos datos reales mediante los endpoints existentes de cuotas.

---

## 2. Conceptos incorrectamente heredados de PERUMIN 38

| Concepto heredado | Ubicación fase 01 | Corrección fase 02 |
|---|---|---|
| `Credencial` / `Credencial general` | Vista, detalle, filtros, mapper SIE | Eliminado de la interfaz; no existe en el dominio real |
| `Modalidad` (Convencionistas / EXTEMIN) | Tabla y filtros | Eliminado; reemplazado por Año/Período real |
| `Tarifas` y `CV / 01 / 01` | Tabla SIE, mapper, fixture | Eliminado; no se envían códigos inventados |
| `Categorías de acreditación` | Modelo `EventCredentialCategory` | Eliminado del código activo |
| `TipEvCod`, `EvenCod`, `TipoFicha` | Config/mapper SIE | Eliminados; no aplican al SIE real de cuotas |
| Códigos técnicos de error en tabla | Tabla SIE | Reemplazados por estado institucional comprensible; detalle en modal |
| 8 tarjetas de métricas | Cabecera SIE | Eliminadas; estados en tabla y filtros |
| Mensaje `EVENT_SIE_ENABLED=true...` | Banner SIE | Reemplazado por mensaje institucional |
| Dominio `event_*` paralelo | Prisma, servicios, APIs, tests | Retirado del código activo |
| Fixtures de participantes/montos ficticios | Script `events-local-fixtures.ts` | Eliminado; no forma parte de la lógica |

Las referencias restantes a estos términos viven únicamente en:
- el informe histórico de la fase 01 (marcado como supersedido),
- las tablas físicas `event_*` en LOCAL (huérfanas, no usadas). La migración de fase 01 se retiró del repositorio para no crear entidades innecesarias en entornos nuevos; no se ejecutó un drop local,
- documentación de esta fase que explica la corrección.

---

## 3. Dominio real identificado en Afiliaciones

| Entidad / concepto real | Evidencia | Uso en la corrección |
|---|---|---|
| `AssociateQuota` | `prisma/schema.prisma`; 5,507 `INSCRIPCION` y 87,918 `CUOTA` en LOCAL | Base de Inscripciones y SIE |
| `QuotaConcept.INSCRIPCION` | Enum Prisma | Filtro fijo del módulo |
| `Person` / código institucional | Relación de `AssociateQuota` | Participante y documento |
| Categoría de membresía | `membershipType` / `SieAssociateRecord.sourceType` | Columna y filtro real |
| Moneda | `currency`, `currencyNormalized`, `originalCurrency` | Importes sin sumar monedas distintas |
| Estado contable | `accountingStatus` (`FACTURADO`, `PENDIENTE`, `EN_VOUCHER`) | Columna y filtro |
| Estado financiero | `financialStatus` (`PAGADA`, `PARCIAL`, `PENDIENTE`, `EXONERADA`, `ANULADA`, `DESCONOCIDA`) | Columna y detalle |
| Período | `year`, `periodStart`, `periodEnd`, `quotaNumber` | Dimensión real que reemplaza “Evento” |
| Comprobante | `receiptSerie`, `receiptNumber` | Columna real |
| Pago manual / voucher | `ManualVoucherRequest`, `voucherNumber`, `ManualPaymentCoverage` | Acciones existentes del drawer de cuotas |
| SIE de cuotas | `QuotaSyncRun`, `QuotaSyncItem`, `lastSeenAt`, `isPresentInLastSuccessfulSync` | Estado y última sincronización |
| Sincronización real | 10 corridas `SUCCEEDED`, 1 `PARTIAL`; 11,826 ítems `SUCCEEDED`, 233 `NOT_FOUND`, 7 `FAILED`, 1 `NO_DATA` | Datos reales de la vista SIE |

**No existe una entidad de “evento” multi-evento en Afiliaciones.** La identificación real de una inscripción es **Año / Período** con concepto `INSCRIPCION`. No se inventó una entidad de evento para reproducir la columna de PERUMIN.

---

## 4. Evaluación de los modelos Prisma incorporados en la fase 01

| Modelo fase 01 | ¿Duplicaba el dominio real? | Decisión |
|---|---|---|
| `EventEdition` | Sí, no existe evento multi-evento real | Retirado del schema activo |
| `EventRegistrationMode` / `EventCredentialCategory` | Sí, conceptos PERUMIN | Retirados |
| `EventRegistration` / `EventRegistrationDocument` | Duplicaba inscripciones/cuotas reales | Retirados |
| `EventOrder` / `EventOrderLine` / `EventPayment` | Duplicaba pagos/cuotas/vouchers reales | Retirados |
| `EventSieSync` | Duplicaba `QuotaSyncRun`/`QuotaSyncItem` | Retirado |
| `EventSieTariffMapping` | Tarifas PERUMIN inexistentes | Retirado |
| Enums `Event*` | Sin equivalente real | Retirados |

**Tratamiento seguro:** se removieron del `prisma/schema.prisma` activo y se retiró la migración de fase 01 del repositorio. **No se ejecutó ninguna migración destructiva.** Las tablas físicas `event_*` permanecen en LOCAL (huérfanas, sin uso) y su eliminación debe aprobarse en una limpieza posterior (ver §11).

---

## 5. Comparación visual antes / después

| Elemento | Fase 01 (antes) | Fase 02 (después) |
|---|---|---|
| Breadcrumb superior | Dashboard > Resumen | **Eventos > Inscripciones / SIE** |
| Cabecera Inscripciones | “Participantes registrados...” + acciones | **Inscripciones** + descripción institucional + exportar |
| Filtros Inscripciones | Modalidad, credencial, tarifas, pago/SIE | Búsqueda, año, estado contable + avanzados reales (estado financiero, categoría, moneda) |
| Columnas Inscripciones | Credencial, Modalidad, Monto USD | Participante, Documento, Año/Período, Importe real, Estado contable/financiero, Pago, Comprobante, Última sync |
| Cabecera SIE | 8 tarjetas de métricas | Sin tarjetas; cabecera compacta |
| Mensaje SIE | Variables `EVENT_SIE_ENABLED...` | “La integración con el sistema institucional no se encuentra habilitada actualmente.” |
| Columnas SIE | Credencial, Tarifa, Error técnico | Participante, Documento, Año/Período, Concepto, Importe real, Estado de sincronización, Última sincronización |
| Acciones | Reenviar/conciliar/outbox propio | Ver detalle del asociado, detalle financiero, ver incidencia (drawer real) |
| Datos | Fixtures `event_*` | 5,507 inscripciones reales |

No se generaron capturas autenticadas porque no se dispuso de una sesión LOCAL autorizada y las reglas del proyecto prohíben generar sesiones artificiales. El build confirma que ambas rutas se generan correctamente.

---

## 6. Cambios frontend

### 6.1. Eventos → Inscripciones
- `app/(workspace)/intranet/eventos/inscripciones/page.tsx`
- `modules/events/Views/EventInscriptionsView.tsx`
- Consume `GET /api/afiliaciones/quotas/history?concept=INSCRIPCION` (endpoint existente).
- Exporta con `GET /api/afiliaciones/quotas/export.xlsx?type=history&concept=INSCRIPCION` (existente).
- Reutiliza `QuotasAssociateDrawer` y `QuotaFinancialDetailModal` para el detalle real.
- Permisos: `read:quotas`, `export:quotas`, `create:quotas` (acciones del drawer).

### 6.2. Eventos → SIE
- `app/(workspace)/intranet/eventos/sie/page.tsx`
- `modules/events/Views/EventSieView.tsx`
- Consume el mismo historial real de inscripciones, con opción **Todas (incluye ausentes)**.
- Estado de sincronización derivado de `isPresentInLastSuccessfulSync` y `financialStatus`.
- Sin tarjetas, sin tarifas, sin códigos técnicos en tabla.
- Mensaje institucional de disponibilidad calculado con la configuración real del SIE de asociados.
- Detalle mediante el drawer real de cuotas (sincronización, incidencias, comprobantes, voucher).
- No se expone “Sincronizar ahora” porque el dominio real no ofrece una acción UI segura de sincronización manual; el proceso existente se ejecuta por el motor/script de cuotas. Crear un botón habría sido una acción simulada.

### 6.3. Navegación y breadcrumbs
- `modules/security/Config/Navigation.ts`: Inscripciones/SIE usan `read:quotas`.
- `modules/layout/Components/Navbar/Navbar.tsx`: breadcrumbs contextuales para Eventos; el Panel Principal global no se modifica.
- El SIE de asociados se conserva como **SIE de asociados** en Administración.

### 6.4. Limpieza
- Eliminados `modules/events` de fase 01 (backend/UI/mapper/outbox/tests) y `app/api/afiliaciones/eventos/**`.
- Eliminado `scripts/events-local-fixtures.ts`.
- Eliminados los permisos `event-registrations`/`event-sync` del seed.
- Eliminado el bloque `EVENT_SIE_*` de `.env.example`.

---

## 7. Cambios backend

- **No se creó un backend paralelo.** Las pantallas usan los servicios/endpoints existentes de cuotas.
- Se eliminaron los endpoints `app/api/afiliaciones/eventos/**` y los servicios del dominio `event_*`.
- Se removieron los modelos Prisma `Event*` del schema activo.
- No se modificó el SIE de asociados, cuotas, membresías, carnet ni migraciones existentes.
- La migración de fase 01 se retiró del repositorio; no se ejecutó drop de las tablas locales.

---

## 8. Funcionalidades preservadas

- SIE real de cuotas: outbox/ingesta, idempotencia, auditoría, reintentos, conciliación, redacción y fail-closed existentes.
- `QuotaSyncRun`/`QuotaSyncItem`, `QuotasAssociateDrawer`, `QuotaFinancialDetailModal`, `QuotaExportService`.
- SIE de asociados (`/intranet/sie/inscripciones`) y su API.
- Cuotas, membresías, carnet virtual, migraciones y seeds.
- Dashboard principal global.

---

## 9. Pruebas ejecutadas

| Prueba | Comando | Resultado |
|---|---|---|
| Typecheck | `npm run typecheck` | ✅ |
| Lint | `npm run lint` | ✅ |
| Build | `npm run build` | ✅; rutas `/intranet/eventos/inscripciones` y `/intranet/eventos/sie` |
| Tests Eventos + Navegación | `npx vitest run modules/events/Tests modules/navigation/Tests/NavigationService.test.ts` | ✅ 17 tests |
| Tests de cuotas (dominio real) | `npx vitest run modules/afiliaciones/quotas/Tests` | ✅ 38 archivos, 240 tests |
| Suite completa | `npm test` | ⚠️ 3,127 passed, 1 failed preexistente ajeno (`exportAsociadosService`, por cambios locales previos en `asociadosQuery.ts`), 10 skipped |
| Datos reales de inscripciones | `QuotaHistoryService.list({ concept: "INSCRIPCION" })` | ✅ 5,507 registros |
| Exportación real | `QuotaExportService.build({ type: "history", concept: "INSCRIPCION" })` | ✅ 5,507 filas, 557,997 bytes, sin truncado |
| Búsqueda transversal | `rg` en `modules/events` y páginas | ✅ Sin credencial/modalidad/tarifa/`EVENT_SIE`/`event-*` |
| Prisma validate | `npx prisma validate` | ✅ Schema activo sin `Event*` |

No se declaran pruebas no ejecutadas. No se contactó SIE real, no se emitieron pagos/vouchers/comprobantes y no se operó QA/PROD.

---

## 10. Dependencias y pendientes

1. **Capturas visuales autenticadas** de ambas pantallas y modales: requieren una sesión LOCAL autorizada.
2. **Acción “Sincronizar ahora”**: no se expone porque no existe un endpoint UI seguro en el dominio real. El motor de cuotas se ejecuta mediante `npm run quotas:sync` (script existente). Si se requiere botón en UI, debe implementarse un endpoint permissionado que envuelva `QuotaSyncService` con dry-run/confirmación y bloqueo en LOCAL.
3. **Edición de inscripción**: no aplica. Los registros de `AssociateQuota` provienen del SIE y son de solo lectura para preservar integridad financiera; el flujo real de pago manual se gestiona con voucher/cuota en el drawer existente.
4. **Entidad “Evento”**: no existe. Se usa Año/Período real. Si en el futuro se formaliza un catálogo de eventos institucionales, deberá aprobarse su modelo y fuente de datos.
5. **Documentos y reenvío de comunicaciones**: el dominio real de inscripciones no expone descarga de documentos ni reenvío de correos. Se muestran comprobante (serie/número) y el voucher se gestiona en el drawer de cuotas. No se inventaron endpoints.
6. **Limpieza de tablas `event_*` huérfanas**: requieren autorización. No se ejecutó drop para no realizar una migración destructiva.
7. **Gating visual del botón de voucher** en el drawer existente: la API ya exige `create:quotas`; revisar en QA si el botón debe ocultarse cuando el usuario no tenga ese permiso.

---

## 11. Riesgos y limitaciones

| Riesgo | Mitigación |
|---|---|
| Tablas `event_*` huérfanas en LOCAL | No se usan; documentadas para limpieza aprobada |
| Tablas `event_*` creadas en LOCAL por la fase 01 | La migración se retiró del repositorio; limpiar las tablas locales en una tarea autorizada |
| Sin botón de sincronización manual | Se usa el proceso real `quotas:sync`; no se simula una acción |
| Sin capturas visuales | Pendiente de sesión autorizada |
| Drawer de cuotas incluye acciones existentes | La API valida permisos; revisar gating visual en QA |
| “Evento” representado por año/período | Documentado; no se inventó una entidad multi-evento |
| Suite completa con 1 fallo preexistente | Ajeno a Eventos; corresponde a cambios locales previos en asociados |

---

## 12. Dictamen final

### `LOCAL-PARTIAL`

Sustento:
- La corrección de dominio está implementada y validada: se retiró el dominio paralelo, se reutiliza el dominio real de cuotas/inscripciones y el SIE existente, y se eliminaron los conceptos de PERUMIN de la interfaz.
- Inscripciones y SIE muestran datos reales (5,507 inscripciones) y respetan permisos, monedas y estados reales.
- No se modificó PERUMIN 38, no se operó QA/PROD y no se ejecutaron migraciones destructivas.
- Quedan pendientes no bloqueantes: capturas visuales con sesión autorizada, limpieza aprobada de tablas huérfanas y una eventual acción UI de sincronización manual si el producto la exige.
