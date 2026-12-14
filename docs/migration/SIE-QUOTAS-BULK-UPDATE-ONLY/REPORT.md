# SIE-QUOTAS-BULK-UPDATE-ONLY — Actualización e incorporación de cuotas por asociado

| Campo | Valor |
|---|---|
| Fecha | 2026-12-10 |
| Entorno | LOCAL `local_bd_afiliaciones` |
| Fuente | API V2 masiva de PRODUCCIÓN (solo lectura) |
| Alcance | **Solo cuotas `tipoLineaOriginal = C`**; solo `associate_quotas` |
| Reutilización | Pipeline `sie-quotas-bulk-v2-*` (extracción, PREVIEW, backup, APPLY, VERIFY) |
| Dictamen | **`SIE-QUOTAS-BULK-UPDATE-ONLY-LOCAL-VALIDATED`** |

> No se migraron asociados ni se tocaron personas, usuarios, códigos, padrón, pagos, vouchers, coberturas,
> tarifas, carnet, wallet ni otros módulos. No hubo cambios de esquema.

## 1. Extracción fresca (solo lectura, PRODUCCIÓN)

- 94 páginas, 93,844 registros totales, 93,844 claves únicas, 0 duplicados, `hayMas=false`.
- **Tipo C: 88,216** registros.
- El snapshot fue **idéntico** a la segunda extracción previa (SHA `0c60e061…`): no hubo cambios
  financieros de origen desde la ejecución anterior.

## 2. PREVIEW exclusivo de cuotas (tipo C)

| Categoría | Antes | Después |
|---|---:|---:|
| `MATCH` (sin cambios) | 87,849 | 87,849 |
| `ORPHAN_ASSOCIATE` | 339 | 339 |
| `FINANCIAL_CONFLICT` | 17 | 17 |
| `SOURCE_ERROR` | 7 | 7 |
| `POTENTIAL_DUPLICATE` | 4 | 4 |
| `ENRICH` / `INSERT` / `SAFE_REATTRIBUTION` | **0** | **0** |
| **Total C** | **88,216** | **88,216** |

El plan de aplicación quedó con **0 operaciones**: la corrida integral previa ya dejó las cuotas C
convergentes con el mismo snapshot. Esta pasada confirma la convergencia y la idempotencia.

## 3. APPLY y segunda sincronización

- BACKUP previo verificado: `15.9 MB`, SHA-256 `821d0549…`, `pg_restore --list` OK (963 entradas).
- APPLY tipo C: **`insert 0 · enrich 0 · reattrib 0 · skipped 0`**.
- Segunda sincronización con la misma extracción: **`0/0/0/0/0`** → 0 escrituras innecesarias.

## 4. Conciliación por asociado

Generada para cada persona (`per-associate-reconciliation.csv` en `.tmp`; resumen sanitizado en
`reports/sie-quotas-bulk-migration-v2/per-associate-reconciliation.json`).

| Métrica | Valor |
|---|---:|
| Personas con cuotas C vinculadas | 11,268 |
| Personas multi-código | 353 |
| Cuotas C en el SIE | 88,216 |
| Cuotas sin cambios | 87,849 |
| Actualizadas (esta corrida) | 0 |
| Agregadas (esta corrida) | 0 |
| Antes / Después (CUOTA locales) | 87,918 / 87,918 |
| Personas con descuadre de conteo | **0** |
| Pagado conocido PEN / USD | 3,627,945.50 / 776,475.18 |
| Pendiente conocido PEN / USD | 2,106,735.00 / 238,640.00 |

Totales acumulados del proyecto para tipo C (corrida integral previa): **76,484 actualizadas + 3,327
insertadas + 7,664 atribuciones reparadas** (suman 88,216 junto con MATCH/excepciones).

## 5. Excepciones C (367 pendientes)

| Categoría | Cant. | Tratamiento |
|---|---:|---|
| Sin asociado | 339 (40 códigos) | No resolubles con relaciones existentes (`codigoPersona`→`sie_person_links`, `associateCode` = 0). Se preservan; no se creó persona. |
| Posibles duplicados | 4 | Ya representadas bajo otro código; no se duplica. |
| Año inválido | 7 | No se inventa año/periodo; se preservan. |
| Conflicto financiero | 17 | 5 protegidos (local pagado), 12 alertas de calidad; no generan deuda exigible. |
| Reutilizados | 0 | Ningún `SocPagIte` reutilizado en tipo C. |

## 6. Integridad y protecciones

- Auditados todos los tipos: `I/R/5` figuran como `INSCRIPCION` (0 clasificados como `CUOTA`); `C` como
  `CUOTA` (0 al revés). No se eliminó ningún registro de otros tipos.
- `cuotasConPersonaDistintaAlCodigo = 0` y `cuotasConCodigoSinRegistroInstitucional = 0`.
- 0 duplicados de `legacyKey`/identidad; 0 personas creadas; 0 usuarios/códigos modificados.
- Pagos locales intactos (1,529 / S/385,250.00); vouchers y coberturas sin cambios; 0 borrados.

## 7. Resultado final

| Indicador | Resultado |
|---|---:|
| Cuotas C reales en el SIE | **88,216** |
| Asociados con cuotas vinculadas | **11,268** |
| Cuotas actualizadas (esta corrida) | **0** |
| Cuotas nuevas agregadas (esta corrida) | **0** |
| Cuotas sin cambios | **87,849** |
| Cuotas no vinculables | **339** |
| Excepciones pendientes | **367** |
| Cuotas correctamente vinculadas después | **87,870** al SIE (87,918 CUOTA locales, incl. 48 solo-locales preservadas) |
| Usuarios modificados | **0** |
| Personas creadas | **0** |
| Códigos institucionales modificados | **0** |
| Pagos locales alterados | **0** |
| Duplicados nuevos | **0** |
| Escrituras en 2.ª ejecución | **0** |

## 8. Validación funcional (Directorio/Portal)

Validación sobre la capa de datos que consumen Directorio/Portal (sin abrir UI ni activar efectos):

- Muestras verificadas: persona multi-código (3 códigos, historial consolidado por `personId`), persona de un
  solo código, persona con pago reciente (≥2025) y persona con saldo pendiente. Evidencia en
  `reports/sie-quotas-bulk-migration-v2/update-only-validation.json`.
- Todas las cuotas C aplicadas pertenecen al asociado correcto (0 discrepancias).
- No se ejecutaron pagos, correos, emisiones de carnet ni wallet.

## 9. Observación de transparencia

El único delta de origen desde el APPLY previo fue la lista de `referenciasServiciosContables` de un
registro (cambio no financiero). No se aplicó porque la columna JSONB normaliza el orden de claves y una
comparación ingenua habría generado ~41,550 reescrituras espurias; la integridad financiera (importes,
saldos, estados, periodos, documentos) no presenta diferencias.

## 10. Conclusión

Actualización e incorporación de cuotas tipo C verificada en LOCAL: el universo C está completamente
contabilizado (aplicado/coincidente/excepción preservada), sin escrituras innecesarias y sin afectar otros
módulos. **No se declara conciliación institucional definitiva** mientras no se disponga de los totales
oficiales del SIE del mismo corte. No se realizaron escrituras en QA ni PRODUCCIÓN.
