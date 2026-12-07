# Propuesta de navegación administrativa — Cuotas

| | |
|---|---|
| Fase | Diseño (no implementado) |
| Objetivo | Organizar Cuotas como módulo con subsecciones, reutilizando la arquitectura visual actual |
| Restricción | No duplicar pantallas ni servicios; no implementar todavía |

## 1. Árbol propuesto

```
Eventos
└── Cuotas                         /intranet/eventos/cuotas
    ├── Resumen                    /intranet/eventos/cuotas?tab=resumen
    ├── Asociados                  /intranet/eventos/cuotas?tab=asociados
    ├── Histórico                  /intranet/eventos/cuotas?tab=historico
    ├── Tarifas                    /intranet/eventos/cuotas?tab=tarifas
    ├── Generación de cuotas       /intranet/eventos/cuotas?tab=generacion
    ├── Incidencias               /intranet/eventos/cuotas?tab=incidencias
    ├── Conciliación              /intranet/eventos/cuotas?tab=conciliacion
    └── Sincronizaciones          /intranet/eventos/cuotas?tab=sincronizaciones
```

> Se mantiene la ruta existente `/intranet/eventos/cuotas` y el patrón de pestañas por `?tab=`, que ya usa `QuotasWorkspace`. No se crea una ruta nueva por pestaña.

## 2. Mapeo con lo existente

| Sección | Estado actual | Componente/servicio a reutilizar | Acción propuesta |
|---|---|---|---|
| Resumen | Implementado | `QuotasSummaryView`, `useQuotasSummary`, `QuotaDashboardService` | Mantener |
| Asociados | Implementado | `QuotasAssociatesView`, `QuotasAssociateDrawer`, `QuotaCreationModal` | Mantener; botón **Crear cuota** condicionado a flag/permiso |
| Histórico | Implementado | `QuotasHistoryView`, `QuotaHistoryService` | Mantener; enlazar Tarifas |
| Tarifas | **No existe en Afiliaciones** | `DataTable`, `DataPagination`, `DataEmptyState`, `DataFilterBar`, `DataActionMenu`, `AppSelect`, `QuotasExportButton`, `QuotasWorkspace` header | Nueva pestaña; formulario inspirado en `SociosTarifasPage`/`FormularioTarifaSocio` de SIE |
| Generación de cuotas | **No existe** (SIE sí) | `QuotasWorkspace`, `DataTable`, patrón de vista previa/confirmación | Nueva pestaña; solo lectura al inicio, luego acciones con flag |
| Incidencias | Implementado | `QuotasIncidencesView`, `QuotaIncidenceService` | Mantener; añadir incidencias de conciliación |
| Conciliación | **No existe** | `DataTable`, `DataFilterBar`, `QuotasExportButton`, `QuotaExportService` | Nueva pestaña de solo lectura; reporte de diferencias |
| Sincronizaciones | Implementado | `QuotasSyncRunsView`, `QuotaSyncHistoryService` | Mantener; mostrar cobertura y snapshot |

## 3. Navegación lateral

La navegación actual vive en `modules/security/Config/Navigation.ts` y ya incluye:

```ts
{
  id: "nav-eventos-cuotas",
  title: "Cuotas",
  href: "/intranet/eventos/cuotas",
  icon: "Coins",
  order: 2,
  permission: { action: "read", subject: "quotas" }
}
```

**Propuesta:** no duplicar el ítem. Mantener el enlace a la ruta y resolver las subsecciones con pestañas dentro de `QuotasWorkspace` (patrón ya usado). Si negocio prefiere un grupo lateral, convertir `Cuotas` en `group` con hijos que apunten a `?tab=...`, reutilizando el mismo componente; no crear páginas nuevas.

Requisitos:
- `permission: read:quotas` para ver el grupo.
- `create:quotas` para crear/operar (flag adicional `QUOTA_CREATE_ENABLED`).
- `export:quotas` para exportar.
- `sync:quotas` para sincronizar.
- Nuevos permisos propuestos (si se aprueban): `manage:quotas` (tarifas/generación) y `reconcile:quotas` (conciliación). No otorgarlos a todos los roles; `SYSTEM_ADMIN` y `TESORERIA` ya tienen `create`.

## 4. Reutilización visual

| Elemento | Fuente | Uso |
|---|---|---|
| Encabezado y pestañas | `modules/afiliaciones/quotas/Views/QuotasWorkspace.tsx` | Contenedor del módulo |
| Tabla | `modules/shared/Components/DataManagement/DataTable.tsx` | Tarifas, conciliación, generación |
| Paginación | `DataPagination.tsx` | Listas |
| Vacíos | `DataEmptyState.tsx` | Sin datos/errores |
| Filtros | `DataFilterBar.tsx`, `QuotasFilterBar.tsx` | Año, categoría, variante, moneda, estado |
| Acciones | `DataActionMenu.tsx` | Editar/retirar tarifa, ver detalle |
| Selects | `modules/shared/Components/Form/AppSelect.tsx` | Año, categoría, variante, moneda |
| Confirmación | Patrón `confirmar()` de SIE o modal de cuotas | Operaciones sensibles |
| Notificaciones | `AppToaster` | Feedback |
| Estilos | `quotasDashboard.module.css`, tokens IIMP | Línea gráfica institucional |
| Exportación | `QuotasExportButton` / `QuotaExportService` | Excel de tarifas/conciliación |

## 5. Flujos de pantalla (propuesta)

### 5.1 Tarifas
- Lista por año (más reciente primero), columnas: Año, Categoría, Variante, Importe, Moneda, Origen, Estado, Actualizado.
- Acciones: **Nueva tarifa**, **Editar**, **Retirar** (lógico), **Ver historial**.
- Validaciones: año único por categoría/variante/moneda; Activo > 0; colaborador ≤ activo; estudiante ≥ 0; moneda válida.
- Aviso cuando se modifica un año en curso/pasado.

### 5.2 Generación de cuotas
- Paso 1: vista previa (socios elegibles, cuotas a crear, tarifa faltante).
- Paso 2: confirmación y ejecución con flag; resultados y omitidos.
- Al inicio, **solo lectura** hasta aprobar la fase.

### 5.3 Conciliación
- Selector de snapshot/fecha; resumen por moneda; tabla de diferencias por código; muestras enmascaradas; exportación.
- Sin acciones de corrección.

## 6. Reglas de diseño

- No duplicar `QuotasSummaryView`, `QuotasAssociatesView`, etc.
- No crear endpoints nuevos si el servicio existente cubre la lectura; sí para Tarifas/Conciliación cuando se implementen.
- Mantener `?tab=` para enlaces profundos y permisos.
- Mantener la línea gráfica: tokens, tipografía y componentes existentes.
- No implementar en esta fase.

## 7. Criterios de aceptación

1. El árbol de navegación está aprobado.
2. Cada sección mapea a un componente/servicio existente o a uno nuevo justificado.
3. No hay rutas duplicadas para la misma función.
4. Los permisos por sección están definidos.
5. La propuesta es coherente con `Navigation.ts` y `QuotasWorkspace`.
