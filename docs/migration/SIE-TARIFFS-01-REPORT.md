# SIE-TARIFFS-01 — Reporte de ejecución y cierre

| | |
|---|---|
| Fase | Implementación local de Tarifas |
| Fecha | 2026-12-03 |
| Entorno | LOCAL (`local_bd_afiliaciones`, PostgreSQL 17.4; SIE `siemax3` en `localhost:1435`, solo lectura) |
| Dictamen | **SIE-TARIFFS-01-LOCAL-VALIDATED** |
| Alcance | Tarifas nativas; sin generación de cuotas, pagos, comprobantes ni schedulers |
| Restricciones | Sin QA/PROD, sin escritura en SQL Server, sin Terraform, sin commits/push |

> Todas las validaciones de este reporte fueron ejecutadas realmente. Las capturas, JSON de resultados, checksums y salida de integración están en `reports/sie-tariffs-01/`.

---

## 1. Resumen ejecutivo

La implementación local de Tarifas quedó completa y validada:

- Modelo Prisma y migración **aditiva** aplicada en PostgreSQL local.
- Importación histórica de `ABTSO10`: **29 configuraciones → 116 variantes → 109 tarifas**.
- Conciliación final: **109 coincidencias, 116 explicadas, 0 sin explicar, 0 diferencias**.
- Interfaz autenticada real validada: listado, filtros, paginación, creación, edición, historial, retiro, importación, conciliación y exportación.
- Permisos y feature flags validados con usuarios reales y reinicios controlados del servidor local.
- Pruebas reales contra PostgreSQL: creación simultánea, modificación concurrente, importaciones simultáneas, rollback e integridad del historial.
- Suite completa: **331 archivos / 2.913 pruebas aprobadas** (10 omitidas), sin fallos.
- Build de producción local: **aprobado** (`BUILD_ID=erhmpGdmr0NPjpHaWghzU`).
- Integridad histórica verificada con checksums antes/después; datos sintéticos y cuentas QA eliminados.
- Cuatro defectos atribuibles a la fase fueron encontrados y corregidos.

No hay bloqueantes para esta fase. La generación nativa de cuotas sigue fuera de alcance y no se inició.

---

## 2. Arquitectura implementada

Se mantuvo la arquitectura Next.js/Prisma por dominio, sin microservicios:

```text
modules/afiliaciones/quotas/tariffs/
  Components/   (modales y helpers UI)
  Config/       (flags)
  Models/       (tipos, enums, errores)
  Repositories/ (Prisma + interfaz)
  Schemas/      (Zod)
  Services/     (normalización, planificación, importación, conciliación, API client)
  Tests/        (7 archivos)
  Views/        (QuotasTariffsView)
```

Flujo:

`UI → API Route → Service → Repository → Prisma/PostgreSQL`

La lectura de SIE se hizo con `sqlcmd` local en modo **solo lectura** (`SELECT`), aislada detrás de `QuotaTariffSource`. No se instalaron dependencias ni se escribió en SQL Server.

---

## 3. Archivos creados y modificados

### 3.1 Nuevos

- `modules/afiliaciones/quotas/tariffs/**` (modelos, schemas, servicios, repositorios, componentes, vista, pruebas).
- `app/api/afiliaciones/quotas/tariffs/**` (13 endpoints + prueba de ruta).
- `prisma/migrations/20261203163424_add_quota_tariffs/migration.sql`.
- `scripts/quota-tariffs-auth-seed.ts`, `scripts/quota-tariffs-import.ts`, `scripts/quota-tariffs-integration.ts`, `scripts/qa-tariffs-user.ts`, `scripts/qa-tariffs-visual.mjs`, `scripts/qa-tariffs-readonly.mjs`, `scripts/qa-tariffs-flags.mjs`.
- `docs/migration/SIE-TARIFFS-01-REPORT.md` (este documento).
- `reports/sie-tariffs-01/**` (evidencia).

### 3.2 Modificados

- `prisma/schema.prisma` (modelos/enums de tarifas y relaciones de usuario).
- `prisma/seed/auth/data/permissions.data.ts` y `role-permissions.data.ts`.
- `modules/afiliaciones/quotas/Components/quotaUi.ts` (tipo de pestaña).
- `modules/afiliaciones/quotas/Views/QuotasWorkspace.tsx` (pestaña Tarifas).
- `app/(workspace)/intranet/eventos/cuotas/page.tsx` (flags/permisos).
- `.env.example` (flags y fuente local documentados).
- `.env.local` (flags locales y fuente SIE; ignorado por Git, restaurado a `true/true` al cierre).

### 3.3 Cambios preexistentes

El worktree ya contenía cambios de otros módulos (asociados, pagos, carnet, control de accesos, postulación, auth, etc.). **No fueron revertidos ni modificados por esta fase.** La suite completa pasó con esos cambios presentes.

---

## 4. Modelo de datos definitivo

| Elemento | Detalle |
|---|---|
| `QuotaTariff` | `year`, `membershipCategory`, `variant`, `amount Decimal(12,4)`, `currency`, `source`, `status`, `legacyTable/Year/Column/Currency`, `legacyImportedAt`, auditoría de creación/edición |
| Clave natural | `UNIQUE(year, membership_category, variant, currency)` |
| `QuotaTariffRevision` | Importe/moneda/estado anterior y nuevo, actor, motivo, origen, `correlationId`, `payloadHash`; FK con **`onDelete: Restrict`** |
| `QuotaTariffImportRun` | Estado, contadores, resumen JSON, correlación, actor |
| `QuotaTariffImportIssue` | Código, severidad, año/columna legacy, mensaje y payload original |
| Enums | Categoría, variante, origen, estado (`ACTIVE/RETIRED/INERT`), estado de importación, severidad |
| Categorías/variantes | `ACTIVO/STANDARD`, `ACTIVO/COLLABORATOR`, `ESTUDIANTE/STUDENT`, `EG/OTHER` |
| Precisión | `Decimal(12,4)` para conservar `money` de SQL Server sin float |
| Moneda | Interna `PEN`/`USD`; legacy `S/.`/`US$` preservado en `legacyCurrency` |
| EG | Histórico inerte (`INERT`), no operativo, no editable manualmente |

---

## 5. Migración aplicada

- Migración: `20261203163424_add_quota_tariffs`.
- Tipo: **aditiva** (CREATE TYPE/TABLE/INDEX/FK). Se retiraron dos cambios de drift ajenos para no tocar otros módulos.
- `prisma validate` → OK.
- `prisma migrate deploy` → aplicada; 52 migraciones en la base local.
- `prisma generate` → cliente generado.
- No se usó `migrate reset` ni `db push`.

---

## 6. Resultado de importación

| Métrica | Valor |
|---|---:|
| Configuraciones anuales en origen | 29 (1999–2027) |
| Variantes con valor en origen | 116 |
| Tarifas normalizadas | 109 |
| Primera corrida | 109 insertadas, 0 actualizadas, 0 sin cambio |
| Segunda corrida (idempotencia) | 0 insertadas, 0 actualizadas, **109 sin cambio** |
| Conflictos | 0 |
| Errores de normalización | 0 |
| Notas de colaborador ausente | 7 |

### Semántica NULL/cero verificada

- `2005–2010` y `2020`: `TarMontCol = 0.0000` y `TarMonCol = ''` (vacío), **no NULL**.
- Se interpretan como **colaborador ausente**, no como tarifa gratuita, consistente con `TarifaSocioService` del SIE.
- `NULL` no se convierte en cero. Estudiante `0` es válido. EG `0` es inerte. Colaborador en `0` es ausente.
- Resultado: 22 filas `COLLABORATOR` (1999–2004, 2011–2019, 2021–2027); 7 ausencias.

---

## 7. Conteo de configuraciones originales

- 29 filas anuales en `ABTSO10`.
- Rango: 1999–2027.
- No se asumió que 29 configuraciones equivalgan a 29 tarifas.

---

## 8. Conteo de tarifas normalizadas

| Categoría / variante | Filas |
|---|---:|
| Activo / Estándar | 29 |
| Activo / Colaborador | 22 |
| Estudiante / Estudiante | 29 |
| EG / Otra (inerte) | 29 |
| **Total** | **109** |

La diferencia 116 → 109 corresponde a 7 variantes de colaborador en cero tratadas como ausencia.

---

## 9. Incidencias

- 7 notas `INFO` por corrida de importación (`COLLABORATOR_ZERO_ABSENT`), una por cada año sin colaborador.
- 0 errores `ERROR` en la base local actual.
- 0 conflictos de importación.
- Se preserva el payload original en `quota_tariff_import_issues`.
- Las importaciones de la UI se ejecutaron en modo idempotente; no generaron cambios financieros.

---

## 10. Conciliación

| Métrica | Valor |
|---|---:|
| Configuraciones origen | 29 |
| Variantes origen | 116 |
| Tarifas normalizadas | 109 |
| Tarifas locales | 109 |
| Coincidencias | **109** |
| Explicadas | **116** |
| Sin explicar | **0** |
| Diferencias | **0** |
| Notas | 7 |

No se corrigió automáticamente ningún dato. La conciliación es de solo lectura.

---

## 11. Endpoints implementados

| Método | Ruta | Permiso |
|---|---|---|
| GET | `/api/afiliaciones/quotas/tariffs` | `read:quota-tariffs` |
| POST | `/api/afiliaciones/quotas/tariffs` | `create:quota-tariffs` |
| GET | `/api/afiliaciones/quotas/tariffs/{id}` | `read:quota-tariffs` |
| PATCH | `/api/afiliaciones/quotas/tariffs/{id}` | `update:quota-tariffs` |
| POST | `/api/afiliaciones/quotas/tariffs/{id}/retire` | `retire:quota-tariffs` |
| GET | `/api/afiliaciones/quotas/tariffs/{id}/history` | `read:quota-tariffs` |
| GET/PUT | `/api/afiliaciones/quotas/tariffs/year/{year}` | `read` / `update` |
| POST | `/api/afiliaciones/quotas/tariffs/year/{year}/retire` | `retire:quota-tariffs` |
| GET | `/api/afiliaciones/quotas/tariffs/year/{year}/history` | `read:quota-tariffs` |
| POST | `/api/afiliaciones/quotas/tariffs/import/preview` | `import:quota-tariffs` |
| POST | `/api/afiliaciones/quotas/tariffs/import/execute` | `import:quota-tariffs` |
| GET | `/api/afiliaciones/quotas/tariffs/import/runs` | `read:quota-tariffs` |
| GET | `/api/afiliaciones/quotas/tariffs/reconciliation` | `reconcile:quota-tariffs` |

Validación Zod, paginación, filtros, rate limit, auditoría y respuestas tipadas.

---

## 12. Permisos

6 permisos con subject `quota-tariffs`: `read`, `create`, `update`, `retire`, `import`, `reconcile`.

| Rol | Permisos |
|---|---:|
| `SYSTEM_ADMIN` | 6 |
| `TESORERIA` | 6 |
| `GERENCIA_GENERAL` | 1 (read) |
| `CONTABILIDAD` | 1 (read) |
| `CAJA` | 1 (read) |
| `AUDITOR` | 1 (read) |

**Validación real con usuario de solo lectura** (`GERENCIA_GENERAL`):

- Pestaña Tarifas visible; tabla visible.
- Sin botones “Nueva tarifa”, “Importar”, “Conciliar”.
- “Exportar” visible por `export:quotas`.
- Acciones de fila: solo “Historial”; sin “Editar”/“Retirar”.
- API: `GET tariffs` 200; `POST create` 403; `GET reconciliation` 403; `POST import/preview` 403.

Evidencia: `reports/sie-tariffs-01/14-permisos-solo-lectura.png` y `permissions-results.json`.

---

## 13. Feature flags

| Flag | Default | Local validado |
|---|---|---|
| `QUOTA_TARIFFS_ENABLED` | `false` | `true` |
| `QUOTA_TARIFFS_WRITE_ENABLED` | `false` | `true` |

**Validación real con reinicio del servidor local:**

- `ENABLED=false`: pestaña Tarifas oculta; API 503 `FEATURE_DISABLED`. Evidencia: `15-flag-enabled-off.png`.
- `WRITE=false`: lectura/preview/export/conciliación disponibles; `POST create` 503 `WRITE_DISABLED`; `POST import/execute` 503 `WRITE_DISABLED`; sin acciones de escritura en UI. Evidencia: `16-flag-write-off.png`.
- `.env.local` fue restaurado a `true/true` al cierre. `QUOTA_CREATE_ENABLED` no se modificó.

---

## 14. Evidencia visual

Login autenticado real con cuenta local de prueba; luego cuenta eliminada.

| Captura | Contenido |
|---|---|
| `01-tarifas-listado.png` | Listado de tarifas 2027–2019, indicadores y acciones |
| `02-filtro.png` | Filtro por año 2020 |
| `03-paginacion.png` | Página 2 del listado |
| `04-formulario.png` | Modal “Nueva tarifa anual” |
| `05-validacion-formulario.png` | Bloqueo de Activo en 0 |
| `06-tarifa-creada.png` | Tarifa sintética 2031 creada |
| `07-tarifa-editada.png` | 2031 actualizada a 160.00 |
| `08-historial.png` | Historial de 2031 (150 → 160) |
| `09-tarifa-retirada.png` | 2031 retirada |
| `10-import-preview.png` | Preview real de importación (29/116/109) |
| `11-import-ejecutada.png` | Importación ejecutada (idempotente) |
| `12-conciliacion.png` | Conciliación sin diferencias sin explicar |
| `13-exportacion.png` | Exportación CSV |
| `14-permisos-solo-lectura.png` | Usuario read-only sin acciones de escritura |
| `15-flag-enabled-off.png` | Flag general apagado |
| `16-flag-write-off.png` | Modo solo lectura por flag de escritura |

Resultados: `visual-results.json`, `permissions-results.json`, `flags-results-*.json`.
CSV: `reports/sie-tariffs-01/downloads/tarifas-cuotas-2026-12-03.csv`.

> Los 403 de `OPERATIONAL_ALERTS_FETCH_ERROR` en consola son preexistentes y ajenos a Tarifas (el rol SYSTEM_ADMIN no tiene `read:alerts`). No afectaron el flujo.

---

## 15. Pruebas ejecutadas

| Validación | Comando | Resultado |
|---|---|---|
| Prisma | `npx prisma validate` | ✅ schema válido |
| Typecheck | `npx tsc --noEmit` | ✅ sin errores |
| Lint | `npm run lint` | ✅ sin errores |
| Tarifas + ruta | `npx vitest run modules/afiliaciones/quotas/tariffs app/api/afiliaciones/quotas/tariffs` | ✅ 8 archivos / 61 pruebas |
| Módulo Cuotas | `npx vitest run modules/afiliaciones/quotas` | ✅ 25 archivos / 182 pruebas |
| Suite completa | `npm test` | ✅ 331 archivos / 2.913 pruebas (10 skipped) |
| Build local | `npm run build` | ✅ aprobado; `BUILD_ID=erhmpGdmr0NPjpHaWghzU` |
| Integración real | `npx tsx scripts/quota-tariffs-integration.ts` | ✅ ver §16 |
| Visual autenticada | `node scripts/qa-tariffs-visual.mjs` | ✅ 16 capturas, todos los pasos |
| Permisos | `node scripts/qa-tariffs-readonly.mjs` | ✅ 200/403 esperados |
| Flags | `node scripts/qa-tariffs-flags.mjs enabled-off\|write-off` | ✅ 503/200 esperados |

---

## 16. Resultados reales de las pruebas

### 16.1 Concurrencia y rollback (PostgreSQL real)

Salida guardada en `reports/sie-tariffs-01/integration-results.json`:

| Prueba | Resultado |
|---|---|
| Creación simultánea (mismo año) | 1 ganador, 1 `YEAR_ALREADY_EXISTS`, 3 filas (sin duplicados) |
| Modificación concurrente (`expectedUpdatedAt`) | 1 ganador, 1 `CONFLICT`; importe final 170.0000; sin corrupción |
| Importaciones simultáneas (fuente real + fila sintética 2099) | 1 éxito, 1 fallo; 4 filas para 2099; 1 corrida `FAILED` |
| Rollback transaccional real | 0 filas persistidas |
| Historial e integridad | 2 revisiones (crear/actualizar); borrado físico bloqueado por `Restrict` (P2003) |
| Conciliación post-limpieza | 109 coincidencias, 116 explicadas, 0 sin explicar, 0 diferencias |
| Limpieza | 0 tarifas sintéticas |

### 16.2 Defectos encontrados y corregidos

1. **`pg_advisory_xact_lock` devolvía `void`** y Prisma no podía deserializarlo; la creación simultánea fallaba con ambos intentos. Corregido con `::text`. Detectado por la prueba real, no por mocks.
2. **UI mostraba acciones de escritura con `QUOTA_TARIFFS_WRITE_ENABLED=false`**. Corregido: “Nueva tarifa”, editar y retirar se ocultan; se muestra aviso de modo solo lectura; el backend ya bloqueaba.
3. **Exportación:** el clic de validación tomaba el “Exportar” de la página en lugar del de Tarifas; se reforzó el alcance y la descarga (append/remove del enlace, revocación diferida). Evidencia: CSV generado.
4. **Build Turbopack:** la ruta literal de `sqlcmd` se resolvía como asset y rompía el build. Corregido construyendo la ruta en runtime; el build pasó.

Los ajustes de helpers de Puppeteer (llenado de inputs React, esperas case-insensitive, cierre de diálogo, espera de fila/resultado) son del arnés de pruebas, no defectos del producto.

### 16.3 Integridad (checksums antes/después)

Archivos: `integrity-before.txt` / `integrity-after.txt`. Todos los checksums coinciden:

| Entidad | Total | Checksum |
|---|---:|---|
| `associate_quotas` | 89.995 | `b78fec905f58766f4f37b6d1f730d5a5` |
| `persons` (excl. QA) | 13.293 | `e8ef76b32b6636411bd8543b706a6934` |
| `auth_users` (excl. QA) | 6.609 | `d54716c75b8cd41a2f75982926a5a94e` |
| `sie_associate_records` | 11.827 | `a93a842e83230952abbf713843ed89c3` |
| `sie_person_links` | 0 | `d41d8cd98f00b204e9800998ecf8427e` |
| `associate_cards` | 10 | `462e3253fa427431064c1f28a4e69dca` |
| `payments` | 1.527 | `7e052055bb303008e82f85f7fe1a7546` |
| `billings` | 1.291 | `2cf4c9876a01006ec1c47b81b39fbd25` |
| `invoices` | 0 | `d41d8cd98f00b204e9800998ecf8427e` |
| `quota_tariffs` históricas | 109 | `c4b4f3a726d25b73f9b3b219e541a0fc` |
| `quota_tariff_revisions` históricas | 109 | `38be9dc118da3e673d870d907a7c970f` |

Datos sintéticos: 0 tarifas 2031/2096–2099, 0 usuarios QA, 0 personas QA. Las 109 tarifas históricas y sus 109 revisiones se preservan.

---

## 17. Riesgos pendientes

| # | Riesgo | Estado |
|---|---|---|
| 1 | Generación nativa de cuotas | Fuera de alcance; no iniciada |
| 2 | Fuente `ABTSO10` vía `sqlcmd` local | Aceptable para LOCAL; para producción se requiere conector/API soportado |
| 3 | Importaciones simultáneas | La perdedora falla y revierte (validado); la UI muestra error; no hay cola de reintentos |
| 4 | Retiro valida cuotas locales, no SIE en ese paso | Documentado; no se inventó regla |
| 5 | Moneda manual solo `PEN`; `USD` solo histórico | Decisión de negocio pendiente |
| 6 | Flags locales `true`; producción debe mantener defaults `false` | Operativo |
| 7 | 403 de alertas operativas para SYSTEM_ADMIN | Preexistente, ajeno a Tarifas |
| 8 | Scripts QA locales permanecen en `scripts/` | Herramientas locales; sin impacto productivo |

No hay bloqueantes para `SIE-TARIFFS-01`.

---

## 18. Cambios preexistentes preservados

El worktree contenía modificaciones de otros módulos (asociados, pagos, carnet, control de accesos, postulación, auth, `package.json`, etc.). No se revirtieron, no se limpiaron y no se incluyeron en esta fase. La suite completa pasó con esos cambios presentes.

---

## 19. Confirmación de no afectación a otros módulos

- No se modificaron asociados, cuotas existentes, pagos, facturación, carnet virtual ni vinculación institucional.
- Checksums antes/después idénticos para las tablas indicadas en §16.3.
- No se generaron cuotas, pagos ni comprobantes.
- No se activaron schedulers.
- No se escribió en SQL Server (solo `SELECT`).
- No se modificó QA ni PROD.
- No se ejecutó Terraform.
- No se hicieron commits ni push.
- Se eliminaron exclusivamente los datos sintéticos (tarifa 2031, tarifas 2096–2099) y las cuentas QA locales.

---

## 20. Recomendación de siguiente fase

1. **Cerrar Tarifas** con este dictamen; no repetir MIGRATION-00 ni la implementación.
2. Mantener `QUOTA_TARIFFS_ENABLED=false` y `QUOTA_TARIFFS_WRITE_ENABLED=false` fuera de LOCAL.
3. Antes de producción, reemplazar `sqlcmd` por un conector/API de solo lectura soportado.
4. Incorporar la prueba de integración real (concurrencia/rollback) a un entorno controlado de CI, sin datos reales.
5. Abrir la siguiente fase autorizada: contrato financiero v2 (solo lectura) o diseño de generación nativa. **No iniciar generación de cuotas sin autorización expresa.**

---

## Dictamen final

**SIE-TARIFFS-01-LOCAL-VALIDATED.**

Todas las validaciones obligatorias fueron ejecutadas y aprobadas: migración, importación, conciliación, UI autenticada, permisos, flags, concurrencia, rollback, integridad, suite completa y build local. Los cuatro defectos atribuibles a la fase fueron corregidos. No hay bloqueantes para esta fase.
