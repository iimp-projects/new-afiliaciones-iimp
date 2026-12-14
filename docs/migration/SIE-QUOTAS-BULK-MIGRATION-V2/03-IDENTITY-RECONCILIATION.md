# 03 — Conciliación de identidad (FASE 03)

| Campo | Valor |
|---|---|
| Identidad de origen | `SIE|orgCod|socCod|socPagIte` |
| Códigos institucionales en la extracción | 11,610 |
| Personas vinculadas (distinct `personId`) | **11,275** |
| Personas multi-código (LOCAL) | 353 |
| Personas duplicadas nuevas | **0** |
| Código institucional vigente modificado | **0** |

## 1. Regla de vinculación aplicada

Para cada obligación `(orgCod, socCod, socPagIte)`:

1. Se conserva el `socCod` **de origen** como identidad de la obligación (no se reemplaza por el código vigente).
2. La persona se resuelve por `sie_associate_records.externalCode = socCod` (`personId`), preservando ceros.
3. `codigoPersona` de la API se conserva como evidencia.
4. Si `socCod` no resuelve persona y no existe fila local con la misma `legacyKey`, la obligación queda
   `ORPHAN_ASSOCIATE` (no se inserta ni se crea persona).

No se usó DNI como mecanismo de extracción ni coincidencias débiles por nombre/importe/año.

## 2. Resultado de vinculación

| Resultado | Registros |
|---|---:|
| Resueltos a persona | 93,486 |
| `ORPHAN_ASSOCIATE` (sin persona local) | 358 |
| Códigos sin persona | 42 de 11,610 |

Las 358 obligaciones sin asociado corresponden a 42 códigos institucionales históricos no presentes en el
padrón local. Se conservan íntegras en staging (no se creó persona ni se descartó información).

## 3. Multi-código y códigos históricos

Ejemplo de la regla: una persona con códigos histórico y vigente conserva el `orgCod/socCod/socPagIte`
original de cada obligación; ambas historias son visibles por `personId` sin perder trazabilidad. En la
corrida:

- 8,104 obligaciones históricas se **atribuyeron** a la fila local correcta (`SAFE_REATTRIBUTION`) sin crear duplicados.
- 102 claves `legacyKey` fueron **reutilizadas por el SIE** (mismo `SocPagIte`, distinto año/periodo). No se
  sobrescribieron; se preservaron como `REUSED_LEGACY_KEY`.
- 105+1 obligaciones de origen ya estaban representadas localmente bajo **otro** código histórico
  (`POTENTIAL_DUPLICATE`). No se insertó un duplicado; quedan en revisión.

## 4. Garantías

- `legacyKey` único en LOCAL: 93,373 filas con identidad, 93,373 claves distintas (0 duplicadas).
- `(org_code, soc_cod, soc_pag_ite)` único: 93,373 combinaciones distintas.
- No se modificó `sie_associate_records` ni `Person.associateCode` durante la migración de cuotas.
- Personas: 13,687 antes y después (sin cambios).

## 5. Excepciones que requieren decisión de negocio

1. 358 obligaciones de códigos históricos sin persona local: ¿vincular manualmente o mantener en cuarentena?
2. 102 identificadores reutilizados por el SIE: confirmar cuál es la obligación vigente por clave.
3. 106 posibles duplicados multi-código: confirmar consolidación por persona sin duplicar deuda.
Se detalla en `10-EXCEPTIONS-REPORT.md`.
