# SIE-QUOTAS-IDENTITY-REPAIR-01 — Diagnóstico dirigido

| | |
|---|---|
| Fecha | 2026-12-03 |
| Alcance | LOCAL, solo lectura |
| Datos modificados | **Ninguno** |
| Evidencia | `reports/sie-quotas-identity-repair-01/scope.json`, `local-aggregates.txt`, `00034-diagnostic.json` |
| Dictamen | **IDENTITY-REPAIR-01-READY** |

---

## 1. Personas con múltiples códigos

| Fuente | Personas |
|---|---:|
| SIE (`AMSOC10` agrupado por `SocEpeCod`) | **346** |
| Afiliaciones locales (`sie_associate_records`) | **283** |
| Códigos locales asociados | 869 |

Distribución local de códigos por persona: **276 personas con 2**, **6 con 3**, **1 con 299**. La diferencia 346 vs 283 se explica por snapshot/cobertura del vínculo local; no se interpreta como pérdida.

La distribución local de `source_type` de esos registros es: A 297, X 232, R 34, F 5, E 2, U 299 (este último es el outlier de 299 códigos).

## 2. Personas con doble `LINKED`

- **283 de 283** personas multi-código tienen más de un registro `LINKED`.
- La política actual (`SieActiveCodeSyncService`, `CONFLICT_PERSON_ALREADY_LINKED`) impide nuevos dobles vínculos, pero **no corrige los históricos**.
- **Outlier:** `person_id 9207` / `SocEpeCod P0000164283`, **299 códigos**, todos `U` (Anulado), **0 cuotas locales** y **0 cuotas SIE**. Es una anomalía de vinculación sin impacto financiero directo.

## 3. Cuotas incorrectamente etiquetadas

Comparación local↔SIE por persona/código/año/concepto/número:

| Métrica | Valor |
|---|---:|
| Cuotas locales de personas multi-código | 1.982 |
| Procesadas (excluye 4 de un conflicto de identidad) | 1.978 |
| **Correctas** | **0** |
| **Mal etiquetadas** | **1.821 (92,1 %)** |
| Ambigüedades | 0 |
| No encontradas en SIE (probable snapshot) | 157 |
| Personas afectadas por mal etiquetado | **274** |

**Hallazgo central:** en las 281 personas con cuotas locales, el `institutional_code` local **no coincide** con el `SocCod` de SIE que contiene la misma cuota (año/concepto/número). No es un caso aislado de `00034`; es un patrón del espejo.

### Caso representativo `00034/04116`

| Dato | Valor |
|---|---|
| Persona SIE | `P0000001884` |
| `person_id` local | 5673 |
| Códigos locales | `00034` y `04116`, **ambos LINKED** |
| SIE `00034` | 32 cuotas `C`, 1982–2013, estado `X`, alta 1982-09-23 |
| SIE `04116` | 5 cuotas (`I` 1 + `C` 4), 2015–2018, estado `X`, alta 2015-03-02 |
| Local | 5 cuotas 2015–2018, todas con `institutional_code=00034` |
| Coincidencia de `fallbackSourceKey` | `04116`: **5/5**; `00034`: **0/32** |

**Conclusión del caso:** los datos locales son de `04116`, pero están etiquetados `00034`. La persona es la misma, no hay error de identidad personal; hay **error de correlación/etiquetado**. No es diferencia de snapshot (SIE tiene las 5 cuotas en `04116`) ni error del conciliador.

### Otros casos representativos

- **`person_id 12703`**: códigos `10168` y `10254` mapean a `SocEpeCod P0000204609` y `P0000204610` (dos personas SIE distintas). Conflicto de identidad; 4 cuotas quedaron fuera del cruce.
- **No-match de snapshot:** 157 cuotas locales, mayormente años 2026–2027, sin correspondencia en el SIE local. La sincronización local es del **2026-12-03** y la base SIE local es un respaldo **2026-05-25**; se clasifican como diferencia de snapshot probable, **no** como mal etiquetado.

## 4. Cuotas históricas faltantes

| Métrica | Valor |
|---|---:|
| Cuotas SIE de las personas/códigos en alcance | 4.782 (1.978 procesadas + 2.804 faltantes) |
| **Cuotas históricas faltantes en Afiliaciones** | **2.804** |
| Personas afectadas | **281** |
| Caso `00034` | **32 faltantes** (1982–2013) |
| Caso `04116` | 0 faltantes (las 5 están, mal etiquetadas) |

El espejo local guarda cuotas de **un solo código por persona**; los demás códigos históricos no están representados. No se fusionaron deudas.

## 5. Colisiones detectadas

- **Colisiones C de `sourceKey`: 0** en la foto actual (las claves año/número de cuota no se repiten entre códigos para las personas analizadas).
- **114 personas** tienen potencial de colisión en inscripciones: el `sourceKey` v1 de inscripción no incluye `SocCod`, por lo que dos códigos con inscripción comparten la misma identidad lógica.
- La base local tiene `source_key` único; no hay filas duplicadas, pero la identidad lógica **no puede representar dos códigos** con la misma combinación.
- `legacyKey` v2 (`provider|OrgCod|SocCod|SocPagIte`) sí resuelve la identidad por código.

## 6. Causa raíz

1. **`QuotaIdentityResolver`**: el `sourceKey` v1 se compone `provider|personIdentityHash|concept|periodKey` **sin `SocCod`** (`QuotaIdentityResolver.ts:91`). Dos códigos de la misma persona pueden compartir identidad lógica.
2. **Selección/label del código**: `QuotaSyncService.queryCandidate` prefiere consultar por `SocCod` (`:235-239`), pero conserva un fallback por documento; `QuotaIngestionService` etiqueta con el código del candidato (`:36,64-78`) sin verificar el código consultado. Si el documento devuelve el último código (`04116`) y el candidato es el código vinculado (`00034`), la cuota queda mal etiquetada.
3. **Update v1**: `updateExisting` escribe `institutionalCode` desde la cuota/candidato (`PrismaQuotaRepository.ts:192`), pero la identidad por `sourceKey` y la selección de candidato pueden mantener/actualizar la etiqueta equivocada; el error histórico no se autocorrige.
4. **Doble `LINKED` histórico**: 283 personas tienen varios códigos `LINKED`; la política actual solo bloquea nuevos; la selección de candidato puede elegir un código distinto del que originó los datos.
5. **v2 es correcto, pero no repara**: el backfill v2 usa `legacyKey` y consulta por `SocCod`, por lo que no mezcla; sin embargo, `financialUpdateData` conserva `existing.institutionalCode` (`:222`) y el backfill por código no ve filas etiquetadas con otro código. La reparación debe reetiquetar explícitamente.

**¿Puede reproducirse hoy?** El camino actual por `SocCod` reduce el fallback documental, pero el `sourceKey` sin código, el fallback aún presente, la selección de candidato con doble `LINKED` y la etiqueta persistente permiten reproducir correlaciones incorrectas en personas multi-código. El caso `00034/04116` no se autocorrige con el sync actual.

## 7. Propuesta de reparación (sin ejecutar)

1. **Congelar** escrituras de cuotas para personas multi-código y respaldar `associate_quotas`/vínculos.
2. **Reparación por persona/código**:
   - Usar `SocEpeCod` y todos sus `SocCod`; para cada cuota local, hallar el código SIE que contiene la misma cuota (o el `fallbackSourceKey`) y reetiquetar `institutional_code`, `soc_cod` y `legacy_key`.
   - Preservar `id`, `source_key`, `person_id` y relaciones; **no regenerar sourceKey**; **no fusionar deudas**.
   - Caso `00034`: reetiquetar las 5 filas a `04116` con su `legacyKey`; insertar las 32 cuotas de `00034` vía v2 (`allowHistoricalInsert`).
   - Insertar las **2.804 faltantes** por código real, con `legacyKey`/sourceKey, sin crear obligaciones nuevas.
3. **Doble `LINKED`**: dejar un código de referencia por persona con evidencia (`SocFecIns`, actividad de cuotas, estado); los demás quedan históricos/`UNLINKED`. No usar el número mayor. En `00034/04116` ambos están `X`; `04116` tiene alta 2015 y cuotas 2015–2018; `00034` es 1982–2013. La elección de código de referencia para una persona separada requiere aprobación administrativa.
4. **Outlier 9207**: 299 códigos `U`, 0 cuotas; revisión manual de vinculación.
5. **Conflicto 12703**: separar/corregir los dos `SocEpeCod`; 4 cuotas.
6. **No-match 157**: tratar como snapshot; refrescar la foto SIE antes de conciliar; no reetiquetar a ciegas.
7. **Endurecer sync v1/v2**: consultar siempre por `SocCod` cuando exista; no fallback documental con etiqueta de otro código; verificar código consultado; actualizar código/`legacyKey` solo con evidencia; bloquear multi-código hasta resolver.
8. **Crear cuota**: mantener el bloqueo de multi-código; tras la reparación, usar el código de referencia aprobado y el `legacyKey`; nunca crear sobre códigos históricos.

## 8. Riesgos para Crear cuota

- **283 personas** con múltiples `LINKED` quedan bloqueadas por `QuotaCreationService` (más de un código) hasta reparar.
- **274 personas** con 1.821 cuotas mal etiquetadas: la UI puede mostrar cuotas bajo un código incorrecto; si se habilitara la creación sin reparar, podría apuntar al código equivocado.
- **Outlier 9207** (299 códigos) y **12703** (dos personas SIE) requieren revisión; no deben habilitarse.
- **114 personas** con potencial colisión de inscripción; el `sourceKey` v1 no distingue códigos.
- **157 no-match** de snapshot pueden generar lecturas locales inconsistentes; la creación usa SIE en vivo, pero la operación debe validarse con una foto estable.
- El sync v1 puede reproducir la etiqueta incorrecta mientras no se apliquen los guards y la reparación.

## Dictamen

**`IDENTITY-REPAIR-01-READY`.**

El alcance está cuantificado y la causa raíz es técnica: identidad `sourceKey` sin `SocCod`, selección/etiqueta de código, doble `LINKED` histórico y falta de reetiquetado. No se modificó ninguna cuota, vínculo, tarifa ni estado. La reparación propuesta requiere autorización; el cierre global de FINANCIAL-02 sigue **PARTIAL** hasta ejecutarla.
