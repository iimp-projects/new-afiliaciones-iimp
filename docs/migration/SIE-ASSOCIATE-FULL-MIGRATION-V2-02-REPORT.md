# SIE-ASSOCIATE-FULL-MIGRATION-V2-02 — Adecuación estructural y preparación de migración integral

- Fase: **Adecuación estructural** (código fuente LOCAL + migración Prisma aditiva **para revisión, SIN aplicar**).
- Precedente: `FULL-MIGRATION-V2-01-READY` (auditoría READ-ONLY del 09-12-2026).
- Fecha: 2026-12-09.
- **No se ejecutó APPLY masivo, no se aplicaron migraciones sobre bases operativas, no hubo despliegues QA/PROD, no se escribió en SIE, no se eliminaron ni fusionaron registros, no se reasignaron cuotas ni pagos, no se activó el generador interno ni se deshabilitó la API institucional.**

---

## 1. Resolución de la diferencia matemática de conciliación

La auditoría V2-01 reportaba una "diferencia neta de 493" (12.320 − 11.827). Al operar
con **conjuntos exactos** se corrige el resultado:

| Conjunto | Códigos |
|---|---:|
| SIE (API PROD) | 12.320 |
| Afiliaciones (local, `provider='SIE'`) | 11.827 |
| **SIE ∩ Afiliaciones** | **11.826** |
| **SIE − Afiliaciones (faltantes)** | **494** |
| **Afiliaciones − SIE (local-only)** | **1** (99990004) |
| Unión | 12.321 |

**Respuesta: faltan 494 códigos, no 493.** La resta neta de 493 escondía el registro
local-only `99990004`, que sí está incluido dentro de los 11.827 locales (verificado:
`99990004` no está en la API, y el código `08401` sí está en local — no es el faltante).

Desglose de los 494 faltantes:
- 462 DNI (`1`) + 24 Carné de extranjería (`4`) + 7 Pasaporte (`7`) = **493** → equivalen a
  los 391 `INSERT_PERSON` + 102 `INSERT_ASSOCIATE_CODE` del manifiesto V2-01.
- **1 código tipo `0` (No domiciliado), código `00706`**, ausente en local y clasificado
  `UNSUPPORTED_DOCUMENT` en V2-01 por no tener enum. Con la ampliación del enum de esta fase
  (ver §2), ese tipo ya es representable.

Evidencia: `reports/sie-associate-full-migration-v2-02/reconciliation-corrected.json`.

---

## 2. Adecuación del modelo institucional (cambios aditivos)

### 2.1. Esquema Prisma (`prisma/schema.prisma`)

1. **`enum DocumentType`** — se añaden (aditivo, no destructivo):
   `RUC`, `DIPLOMATIC`, `NO_DOMICILIADO`. Se conservan `DNI`, `CE`, `PASSPORT`, `OTHER`.
2. **`SieAssociateRecord`** — nueva columna `vigente Boolean? @map("vigente")`
   (`null` = aún sin sincronizar; `true`/`false` = valor institucional del campo `Vigente`).
3. **Índice** `@@index([personId, vigente])` para la selección eficiente del principal.

### 2.2. Migración aditiva (para revisión)

`prisma/migrations/20261209100000_add_sie_vigente_and_document_types/migration.sql`

```sql
ALTER TYPE "DocumentType" ADD VALUE IF NOT EXISTS 'RUC';
ALTER TYPE "DocumentType" ADD VALUE IF NOT EXISTS 'DIPLOMATIC';
ALTER TYPE "DocumentType" ADD VALUE IF NOT EXISTS 'NO_DOMICILIADO';
ALTER TABLE "sie_associate_records" ADD COLUMN IF NOT EXISTS "vigente" BOOLEAN;
CREATE INDEX IF NOT EXISTS "sie_associate_records_person_id_vigente_idx" ON "sie_associate_records"("person_id", "vigente");
```

> Idempotente (`IF NOT EXISTS`). **No aplicada** en esta fase. Nota: `ALTER TYPE ... ADD VALUE`
> exige PostgreSQL compatible y no usar el valor nuevo en la misma transacción (esta migración
> solo añade valores, sin insertar datos que los usen).

### 2.3. Separación de conceptos (vigencia de origen vs. selección efectiva)

- **Vigencia de origen** → columna `vigente` (persistida, es el dato del contrato).
- **Selección efectiva del principal** → **derivada** por `selectPrincipalInstitutionalCode`
  (determinista; no se persiste para evitar desincronización). El desempate "mayor numérico"
  es una función pura del par `(vigente, externalCode)`.

Garantías estructurales:
- Una persona **puede tener N códigos** (`SieAssociateRecord.personId` sin unicidad).
- Cada código es **único** (`@@unique([externalCode])`).
- Se conserva el **estado original** de cada código (`sourceType` + `sourceDescription`).
- Se **persiste la vigencia** reportada por el SIE (`vigente`).
- Selección **determinista** del principal (reglas oficiales).
- Los **códigos históricos permanecen accesibles** (filas `vigente=false`).
- Una persona **puede no tener ningún código vigente** (`selectPrincipalInstitutionalCode` → `null`).

---

## 3. Revisión de relaciones 1:1

| Relación | Representa | Decisión |
|---|---|---|
| `Person.associateCode` (`@unique`) | **Código** (puntero legacy 1:1 al principal) | Mantener. No es fuente de verdad del multi-código; la selección es derivada. |
| `SiePersonLink` (`personId @unique`, `epeCod @unique`) | **Identidad** personal SIE (persona ↔ `epeCod` AMEPE10) | Mantener 1:1 legítimamente (identidad, no código). No bloquea multi-código. |
| `SieAssociateRecord.personId` (FK sin unicidad) | **Código** institucional (N por persona) | Contenedor correcto de multi-código. Se añadió `vigente`. |
| `selectCurrentInstitutionalCode` | **Selector derivado** (legacy) | Mantener por retrocompatibilidad; añadir `selectPrincipalInstitutionalCode`. |

Ninguna restricción se eliminó. No se tocaron FK ni unicidades existentes.

---

## 4. Reglas oficiales de vigencia (implementadas y probadas)

Implementado en `modules/shared/Utils/institutionalCode.ts`:

- **`selectPrincipalInstitutionalCode(records)`**
  - Filtra registros `LINKED` (o sin `linkStatus`) con código válido de 5 dígitos.
  - Si **ninguno** tiene `vigente` informado (`null`) → conserva la selección legacy
    (ventana de transición previa al backfill).
  - **1 código con `vigente=true`** → ese es el principal.
  - **Varios con `vigente=true`** → el **numéricamente mayor** (contrato oficial); los demás
    se preservan como históricos.
  - **Ninguno con `vigente=true`** → `null` (**no se promueve un histórico a vigente**).
- **`detectMultipleVigenteCodes(records)`** → registra la excepción multi-vigente (2+ códigos).
- Los **ceros a la izquierda** se preservan: el desempate es numérico solo para ordenar y se
  devuelve siempre el código con su padding original.

---

## 5. Compatibilidad documental

Soporte completo de los tipos del contrato (sin convertir desconocidos a `OTHER`):

| SIE | Enum local | Etiqueta |
|---|---|---|
| `0` | `NO_DOMICILIADO` | No domiciliado |
| `1` | `DNI` | DNI |
| `4` | `CE` | Carné de extranjería |
| `6` | `RUC` | RUC |
| `7` | `PASSPORT` | Pasaporte |
| `A` | `DIPLOMATIC` | Carné diplomático |

- `mapSieDocumentType` (mapper) ahora mapea los 6 tipos; solo valores genuinamente
  desconocidos devuelven `null` (sin conversión a `OTHER`).
- `documentTypeLabel` cubre los 7 valores del enum.
- El formulario administrativo (`AdminAssociateDataSchema`, `z.enum(DocumentType)`) acepta los
  nuevos tipos automáticamente.
- Los flujos de **postulación** siguen limitados a `DNI/CE/PASSPORT` (los postulantes son
  personas naturales); no se ampliaron porque no corresponde.
- No se introducen fusiones automáticas entre identidades de distinto tipo documental.

---

## 6. Compatibilidad de estados institucionales

Se conservan los 9 estados `A, E, T, V, H, F, R, X, U` (ya sembrados en `membership_categories`).
Separación conceptual:

| Concepto | Fuente |
|---|---|
| Estado institucional del código | `SieAssociateRecord.sourceType` (letra) + `sourceDescription` |
| Vigencia del código | `SieAssociateRecord.vigente` (nuevo) |
| Estado de la membresía | `MembershipCategory.mappedAffiliateType` / `mappedRoleSlug` |
| Elegibilidad para beneficios | derivada de la membresía (ACTIVE/STUDENT) |
| Acceso a la cuenta | `MembershipCategory.allowsLogin` + estado de `auth_users` |

**Sobre los 205 códigos que pasaron de `A` → `X`:** son deriva de estado, no baja de persona.
La regla de principal (`vigente`) asegura que **no se desactive globalmente a una persona si
posee otro código vigente**; la propagación de elegibilidad al directorio/pagos/carnet/Wallet se
hará comparando el principal vigente, no deshabilitando por un código histórico. Esta propagación
se prepara (selector + flag), pero **no se ejecuta en esta fase**.

---

## 7. Tratamiento de excepciones

| Excepción | Estrategia |
|---|---|
| Conflicto de identidad `08401` (CE con varias personas locales) | No fusionar. Preservar el código; marcar para revisión manual. |
| Multi-vigente `10168` / `10254` (una identidad DNI) | Principal = mayor (`10254`); `10168` se preserva. Registrar como excepción. |
| Identidad con 299 códigos anulados | Preservar todos como históricos; escalar al IIMP (calidad de datos). |
| Local-only `99990004` | Preservar (código especial); no está en la API, no es candidato a eliminación. |
| Tipos documentales `0`/`A` | Resueltos con la ampliación del enum (§5). |
| 1.600 diferencias de nombres (heurística) | No sobrescribir con `null` ni con cambios ambiguos; comparar por normalización campo a campo antes de decidir. |

Principios: preservar códigos aunque la identidad requiera revisión, no fusionar personas, no
eliminar registros locales, no sobrescribir datos válidos con `null`.

---

## 8. Protección de relaciones económicas

Ningún cambio de esta fase altera `associate_quotas`, `payments`, `invoices`,
`membership_applications`, cuentas de usuario ni historial institucional. Las FK de personas no
se modifican. Cada obligación conserva su `institutionalCode`, `orgCode`, `socCod`, `socPagIte` y
`legacyKey`. **No se reasigna ninguna cuota/pago al código principal por reincorporación.**
No se ejecutó migración económica alguna.

---

## 9. Pruebas

- **Suite completa:** 353 archivos (2 skipped) → **3051 pruebas pasadas, 10 skipped, 0 fallidas**.
- **typecheck** (`tsc --noEmit`): limpio.
- **lint** (`eslint`): limpio en archivos modificados.

Nuevo `modules/shared/Utils/institutionalCode.test.ts` cubre: código único vigente, múltiples
históricos, reincorporación, sin vigentes, dos vigentes (mayor), cambio A→X, ceros a la
izquierda, conflictos (LINKED/SPECIAL), retrocompatibilidad legacy, idempotencia, y
`detectMultipleVigenteCodes`. Se actualizaron los tests de mapper, `documentTypeLabel`,
`AdminAssociateDataSchema`, `SieHistoricalMigrationService`, `SieIdentityDryRunService` e
`institutional-code-portability` al nuevo soporte documental.

---

## 10. Archivos modificados / generados

- `prisma/schema.prisma` (enum + `vigente` + índice)
- `prisma/migrations/20261209100000_add_sie_vigente_and_document_types/migration.sql` (nuevo, sin aplicar)
- `modules/shared/Utils/institutionalCode.ts` (+ `selectPrincipalInstitutionalCode`, `detectMultipleVigenteCodes`, tipo con `vigente`)
- `modules/shared/Utils/documentType.ts` (labels)
- `modules/afiliaciones/associates-integration/Mappers/SieAssociateListMapper.ts` (mapa 6 tipos + `Vigente`)
- `modules/afiliaciones/associates-integration/Models/SieAssociateList.ts` (`vigente?`)
- Tests: `modules/shared/Utils/institutionalCode.test.ts` (nuevo) y actualizaciones en
  `documentType.test.ts`, `SieAssociateListMapper.test.ts`, `SieHistoricalMigrationService.test.ts`,
  `SieIdentityDryRunService.test.ts`, `AdminAssociateDataSchema.test.ts`,
  `scripts/data-migrations/institutional-code-portability.test.ts`.
- Scripts/reportes: `scripts/sie-associate-full-migration-v2-02-reconcile.ts`,
  `reports/sie-associate-full-migration-v2-02/*`.

---

## 11. Riesgos pendientes y plan de rollback

**Riesgos**
- La columna `vigente` es `null` en registros pre-backfill; el selector usa fallback legacy hasta
  que el PREVIEW/APPLY rellene `vigente` desde la API (transición explícita).
- `ALTER TYPE ... ADD VALUE` requiere PostgreSQL compatible (documentado en la migración).
- El puntero legacy `Person.associateCode` puede quedar desactualizado frente al principal derivado;
  se alineará en APPLY, sin eliminar la columna.

**Rollback** (para cuando se aplique la migración): como es aditiva, la reversión es retirar la
columna `vigente` (los valores del enum añadidos no se eliminan en Postgres sin recrear el tipo;
se documenta). No hay escritura de datos en esta fase, por lo que no hay datos que revertir.

---

## 12. Dictamen final

**`FULL-MIGRATION-V2-02-READY-FOR-PREVIEW`**

La diferencia matemática quedó resuelta (494, no 493), la estructura está adecuada para
multi-código + vigencia + tipos documentales completos, las reglas de vigencia están implementadas
y probadas (3051 pruebas, 0 fallidas), y las relaciones económicas permanecen intactas.
No persisten diferencias matemáticas sin explicar ni restricciones estructurales incompatibles.
Preparado para la siguiente fase **PREVIEW** (selección/visualización del principal, sin APPLY).

---

## 13. Entregables

| Archivo | Contenido |
|---|---|
| `docs/migration/SIE-ASSOCIATE-FULL-MIGRATION-V2-02-REPORT.md` | Este informe. |
| `reports/sie-associate-full-migration-v2-02/summary.json` | Resumen + dictamen. |
| `reports/sie-associate-full-migration-v2-02/schema-impact.json` | Cambios de esquema y análisis 1:1. |
| `reports/sie-associate-full-migration-v2-02/reconciliation-corrected.json` | Conjuntos corregidos (494). |
| `reports/sie-associate-full-migration-v2-02/test-results.json` | Resultados de pruebas. |
