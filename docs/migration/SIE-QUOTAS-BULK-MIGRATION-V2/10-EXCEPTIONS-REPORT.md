# 10 — Reporte de excepciones (FASE 10)

Total del universo: 93,844 obligaciones. **92,879 aplicadas** (3,398 INSERT + 81,377 ENRICH + 8,104
SAFE_REATTRIBUTION), **387 coincidencias previas**, **578 excepciones preservadas sin aplicar** y
**12 aplicadas marcadas como conflicto de calidad**. Todo registro está contabilizado.

## 1. Excepciones preservadas (no aplicadas) — 578

| Categoría | Cantidad | Causa | Acción recomendada |
|---|---:|---|---|
| `ORPHAN_ASSOCIATE` | 358 | `socCod` sin persona local (42 códigos históricos) | Vincular manualmente o mantener en cuarentena |
| `REUSED_LEGACY_KEY` | 102 | `SocPagIte` reutilizado por el SIE (año/periodo distinto) | Confirmar obligación vigente por clave; no sobrescribir |
| `POTENTIAL_DUPLICATE` | 106 | Ya representada localmente bajo otro código histórico | Consolidar por persona sin duplicar deuda |
| `SOURCE_ERROR` | 7 | Año inválido (0 o 202) | Corregir en el SIE o tratar manualmente |
| `FINANCIAL_CONFLICT` (protegidas) | 5 | Local pagado vs. origen pendiente con saldo | Revisión financiera; no se degradó el estado local |

## 2. Conflictos financieros detectados post-APPLY — 17

- **5 protegidos**: local pagado (`PAGADA`) vs. origen `PENDIENTE` con saldo. **No aplicados**
  (`financial_enriched_at = null`), el estado local se conserva.
- **12 aplicados con alerta**: origen `PENDIENTE` con `saldo>0` pero además documento/fecha de pago y calidad
  `BALANCE_INCONSISTENT`. Se reflejó el estado de origen y se conservó la calidad; deben revisarse para decidir
  si son deuda real o inconsistencia del SIE. No eran obligaciones localmente pagadas antes del enriquecimiento.

## 3. Ejemplos de `SOURCE_ERROR` (año inválido)

`SIE|001|02520|14` (año 0), `SIE|001|07305|2` (año 0), `SIE|001|07337|2` (año 202), `SIE|001|07455|2` (año 0),
`SIE|001|07627|2` (año 0), `SIE|001|07630|2` (año 0), `SIE|001|07869|2` (año 0). No se insertaron para no
crear obligaciones con año inexistente; su información permanece en staging.

## 4. Reutilización de `SocPagIte`

El SIE reutiliza el identificador de la última cuota pendiente eliminada. En 102 casos el `legacyKey` coincide
con una fila local de **distinto año/periodo**. No se generó duplicado ni se sobrescribió la obligación
anterior; se conservó la evidencia y quedó en revisión. Cuando existan pagos/vouchers/coberturas locales
(0 en esta corrida) la protección es total.

## 5. Decisiones requeridas antes de QA/PROD

1. Vincular o mantener en cuarentena las 358 obligaciones de códigos históricos sin persona.
2. Resolver las 102 claves reutilizadas (¿corrección o nueva obligación?).
3. Consolidar las 106 representaciones multi-código sin duplicar deuda.
4. Dictaminar las 17 alertas de conflicto/calidad financiera.
5. Corregir o aceptar los 7 registros con año inválido en origen.
