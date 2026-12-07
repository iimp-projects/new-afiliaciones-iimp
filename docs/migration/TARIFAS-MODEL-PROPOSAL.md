# Tarifas — Propuesta de modelo nativo (ABTSO10 → PostgreSQL)

| | |
|---|---|
| Fase | Preparación (no implementada) |
| Base legacy | `dbo.ABTSO10` (SQL Server `siemax3`) |
| Objetivo | Modelo que conserve año, categoría, variante, importe, moneda, origen, estado, historial, identificador legacy y auditoría |
| Restricción | **No** se aplican migraciones en esta fase. Solo propuesta. |

## 1. Análisis de `ABTSO10`

| Columna | Tipo | Uso verificado | Observaciones |
|---|---|---|---|
| `TarAnno` | smallint, PK | Año de la tarifa | Una fila por año; no hay vigencias parciales |
| `TarMontAct` | money | Importe Activo | 150 en todos los años de la base local |
| `TarMonAct` | char(3) | Moneda Activo | `S/.` |
| `TarMontCol` | money | Importe Activo colaborador | 50 (1999–2010), 75 (2011–2019, 2021–2027), NULL en 2020 |
| `TarMonCol` | char(3) | Moneda colaborador | `S/.` o NULL |
| `TarMontEst` | money | Importe Estudiante | 50 (1999–2023), 0 (2024–2027) |
| `TarMonEst` | char(3) | Moneda Estudiante | `S/.` |
| `TarMontEG` | money | Otra categoría | 0; **sin uso** en SIE |
| `TarMonEG` | char(3) | Moneda EG | `S/.` |

Evidencia: catálogo SQL Server; `TarifaSocioRepository.java:20-21,74-89`; `TarifaSocioService.java:170-190`; datos locales (29 filas, 1999–2027).

**Problemas del modelo legacy para una migración:**
- Una sola fila por año obliga a columnas fijas; no escala a nuevas categorías/variantes.
- No versiona cambios de importe; solo queda `ATLOG10`.
- No distingue explícitamente “estándar” vs “colaborador” como entidades; se infiere por columna.
- `EG` existe pero no tiene semántica documentada.
- No hay `id` legado más allá de `TarAnno`; el año es la clave natural.

## 2. Decisión de modelado

**No usar `membershipType` como única clave de tarifa.** Un mismo tipo (`A`) tiene dos variantes (estándar y colaborador) con importes distintos; si se usa solo `membershipType` se producen colisiones. El modelo debe separar:

- **Categoría** (`membershipCategory`): `A`, `E`, `EG`, y las que negocio autorice.
- **Variante** (`variant`): `STANDARD`, `COLLABORATOR`, `STUDENT`, `OTHER`.
- **Moneda** (`currency`).
- **Año** (`year`).

La clave natural propuesta es `(year, membershipCategory, variant, currency)`.

## 3. Modelo Prisma propuesto (no aplicar)

> Borrador para revisión. No crear la migración hasta aprobación.

```prisma
enum QuotaTariffCategory {
  ACTIVO
  ESTUDIANTE
  EG
  OTHER
}

enum QuotaTariffVariant {
  STANDARD
  COLLABORATOR
  STUDENT
  OTHER
}

enum QuotaTariffSource {
  SIE_ABTSO10
  MANUAL
  IMPORT
}

enum QuotaTariffStatus {
  ACTIVE
  RETIRED
  INERT   // EG histórico: se conserva, no se usa para cálculos operativos.
}

enum QuotaTariffImportStatus {
  PENDING
  RUNNING
  SUCCEEDED
  PARTIAL
  FAILED
}

model QuotaTariff {
  id                   Int                 @id @default(autoincrement())
  year                 Int
  membershipCategory   QuotaTariffCategory
  variant              QuotaTariffVariant
  amount               Decimal             @db.Decimal(12, 4) // SQL Server money tiene 4 decimales.
  currency             String              @db.VarChar(8)      // PEN / USD (legacy S/., US$ en legacyCurrency)
  source               QuotaTariffSource   @default(SIE_ABTSO10)
  status               QuotaTariffStatus   @default(ACTIVE)

  // Trazabilidad legacy
  legacyTable          String?             @db.VarChar(30)   // "ABTSO10"
  legacyYear           Int?                                    // TarAnno
  legacyColumn         String?             @db.VarChar(30)   // TarMontAct / TarMontCol / ...
  legacyCurrency       String?             @db.VarChar(8)    // TarMonAct / ...
  legacyImportedAt     DateTime?

  createdAt            DateTime            @default(now())
  updatedAt            DateTime            @updatedAt

  revisions            QuotaTariffRevision[]

  @@unique([year, membershipCategory, variant, currency], name: "quota_tariff_natural_key")
  @@index([year])
  @@index([membershipCategory, variant])
  @@index([status])
  @@map("quota_tariffs")
}

model QuotaTariffRevision {
  id               Int                @id @default(autoincrement())
  tariffId         Int
  previousAmount   Decimal?           @db.Decimal(12, 4)
  newAmount        Decimal            @db.Decimal(12, 4)
  previousCurrency String?            @db.VarChar(8)
  newCurrency      String             @db.VarChar(8)
  previousStatus   QuotaTariffStatus?
  newStatus        QuotaTariffStatus
  reason           String?            @db.VarChar(250)
  source           QuotaTariffSource
  changedByUserId  Int?
  correlationId    String?            @db.VarChar(100)
  changedAt        DateTime           @default(now())
  payloadHash      String?            @db.VarChar(64)

  // Restrict: el historial no se destruye al eliminar una tarifa. Las tarifas
  // históricas se retiran lógicamente; no se borran.
  tariff           QuotaTariff        @relation(fields: [tariffId], references: [id], onDelete: Restrict)
  changedBy        User?              @relation(fields: [changedByUserId], references: [id], onDelete: SetNull)

  @@index([tariffId, changedAt])
  @@index([changedByUserId])
  @@map("quota_tariff_revisions")
}

model QuotaTariffImportRun {
  id            Int                     @id @default(autoincrement())
  source        QuotaTariffSource
  startedAt     DateTime                @default(now())
  finishedAt    DateTime?
  status        QuotaTariffImportStatus @default(PENDING)
  rowsRead      Int                     @default(0)
  rowsExpected  Int                     @default(0)
  rowsInserted  Int                     @default(0)
  rowsUpdated   Int                     @default(0)
  rowsUnchanged Int                     @default(0)
  rowsSkipped   Int                     @default(0)
  rowsFailed    Int                     @default(0)
  summary       Json?
  correlationId String?                 @db.VarChar(100)
  requestedByUserId Int?
  @@map("quota_tariff_import_runs")
}

model QuotaTariffImportIssue {
  id           Int                    @id @default(autoincrement())
  runId        Int
  code         String                 @db.VarChar(60)
  severity     String                 @db.VarChar(10) // INFO / WARNING / ERROR
  legacyYear   Int?
  legacyColumn String?                @db.VarChar(30)
  message      String                 @db.VarChar(500)
  payload      Json?
  createdAt    DateTime               @default(now())

  run          QuotaTariffImportRun   @relation(fields: [runId], references: [id], onDelete: Cascade)

  @@index([runId, code])
  @@map("quota_tariff_import_issues")
}
```

> **Historial:** `QuotaTariffRevision.tariff` usa `onDelete: Restrict`. Las incidencias de importación sí pueden usar Cascade porque pertenecen a la corrida, no al historial de la tarifa.

### Mapeo desde `ABTSO10`

| Columna legacy | `membershipCategory` | `variant` | `legacyColumn` |
|---|---|---|---|
| `TarMontAct` | `ACTIVO` | `STANDARD` | `TarMontAct` |
| `TarMontCol` | `ACTIVO` | `COLLABORATOR` | `TarMontCol` |
| `TarMontEst` | `ESTUDIANTE` | `STUDENT` | `TarMontEst` |
| `TarMontEG` | `EG` | `OTHER` | `TarMontEG` |

- Moneda: `TarMonAct`/`TarMonCol`/`TarMonEst`/`TarMonEG`, normalizadas a `PEN`/`USD`; se preserva el valor original en `legacyCurrency` (`S/.`/`US$`). Si una moneda no es reconocible, se registra una incidencia `INVALID_CURRENCY` y **no** se importa como tarifa operativa; no se inventa.
- Colaborador ausente/NULL: **no** crear fila `COLLABORATOR` (no inventar 0). Si el negocio necesita “sin colaborador”, se representa por ausencia.
- Colaborador en cero: se trata como ausente (nota `COLLABORATOR_ZERO_ABSENT`), no como tarifa gratuita.
- `TarMontEG` = 0: se conserva como `EG/OTHER` con estado `INERT`; no implica exoneración ni se usa para cálculos.
- `year`: `TarAnno`.
- Requisitos por variante: Activo > 0; Estudiante >= 0 (0 válido); Colaborador opcional y <= Activo; EG inerte.

### Conteo esperado (base local)

La cantidad de **configuraciones anuales** no es la cantidad de **tarifas normalizadas**:

| Concepto | Valor |
|---|---:|
| Configuraciones anuales en `ABTSO10` | 29 (1999–2027) |
| Variantes con valor en origen | 116 |
| Tarifas normalizadas | **109** |
| Activo estándar | 29 |
| Activo colaborador (importe > 0) | 22 |
| Estudiante | 29 |
| EG inerte | 29 |
| Colaborador en cero (ausente) | 7 (2005–2010, 2020) |

Por eso el total esperado se calcula según las variantes presentes y las reglas de validez, no asumiendo 29 filas.

### Incidencias de importación

| Código | Significado | Efecto |
|---|---|---|
| `INVALID_YEAR` | Año fuera de 1900–2100 | No se importa la configuración; se registra |
| `INVALID_AMOUNT` | Importe no decimal, negativo o Activo <= 0 | No se importa la variante; se registra |
| `INVALID_CURRENCY` | Moneda no reconocida | No se importa la variante; se registra |
| `MISSING_AMOUNT` | Activo/Estudiante requerido sin importe | No se importa la variante; se registra |
| `COLLABORATOR_GT_ACTIVO` | Colaborador > Activo | No se importa el colaborador; se registra |
| `COLLABORATOR_ZERO_ABSENT` | Colaborador en 0 | Se trata como ausente; nota informativa |
| `DUPLICATE_SOURCE_KEY` | Clave natural repetida en el origen | Se conserva la primera; se registra |
| `LOCAL_NOT_IN_SOURCE` | Tarifa local no presente en la foto de origen | Se reporta; **no se elimina** |

Ningún dato inválido se importa como tarifa operativa activa; el payload original queda en la incidencia para revisión. No se corrigen datos silenciosamente.

### Historial y preservación

- Importar **todas** las filas históricas (29 en la base local) sin sobrescribir.
- Cada cambio posterior crea una `QuotaTariffRevision` con valor anterior/nuevo, actor, motivo y `payloadHash`.
- No borrar tarifas históricas; retirar con `status=RETIRED` si negocio lo autoriza. (Hoy SIE permite eliminar solo años futuros sin cuotas; la propuesta es no borrar en Afiliaciones.)
- Mantener `legacyTable`/`legacyYear`/`legacyColumn` para conciliación 1:1.

## 4. Reglas de negocio que deben aprobarse

| Decisión | Opciones | Impacto | Clasificación |
|---|---|---|---|
| Propiedad de tarifas | Afiliaciones administra / solo replica SIE | Define la fuente de verdad | BUSINESS_DECISION_REQUIRED |
| Significado de `TarMontEG` | Ignorar / categoría propia / retirar | Afecta el modelo | BUSINESS_DECISION_REQUIRED |
| Colaborador | Variante separada / atributo del Activo | Afecta unicidad y UI | BUSINESS_DECISION_REQUIRED |
| Moneda | Solo `S/` / multimoneda | Afecta generación | BUSINESS_DECISION_REQUIRED |
| Vigencia | Por año / rangos | Hoy es por año | BUSINESS_DECISION_REQUIRED |
| Borrado | Lógico (`RETIRED`) / físico restringido | Historial | PROPOSED (lógico) |

## 5. Componentes UI reutilizables

| Necesidad | Componente existente | Reutilización |
|---|---|---|
| Contenedor y encabezado | `QuotasWorkspace` (header + tabs) | Agregar pestaña **Tarifas** sin duplicar layout |
| Tabla y paginación | `modules/shared/Components/DataManagement/DataTable.tsx`, `DataPagination.tsx`, `DataEmptyState.tsx`, `DataFilterBar.tsx`, `DataActionMenu.tsx` | Lista de tarifas por año |
| Selects | `modules/shared/Components/Form/AppSelect.tsx` | Categoría, variante, moneda, estado |
| Confirmación | Patrón `confirmar()` de SIE / `Quotas` modales | Alta/modificación/retiro |
| Notificaciones | `AppToaster` / patrón de `useToast` de SIE | Feedback |
| Estilos | `quotasDashboard.module.css`, tokens institucionales | Mantener línea gráfica |
| Formulario | Inspirarse en `socios/FormularioTarifaSocio.jsx` (SIE) | Campos año, activo, colaborador, estudiante |
| Exportación | `QuotasExportButton` / `QuotaExportService` | Exportar tarifas si se requiere |

**No duplicar** `SociosTarifasPage` como pantalla nueva; se propone una pestaña dentro de `Cuotas` que reutilice tabla/formulario y el patrón de permisos.

## 6. Contrato de datos para la UI

```ts
type QuotaTariffRow = {
  year: number;
  category: "ACTIVO" | "ESTUDIANTE" | "EG" | "OTHER";
  variant: "STANDARD" | "COLLABORATOR" | "STUDENT" | "OTHER";
  amount: string;      // decimal serializado (4 decimales)
  currency: "PEN" | "USD";
  source: "SIE_ABTSO10" | "MANUAL" | "IMPORT";
  status: "ACTIVE" | "RETIRED" | "INERT";
  updatedAt: string;
};
```

## 7. Criterios de aceptación de la fase Tarifas (cuando se autorice)

1. Importación 1:1 de `ABTSO10` (año/categoría/variante/importe/moneda) sin pérdida.
2. Ninguna tarifa histórica se sobrescribe; todo cambio deja revisión.
3. La variante colaborador se distingue de la estándar y no colisiona.
4. Importes, monedas, años y variantes inválidos se reportan con su código (`INVALID_*`, `MISSING_*`, `COLLABORATOR_*`) y no se importan como operativos; no se corrigen solos.
5. Conciliación `ABTSO10` vs `quota_tariffs` = 0 diferencias no explicadas; 29 configuraciones → 116 variantes → 109 tarifas → 7 notas de colaborador ausente.
6. Pruebas de: año repetido, colaborador > activo, estudiante 0, moneda inválida, NULL vs cero, EG inerte, tarifa inexistente, tarifa futura, retiro, historial sin Cascade.
7. No se modifica la generación de cuotas en esta fase.
8. La implementación local de Tarifas no requiere apagar GeneXus; el apagado es requisito del cutover de generación.

**No se aplica ninguna migración hasta autorización expresa.**
