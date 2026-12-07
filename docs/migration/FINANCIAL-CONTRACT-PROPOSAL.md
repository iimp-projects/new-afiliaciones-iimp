# Contrato financiero — Ampliación de `AssociateQuota`

| | |
|---|---|
| Fase | Preparación (no implementada) |
| Objetivo | Representar correctamente importe, abonado, saldo, moneda, documento, período, estados y claves de correlación |
| Restricción | No se modifica el esquema ni se migra nada en esta fase |
| Regla | **FACTURADO ≠ PAGADO** y **PENDIENTE ≠ IMPAGO**. No calcular saldos por aproximación. |

## 1. Qué expone hoy SIE (`GET /asociados/estado`)

DTO `CuotaEstadoResponse` (`eventos-backend/.../dto/CuotaEstadoResponse.java`) y mapeo `AsociadoService.aRespuestaCuotas`:

| Campo expuesto | Origen real | Confiable? | Nota |
|---|---|---|---|
| `concepto` | `SocPagTip='C'` → `CUOTA`; resto → `INSCRIPCION` | Parcial | `R` y `5` se confunden con inscripción |
| `numero` | Correlativo calculado solo de `C` | Sí (funcional) | **No es `SocPagIte`** |
| `monto` | `SocPagICu` | Sí | Importe original |
| `moneda` | `MonCod` normalizado (`US$` / `S/`) | Sí | |
| `anno` | `SocPagAni` | Sí | |
| `tipo` | Inferido por monto vs `ABTSO10` + estado actual | **No estable** | No es el tipo histórico de la cuota |
| `estadoContable` | `DocGNro>0` → `Facturado`; si no `Pendiente` | Sí (documento) | **No indica pago** |
| `fechaPago` | `SocPagDFc` | Parcial | Es fecha de documento/pago según el flujo; no hay campo separado |
| `fechaInicio` | `SocPagFIMem` **solo si facturado** | **Se pierde si pendiente** | El endpoint devuelve `""` |
| `fechaFin` | `SocPagFFMem` **solo si facturado** | **Se pierde si pendiente** | El endpoint devuelve `""` |
| `docGSer` | `SocPagDPv` **solo si facturado** | Sí | Serie |
| `docGNro` | `SocPagDNu` **solo si facturado** | Sí | Número |

Evidencia: `AsociadoService.java:156-189`; `CuotaEstadoResponse.java`; `SocioRepository.listarCuotas` (`:193-217`).

### Lo que el endpoint **no expone**

| Dato | Columna legacy | Impacto |
|---|---|---|
| Ítem de cuota | `SocPagIte` | Imposible conciliar por la clave que pide negocio |
| Abonado | `SocPagACt` | No se puede saber pago parcial |
| Saldo | `SocPagSdo` | No se puede saber deuda real |
| Tipo de documento | `SocPagDTi` | No se distingue factura/boleta |
| Fecha de documento | `SocPagDFc` | Solo viaja como `fechaPago` (ambiguo) |
| Tipo de línea real | `SocPagTip` (`I/C/R/5`) | `R`/`5` se ven como inscripción |
| Período de cuota pendiente | `SocPagFIMem/FFMem` | Se oculta si no está facturada |
| Fecha de vencimiento | No existe en `AMSOC30` | Vive en el voucher (`VouEDiasVenc`) |
| Organización | `OrgCod` | Se asume `001` |

## 2. Propuesta de ampliación del contrato SIE (lectura)

> Cambio de contrato, no de esquema. Requiere autorización y versionado.

Añadir a `CuotaEstadoResponse` (o a un endpoint v2):

| Campo | Origen | Obligatorio |
|---|---|---|
| `orgCod` | `OrgCod` | Sí |
| `socCod` | `SocCod` | Sí |
| `socPagIte` | `SocPagIte` | Sí |
| `tipoLinea` | `SocPagTip` (`I/C/R/5`) | Sí |
| `importeOriginal` | `SocPagICu` | Sí |
| `importeAbonado` | `SocPagACt` | Sí |
| `saldo` | `SocPagSdo` | Sí |
| `monedaOriginal` | `MonCod` | Sí |
| `periodoInicio` | `SocPagFIMem` | Sí (aun si pendiente) |
| `periodoFin` | `SocPagFFMem` | Sí (aun si pendiente) |
| `estadoContable` | documento (`SocPagDNu>0`) | Sí |
| `estadoFinanciero` | derivado de `Sdo/ACt`: `PAGADA`/`PARCIAL`/`PENDIENTE`/`EXONERADA` | Sí (calculado en SIE) |
| `documentoTipo` | `SocPagDTi` | Sí |
| `documentoSerie` | `SocPagDPv` | Sí |
| `documentoNumero` | `SocPagDNu` | Sí |
| `documentoFecha` | `SocPagDFc` | Sí |
| `fechaPago` | campo de pago real (si existe; si no, `null` explícito) | Sí |
| `fechaVencimiento` | si se agrega al modelo o se obtiene del voucher | Opcional |
| `tipoMembresia` | estado histórico al momento de la cuota (si se puede) | Opcional |
| `servicios` | `SocParRIte/SocParRIte2` → `ATESR10` | Opcional |

**Regla:** si un dato no existe en la fuente, devolver `null` explícito; **no** inventarlo ni aproximarlo.

## 3. Propuesta de ampliación de `AssociateQuota` (Prisma)

> Borrador; no aplicar migración.

```prisma
model AssociateQuota {
  id                          Int                   @id @default(autoincrement())
  personId                    Int?
  institutionalCode           String?               @map("institutional_code") @db.VarChar(50)
  provider                    String                @default("SIE") @db.VarChar(50)
  // Identidad de la persona (no confundir con el tipo de documento de la cuota).
  personDocumentType          DocumentType          @map("person_document_type")
  documentNumberHash          String                @map("document_number_hash") @db.VarChar(64)

  // Identidad de la obligación (correlación con SIE)
  orgCode                     String?               @map("org_code") @db.VarChar(7)
  socCod                      String?               @map("soc_cod") @db.VarChar(10)
  socPagIte                   Int?                  @map("soc_pag_ite") // SocPagTip NO es parte de la PK; es atributo de comparación.
  quotaType                   String?               @map("quota_type") @db.VarChar(2) // I/C/R/5
  sourceKey                   String                @unique @map("source_key") @db.VarChar(160)
  sourcePayloadHash           String                @map("source_payload_hash") @db.VarChar(64)

  // Concepto y período
  concept                     QuotaConcept
  quotaNumber                 Int?                  @map("quota_number")
  year                        Int
  periodStart                 DateTime?             @map("period_start") @db.Date
  periodEnd                   DateTime?             @map("period_end") @db.Date
  dueDate                     DateTime?             @map("due_date") @db.Date

  // Importes (siempre desde la fuente, nunca calculados por aproximación)
  currency                    String                @db.VarChar(8)
  originalAmount              Decimal               @map("original_amount") @db.Decimal(12, 2)
  paidAmount                  Decimal?              @map("paid_amount") @db.Decimal(12, 2) // null = desconocido; NO convertir a 0.
  balanceAmount               Decimal?              @map("balance_amount") @db.Decimal(12, 2) // null = desconocido; NO aproximar.

  // Estado contable y financiero (separados)
  accountingStatus            QuotaAccountingStatus @map("accounting_status")
  financialStatus             QuotaFinancialStatus  @map("financial_status")

  // Documento
  documentType                String?               @map("document_type_code") @db.VarChar(2)
  documentSerie               String?               @map("document_serie") @db.VarChar(20)
  documentNumber              String?               @map("document_number") @db.VarChar(30)
  documentDate                DateTime?             @map("document_date") @db.Date
  paidAt                      DateTime?             @map("paid_at") @db.Date

  // Membresía (si la fuente la expone de forma estable)
  membershipType              String?               @map("membership_type") @db.VarChar(40)

  // Servicios contables
  serviceItems                Json?                 @map("service_items")

  isPresentInLastSuccessfulSync Boolean             @default(true) @map("is_present_in_last_successful_sync")
  firstSeenAt                 DateTime              @default(now()) @map("first_seen_at")
  lastSeenAt                  DateTime              @default(now()) @map("last_seen_at")
  createdAt                   DateTime              @default(now()) @map("created_at")
  updatedAt                   DateTime              @updatedAt @map("updated_at")

  person Person? @relation(fields: [personId], references: [id], onDelete: SetNull)

  @@unique([provider, orgCode, socCod, socPagIte], name: "associate_quota_legacy_key")
  @@index([personId])
  @@index([institutionalCode])
  @@index([personDocumentType, documentNumberHash])
  @@index([year])
  @@index([accountingStatus])
  @@index([financialStatus])
  @@index([isPresentInLastSuccessfulSync])
  @@index([lastSeenAt])
  @@map("associate_quotas")
}

> **Correcciones aplicadas:** `documentType` no se duplica: `personDocumentType` identifica a la persona y `documentType` (código) identifica el documento de la cuota. `paidAmount` y `balanceAmount` son nulos cuando la fuente no informa el dato; no se asume 0. La clave legacy incluye `OrgCod`. `SocPagTip` es un atributo comparado, no parte de la PK real de `AMSOC30` (`OrgCod, SocCod, SocPagIte`).

enum QuotaFinancialStatus {
  PAGADA
  PARCIAL
  PENDIENTE
  EXONERADA
  ANULADA
  DESCONOCIDA
}
```

### Compatibilidad con el modelo actual

- `amount` actual → `originalAmount` (renombrar o mantener como alias hasta migrar).
- Agregar `paidAmount`, `balanceAmount`, `financialStatus`, `socCod`, `socPagIte`, `quotaType`, `documentType/Serie/Number/Date`.
- Mantener `sourceKey` único, pero **cambiar su composición** para incluir `socCod`/`socPagIte` (o añadir una clave legacy separada). La clave actual no distingue reincorporaciones.
- `accountingStatus` se conserva (documento) y se añade `financialStatus` (pago). No mezclar.
- `membershipType` pasa a nullable y se marca como “inferido/no estable” si la fuente no lo garantiza.

## 4. Reglas de cálculo y semántica

| Regla | Clasificación |
|---|---|
| `FACTURADO` = tiene documento; no implica pago. | VERIFIED |
| `PENDIENTE` (contable) = sin documento; no implica impago. | VERIFIED |
| `financialStatus` se calcula en SIE desde `Sdo`/`ACt` y se replica; Afiliaciones **no** lo recalcula si la fuente no lo envía. | PROPOSED |
| Si `SocPagSdo` no viene, `balanceAmount` queda `NULL`/`DESCONOCIDA`; **no** se calcula `ICu − ACt` localmente. | PROPOSED |
| No sumar monedas distintas. | VERIFIED |
| `periodStart/End` se conserva aunque no haya documento. | PROPOSED |
| `quotaType` real (`I/C/R/5`) se conserva; no mapear `R`/`5` a inscripción. | PROPOSED |
| `membershipType` no se usa como clave de tarifa ni para decidir elegibilidad histórica. | PROPOSED |

## 5. Estrategia de backfill (cuando se autorice)

1. **Solo lectura** desde SIE (endpoint ampliado o vista de solo lectura de `AMSOC30`).
2. Extraer por `OrgCod+SocCod+SocPagIte` con `SocPagICu, SocPagACt, SocPagSdo, SocPagTip, MonCod, SocPagFIMem, SocPagFFMem, SocPagDTi, SocPagDPv, SocPagDNu, SocPagDFc`.
3. Comparar con el espejo actual y generar un **reporte de diferencias** (no escribir todavía).
4. Importar en un entorno local de prueba y reconciliar.
5. Recién entonces, migración autorizada con respaldo y rollback.

## 6. Criterios de aceptación

1. El contrato expone `SocCod`, `SocPagIte`, `SocPagTip`, `ICu`, `ACt`, `Sdo`, `MonCod`, período, documento y estados separados.
2. `FACTURADO` y `PENDIENTE` no se usan como sinónimos de pago/impago.
3. No hay saldos calculados por aproximación.
4. Conciliación por `OrgCod+SocCod+SocPagIte` con 0 diferencias no explicadas.
5. Reincorporados: el `SocCod` vigente y la historia del anterior están representados.
6. Monedas inválidas se reportan, no se normalizan silenciosamente.
