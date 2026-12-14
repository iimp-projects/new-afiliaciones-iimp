# AFILIACIONES-EVENTOS-PERUMIN-PARITY-01 — Informe técnico

> **SUPERSEDIDO por `AFILIACIONES-EVENTOS-DOMAIN-REFINEMENT-02-REPORT.md`.**
> La fase 01 creó un dominio paralelo de eventos inspirado en PERUMIN 38 que duplicaba
> entidades existentes de Afiliaciones. La fase 02 retiró ese dominio del código activo
> y reconstruyó Inscripciones y SIE sobre `AssociateQuota` (concepto `INSCRIPCION`) y el
> SIE real de cuotas. Este documento se conserva como registro histórico.

- **Ámbito:** LOCAL exclusivamente.
- **Sistema de referencia (solo lectura):** `C:\xampp\htdocs\inscripciones-perumin` (PERUMIN 38), rama `release/qa`, `HEAD 12f96f8`.
- **Sistema destino:** `C:\xampp\htdocs\afiliaciones-desarrollo`, rama `fix/directorio-contador`.
- **Fecha:** 2026-12-12.
- **Dictamen:** **`LOCAL-PARTIAL`**.

---

## 1. Resumen ejecutivo

Se implementó en Afiliaciones IIMP un dominio aditivo de **eventos, inscripciones, órdenes, pagos y outbox SIE**, y los submódulos administrativos:

- **Eventos → Inscripciones**: listado, filtros, búsqueda, paginación, detalle, edición de datos personales/facturación y exportación a Excel.
- **Eventos → SIE**: listado de sincronizaciones, métricas de cola, detalle, vista previa del payload redactado, reenvío con confirmación, conciliación con evidencia y sincronización bajo demanda (drain).
- **Navegación y permisos**: `Eventos` ahora contiene `Inscripciones`, `SIE` y `Cuotas`; el SIE de asociados se preservó como **`SIE de asociados`** en Administración.

El envío real al SIE queda **fail-closed**: sin `EVENT_SIE_ENABLED=true`, credenciales y códigos institucionales aprobados, el sistema no envía nada y lo informa. El flujo fue validado localmente con un transporte controlado (fake client) y fixtures; no se contactó ningún servicio institucional real.

**Pendientes principales:** credenciales/contrato SIE de eventos, origen real de inscripciones/pagos (flujo público o integración), worker autónomo, descarga de documentos y capturas visuales con sesión autorizada. Ver sección 16.

---

## 2. Diagnóstico inicial (evidencia)

| Hallazgo | Evidencia |
|---|---|
| Afiliaciones no tenía dominio de eventos | `prisma/schema.prisma` no contenía `EventEdition`, `RegistrationDraft`, `Order`, `IimpInscriptionSync`, etc. |
| No había tablas de eventos en LOCAL | `information_schema.tables` solo mostraba `sie_associate_records`, `sie_person_links`, `apple_pass_registrations`, `auth_security_events`. |
| El ítem Eventos → Inscripciones era el SIE de asociados | `app/(workspace)/intranet/sie/inscripciones/page.tsx` renderizaba `AssociateIntegrationsView`. |
| PERUMIN 38 sí tiene el dominio completo | `modules/admin/registrations/*`, `modules/integrations/iimp-events/*`, `modules/admin/sincronizaciones/*`; SIE = outbox `IimpInscriptionSync` + `POST /inscripciones`. |
| Contrato SIE conocido | `POST /auth/login` y `POST /inscripciones`; sin endpoint de lectura/listado. |
| Worktree con cambios preexistentes | 111 archivos modificados/no rastreados al inicio; se preservaron. |

Con la autorización explícita del usuario se creó el dominio en LOCAL.

---

## 3. Matriz comparativa

| Componente / funcionalidad | PERUMIN 38 | Afiliaciones (implementado) | Estado |
|---|---|---|---|
| Modelo de eventos | `EventEdition`, `RegistrationMode`, `CredentialCategory`, etc. | `EventEdition`, `EventRegistrationMode`, `EventCredentialCategory` (aditivos) | **IMPLEMENTADO** |
| Inscripción | `RegistrationDraft` | `EventRegistration` con JSON de datos personales/facturación | **ADAPTADO** |
| Documentos | `RegistrationDocument` + descarga S3 | `EventRegistrationDocument` (metadatos; sin descarga) | **ADAPTADO** |
| Orden y líneas | `Order`, `OrderLine` | `EventOrder`, `EventOrderLine` | **ADAPTADO** |
| Pagos | `Payment` | `EventPayment` (manual/pasarela, método y referencia) | **ADAPTADO** |
| Outbox SIE | `IimpInscriptionSync` | `EventSieSync` (estados, leases, intentos, evidencia) | **ADAPTADO** |
| Mapeo de tarifas | `IimpTariffMapping` | `EventSieTariffMapping` (control/categoría/condición) | **ADAPTADO** |
| Lista de inscripciones | `/admin/inscripciones` | `/intranet/eventos/inscripciones` | **HOMOLOGADO** |
| Columnas de lista | #, Participante, Documento, Modalidad, Credencial, Estado, Monto, Registro, Acciones | Igual estructura | **HOMOLOGADO** |
| Filtros | Básicos + avanzados (persona, empresa, cupón, pago/SIE, fechas) | Básicos + avanzados (modalidad, credencial, pago, SIE, fechas) | **ADAPTADO** |
| Detalle | Modal con 6 tabs | Modal con 5 tabs (Resumen, Personal, Facturación, Documentos, Orden/Pagos) | **ADAPTADO** |
| Edición | Datos personales + facturación vía PATCH | Igual, con Zod + auditoría | **HOMOLOGADO** |
| Exportación Excel | `export:registrations` | `export:event-registrations` con `exceljs` | **HOMOLOGADO** |
| SIE lista | `/admin/sincronizaciones-iimp` | `/intranet/eventos/sie` | **HOMOLOGADO** |
| SIE métricas | Cola, throughput, latencia, worker | Cola, throughput 24h y antigüedad; sin latencia/worker | **ADAPTADO** |
| SIE detalle | Resumen / Payload IIMP / Respuesta API | Detalle + payload redactado + respuesta | **ADAPTADO** |
| SIE reenvío | Preview + confirmación | Preview + confirmación | **HOMOLOGADO** |
| SIE conciliación | Evidencia (ficha, registro, voucher, moneda, total) | Igual, con auditoría | **HOMOLOGADO** |
| SIE sync ahora | Drain con límite | Drain con límite y recuperación de leases | **ADAPTADO** |
| Worker autónomo / heartbeat | Sí | No (drain bajo demanda) | **PENDIENTE** |
| Correos de confirmación/reintentos | Sí | No | **NO APLICA** (fuera de alcance) |
| Productos adicionales / credenciales por día / cupones como entidad | Sí | No (solo `couponCode` y descuento en orden) | **NO APLICA** (subconjunto) |
| Permisos | `registrations`, `sync` | `event-registrations`, `event-sync` | **ADAPTADO** |
| Auditoría | `AuditService` | `auditLog` en updates, resend, reconcile y drain | **ADAPTADO** |
| Navegación Eventos | Inscripciones + SIE + Cupones + Credenciales | Inscripciones + SIE + Cuotas | **HOMOLOGADO** |

---

## 4. Funcionalidades implementadas

### 4.1. Inscripciones
- Listado paginado con búsqueda por documento/correo/teléfono.
- Filtros por evento, estado, modalidad, credencial, estado de pago, estado SIE y fechas.
- Detalle con resumen, datos personales, facturación, documentos, orden, pagos y SIE.
- Edición de datos personales y facturación con validación Zod, normalización y auditoría.
- Exportación a Excel respetando filtros.
- Indicadores de estado administrativo derivado y diagnóstico SIE.
- Acción directa “Ver sincronización SIE” cuando existe outbox.

### 4.2. SIE de eventos
- Listado de sincronizaciones con búsqueda y filtros (estado, error, tarifa, intentos, fechas).
- Métricas: pendientes, procesando, sincronizadas, reintentables, inciertas, conflictos, auth, validación y throughput 24h.
- Detalle con estado, intentos, HTTP, error, operación, medio de pago, ficha, registro web, voucher y fecha.
- Vista previa del payload **redactado** (tarjeta, documento, correo, teléfono, nombres, dirección).
- Reenvío con confirmación previa del payload; bloqueado si la integración está deshabilitada o el estado no es reintentable.
- Conciliación manual con evidencia institucional y auditoría.
- Sincronización bajo demanda (drain) con recuperación de leases vencidos.
- Encolado transaccional de una inscripción pagada (manual o pasarela) con `numeroOrden` atómico por evento. El servicio `enqueueForPaidPayment` está listo para invocarse dentro de la transacción que aprueba el pago; en LOCAL se validó con fixtures, porque Afiliaciones aún no tiene un flujo público de pagos de eventos.

### 4.3. Seguridad e integridad
- Guards `read/update/export:event-registrations` y `read/update:event-sync` en páginas y APIs.
- Encolado solo con pago `PAID`; rechazo de duplicados por orden/pago.
- Idempotencia por `orderId`/`paymentId` únicos y `numeroOrden` único por evento.
- Confirmación de acciones sensibles y auditoría en `sys_audit_logs`.
- Redacción de datos personales/financieros antes de exponer payloads.
- Credenciales SIE solo en servidor; nunca en logs, UI ni `NEXT_PUBLIC_*`.

---

## 5. Funcionalidades no trasladadas y justificación

| Funcionalidad | Motivo |
|---|---|
| Worker autónomo + heartbeat/latencia | El alcance LOCAL implementó drain bajo demanda con recuperación de leases; un worker persistente requiere decisión operativa y despliegue. |
| Descarga/previsualización de documentos | El dominio guarda metadatos; no hay almacenamiento de archivos de eventos en Afiliaciones. |
| Productos adicionales, credenciales por día, cupones como entidad | No son necesarios para la paridad administrativa solicitada; se modeló solo `couponCode` y descuento. |
| Correos de confirmación y reintentos de correo | Dominio de comunicaciones fuera de alcance. |
| Flujo público de inscripción/pago de eventos en Afiliaciones | No existe hoy; los datos locales se crearon con fixtures controlados. Debe definirse producto/fuente de datos. El servicio de encolado ya está listo para conectarse a la aprobación de pago manual o pasarela. |
| Lectura de inscripciones desde una API SIE | El contrato conocido solo permite enviar; no se inventó un endpoint de lectura. |

---

## 6. Componentes reutilizados y nuevos

### Reutilizados
- `DataManagementShell`, `DataFilterBar`, `DataTable`, `DataPagination`, `DataEmptyState`, `DataLoadingState`.
- `GlobalModalRoot`, `ProcessLoadingOverlay`, `AuditLog` (modelo), `contextService`, `requireApiPermission`.
- Tokens/identidad IIMP (azul `#163B6D`, dorado `#C5A059`), Tailwind, lucide-react, `exceljs`, Zod.

### Nuevos
- `modules/events/Config/EventSieConfig.ts`
- `modules/events/Clients/EventSieClient.ts`
- `modules/events/Mappers/EventSiePayloadMapper.ts`
- `modules/events/Models/EventAdmin.ts`, `Models/event-registration-state.ts`
- `modules/events/Repositories/EventRegistrationRepository.ts`, `Repositories/EventSieSyncRepository.ts`
- `modules/events/Services/EventRegistrationAdminService.ts`, `Services/EventRegistrationExportService.ts`, `Services/EventSieSyncService.ts`, `Services/eventApi.ts`
- `modules/events/Schemas/eventRegistration.schema.ts`
- `modules/events/Utils/redaction.ts`
- `modules/events/Views/EventRegistrationsView.tsx`, `Views/EventSieView.tsx`
- `modules/events/Components/EventRegistrationDetailPanel.tsx`, `Components/EventRegistrationEditPanel.tsx`
- `scripts/events-local-fixtures.ts`

---

## 7. Archivos creados y modificados

### Creados
- `app/(workspace)/intranet/eventos/inscripciones/page.tsx`
- `app/(workspace)/intranet/eventos/sie/page.tsx`
- `app/api/afiliaciones/eventos/inscripciones/route.ts`
- `app/api/afiliaciones/eventos/inscripciones/[id]/route.ts`
- `app/api/afiliaciones/eventos/inscripciones/export/route.ts`
- `app/api/afiliaciones/eventos/inscripciones/filter-options/route.ts`
- `app/api/afiliaciones/eventos/sie/route.ts`
- `app/api/afiliaciones/eventos/sie/[id]/route.ts`
- `app/api/afiliaciones/eventos/sie/[id]/preview/route.ts`
- `app/api/afiliaciones/eventos/sie/[id]/resend/route.ts`
- `app/api/afiliaciones/eventos/sie/[id]/reconcile/route.ts`
- `app/api/afiliaciones/eventos/sie/metrics/route.ts`
- `app/api/afiliaciones/eventos/sie/drain/route.ts`
- `prisma/migrations/20261212120000_add_event_registration_domain/migration.sql`
- `modules/events/**` (20 archivos, ver sección 6)
- `scripts/events-local-fixtures.ts`
- `docs/events/AFILIACIONES-EVENTOS-PERUMIN-PARITY-01-REPORT.md`

### Modificados
- `prisma/schema.prisma` (solo adiciones; 293 líneas).
- `modules/security/Config/Navigation.ts` (Eventos → Inscripciones/SIE/Cuotas; SIE de asociados preservado).
- `prisma/seed/auth/data/permissions.data.ts` (5 permisos nuevos).
- `prisma/seed/auth/data/role-permissions.data.ts` (SYSTEM_ADMIN recibe los 5 permisos).
- `.env.example` (placeholders `EVENT_SIE_*`; sin secretos).

---

## 8. Rutas y endpoints

### Páginas
- `GET /intranet/eventos/inscripciones` → `read:event-registrations`
- `GET /intranet/eventos/sie` → `read:event-sync`
- `GET /intranet/sie/inscripciones` → SIE de asociados, preservado y reubicado en el menú.

### APIs
- `GET /api/afiliaciones/eventos/inscripciones` (`read:event-registrations`)
- `GET /api/afiliaciones/eventos/inscripciones/[id]` (`read`)
- `PATCH /api/afiliaciones/eventos/inscripciones/[id]` (`update`)
- `GET /api/afiliaciones/eventos/inscripciones/export` (`export`)
- `GET /api/afiliaciones/eventos/inscripciones/filter-options` (`read`)
- `GET /api/afiliaciones/eventos/sie` (`read:event-sync`)
- `GET /api/afiliaciones/eventos/sie/[id]` (`read`)
- `GET /api/afiliaciones/eventos/sie/[id]/preview` (`read`)
- `POST /api/afiliaciones/eventos/sie/[id]/resend` (`update`)
- `POST /api/afiliaciones/eventos/sie/[id]/reconcile` (`update`)
- `GET /api/afiliaciones/eventos/sie/metrics` (`read`)
- `POST /api/afiliaciones/eventos/sie/drain` (`update`)

---

## 9. Permisos implementados

| Acción | Sujeto | Uso |
|---|---|---|
| `read` | `event-registrations` | Ver Inscripciones |
| `update` | `event-registrations` | Editar datos personales/facturación |
| `export` | `event-registrations` | Exportar Excel |
| `read` | `event-sync` | Ver SIE y preview |
| `update` | `event-sync` | Reenviar, conciliar y drain |

`SUPER_ADMIN` accede por `manage:all`. `SYSTEM_ADMIN` recibe los permisos en el seed.

---

## 10. Cambios estructurales (LOCAL)

Se añadieron enums y tablas aditivas:

- Enums: `EventEditionStatus`, `EventCatalogStatus`, `EventRegistrationStatus`, `EventOrderStatus`, `EventOrderLineType`, `EventRegistrationDocumentKind`, `EventRegistrationDocumentStatus`, `EventSieSyncStatus`.
- Tablas: `event_editions`, `event_registration_modes`, `event_credential_categories`, `event_registrations`, `event_registration_documents`, `event_orders`, `event_order_lines`, `event_payments`, `event_sie_syncs`, `event_sie_tariff_mappings`.
- Migración: `20261212120000_add_event_registration_domain` (solo `CREATE`/`ADD`; sin drops).

**Nota operativa:** `prisma migrate dev` detectó una migración previa modificada y habría reseteado la base. Para evitar una operación destructiva se generó el diff, se filtraron únicamente las sentencias `event_*`/`Event*`, se aplicó con `prisma db execute` y se registró con `prisma migrate resolve --applied`. `prisma migrate status` reporta la base al día.

---

## 11. Evidencias de pruebas

| Verificación | Comando | Resultado |
|---|---|---|
| Typecheck | `npm run typecheck` | ✅ Sin errores |
| ESLint | `npm run lint` | ✅ Sin errores |
| Tests focalizados | `npx vitest run modules/events/Tests` | ✅ 3 archivos, 19 tests |
| Tests de navegación | `npx vitest run modules/navigation/Tests/NavigationService.test.ts` | ✅ Incluye la nueva opción de menú |
| Suite completa | `npm test` | ⚠️ 3141 passed, 1 failed, 10 skipped. El único fallo es **preexistente y ajeno** (`exportAsociadosService`, filtros financieros en `asociadosQuery.ts` modificado antes de esta tarea). |
| Build | `npm run build` | ✅ Compilado; rutas nuevas listadas |
| Prisma schema | `npx prisma validate` | ✅ Válido |
| Migraciones | `npx prisma migrate status` | ✅ 62 migraciones, base al día |
| Fixtures LOCAL | `npx tsx scripts/events-local-fixtures.ts` | ✅ 2 inscripciones, 2 syncs |
| Validación de lectura | script LOCAL | ✅ listado 2, detalle `CONFIRMED`, 1 pago |
| Validación SIE fail-closed | script LOCAL | ✅ preview `MISSING_EVENT_CONFIG`; drain `INTEGRATION_DISABLED` |
| Conciliación | script LOCAL | ✅ estado `SYNCED` con evidencia y auditoría |
| Envío controlado | fake client LOCAL | ✅ `SYNCED`, ficha 777, registro 88, voucher 999 |
| PERUMIN 38 | inspección Git | ✅ Sin cambios de esta tarea |

No se declararon pruebas no ejecutadas. No se contactó SIE real, no se emitieron pagos/vouchers/comprobantes reales y no se operó QA/PROD.

---

## 12. Capturas comparativas

No se generaron capturas autenticadas de las páginas nuevas porque no se dispuso de una sesión local autorizada y las reglas del proyecto prohíben generar sesiones artificiales o suplantar usuarios. El build confirma que `/intranet/eventos/inscripciones` y `/intranet/eventos/sie` se generan correctamente. Las capturas antes/después deben tomarse en la validación manual/QA con una cuenta autorizada.

---

## 13. Matriz de paridad funcional

| Funcionalidad | Estado |
|---|---|
| Dominio de eventos/inscripciones/órdenes/pagos | **IMPLEMENTADO** (LOCAL, aditivo) |
| Lista de inscripciones | **HOMOLOGADO** |
| Filtros y búsqueda | **ADAPTADO** |
| Detalle de inscripción | **ADAPTADO** |
| Edición de datos personales/facturación | **HOMOLOGADO** |
| Exportación Excel | **HOMOLOGADO** |
| Documentos | **ADAPTADO** (metadatos; sin descarga) |
| SIE de eventos (lista/métricas) | **HOMOLOGADO** |
| SIE detalle/payload redactado | **ADAPTADO** |
| SIE reenvío con confirmación | **HOMOLOGADO** |
| SIE conciliación con evidencia | **HOMOLOGADO** |
| SIE drain bajo demanda | **ADAPTADO** |
| Worker autónomo/heartbeat | **PENDIENTE** |
| Permisos y auditoría | **IMPLEMENTADO** |
| Navegación Eventos → Inscripciones/SIE | **IMPLEMENTADO** |
| SIE de asociados | **EXISTENTE** (preservado, separado) |
| Origen real de inscripciones/pagos | **PENDIENTE** |
| Envío real al SIE institucional | **BLOQUEADO** por credenciales/contrato no provistos |
| Capturas comparativas autenticadas | **PENDIENTE** |
| Regresión completa del sistema | **EJECUTADA** (3141 tests OK; 1 fallo preexistente ajeno en `exportAsociadosService`) |

---

## 14. Riesgos

| Riesgo | Mitigación |
|---|---|
| Duplicación parcial del dominio de PERUMIN | Dominio mínimo, desacoplado y documentado; revisar fuente de datos definitiva. |
| Envío real sin códigos/credenciales aprobados | Fail-closed; no se envía nada si falta configuración. |
| Migración aplicada manualmente por drift previo | SQL auditado y solo aditivo; `migrate status` al día. Documentar en QA. |
| Ausencia de worker autónomo | Drain manual y recuperación de leases; planificar worker para QA/PROD. |
| Datos de prueba locales | Fixtures claramente separados; no se ejecutan en QA/PROD. |
| Permisos nuevos no sembrados en entornos existentes | Ejecutar seed de permisos/role-permissions en QA con autorización. |

---

## 15. Recomendaciones para QA

1. Ejecutar el seed de permisos y role-permissions en QA (con autorización) para habilitar `SYSTEM_ADMIN`.
2. Definir el origen real de inscripciones/pagos de eventos en Afiliaciones (flujo público o integración aprobada).
3. Configurar `EVENT_SIE_*` en QA con el contrato y credenciales oficiales; validar `TipEvCod/EvenCod`, mapeo de método de pago y códigos de geografía.
4. Implementar worker autónomo con heartbeat/latencia si se requiere paridad operativa completa.
5. Añadir descarga de documentos cuando exista almacenamiento de archivos de eventos.
6. Tomar capturas comparativas autenticadas y ejecutar la suite completa de regresión.
7. Revisar la migración en QA antes de aplicar; el drift previo debe resolverse con el equipo de base de datos.

---

## 16. Dictamen final

### `LOCAL-PARTIAL`

Sustento:
- El dominio y los submódulos **Inscripciones** y **SIE** están implementados y validados en LOCAL (typecheck, lint, tests, build, fixtures, conciliación y envío con transporte controlado).
- El envío real al SIE institucional permanece **bloqueado** hasta contar con credenciales, códigos y contrato aprobados; el sistema falla cerrado.
- Quedan pendientes operativos: origen real de datos, worker autónomo, descarga de documentos y validación visual/regresión con sesión autorizada.
- No se modificó PERUMIN 38, no se operó QA/PROD y se preservó el trabajo local preexistente.
