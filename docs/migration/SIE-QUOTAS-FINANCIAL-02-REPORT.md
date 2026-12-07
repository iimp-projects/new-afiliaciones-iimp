# SIE-QUOTAS-FINANCIAL-02 — Informe de cierre

| | |
|---|---|
| Fecha | 2026-12-03 |
| Entorno | LOCAL (`local_bd_afiliaciones`, PostgreSQL 17.4; SIE `siemax3` local, solo lectura) |
| Alcance | Contrato financiero v2, backfill piloto controlado, conciliación y UI |
| Cobertura histórica | **355 de 89.995 cuotas** enriquecidas (piloto; no masivo) |
| Tarifas | **109 intactas** (`checksum c4b4f3a726d25b73f9b3b219e541a0fc`) |
| Estado del servidor Afiliaciones | Detenido |
| Cuentas QA | `INACTIVE` |
| Dictamen de la implementación v2 | **VALIDADA** |
| Dictamen global de cierre | **LOCAL-PARTIAL** (incidencia histórica `00034/04116` aislada, no corregida) |

---

## 1. Resumen ejecutivo

- Se implementó el contrato financiero v2 en SIE y su espejo en Afiliaciones, con migración aditiva, backfill controlado, conciliación, resumen por moneda y UI administrativa.
- Backfill piloto: **5 `SocCod`, 355 cuotas encontradas, 282 enriquecidas, 0 insertadas, 0 ambigüedades**; segunda corrida idempotente con **355 MATCH**; conciliación **355 MATCH, 0 diferencias**.
- El defecto de escrituras redundantes concurrentes fue confirmado y corregido: antes dos corridas reportaban `enriched=1` y generaban 2 auditorías; ahora una enriquece, la otra revalida bajo lock y cuenta como MATCH, con **1 sola auditoría**.
- El código `00034` reveló una **incidencia histórica real de correlación**: la persona `P0000001884` tiene dos `SocCod` (`00034` con 32 cuotas 1982–2013 y `04116` con 5 cuotas 2015–2018); las 5 filas locales están etiquetadas con `institutional_code=00034` pero **pertenecen a 04116**. No es un error del endpoint v2 ni del conciliador; es un defecto técnico del espejo histórico y de la vinculación doble.
- No se modificó `00034`. La incidencia queda **detectada, aislada y documentada**; el cierre global permanece **PARTIAL** hasta corregirla con autorización.

---

## 2. Contrato v2 definitivo

`GET /integraciones/afi/v2/cuotas-socios/asociados/{socCod}/estado`

Identidad: `orgCod`, `socCod`, `socPagIte`, `tipoLineaOriginal`, `numeroCuotaFuncional`, `estadoAsociado`, `codigoPersona`.
Financiero: `importeOriginal`, `importeAbonado`, `saldoPendiente`, `monedaOriginal`, `monedaNormalizada`, `estadoFinanciero` (`PAGADA/PARCIAL/PENDIENTE/EXONERADA/ANULADA/DESCONOCIDA`).
Periodo: `anio`, `periodoInicio/Fin` (aun pendiente), `periodoInicioOriginal/FinOriginal`.
Contable: `estadoContable`, `documentoTipo/Serie/Numero/Fecha`, `fechaPago` (solo si verificable), `referenciasServiciosContables`.
Trazabilidad: `sistemaOrigen`, `versionContrato`, `fechaConsulta`, `estadoLegacy`, indicadores de calidad y `clasificacionDatosDesconocidos`.

La PK real se respeta: `OrgCod + SocCod + SocPagIte`; `SocPagTip` es atributo, no PK.

---

## 3. Ejemplos reales anonimizados

| Caso | `SocCod` | `SocPagIte` | Importe | Abonado | Saldo | Moneda | Estado financiero | Periodo |
|---|---:|---:|---:|---:|---:|---|---|---|
| Pagada histórica | `00205` | 1 | 50.0000 | 50.0000 | 0.0000 | USD | PAGADA | 1954 |
| Pendiente* | `00034*` | — | 150.0000 | 0.0000 | 150.0000 | PEN | PENDIENTE | 2015 |
| Cero sin evidencia | `00205` | 75 | 0.0000 | 0.0000 | 0.0000 | PEN | DESCONOCIDA | 2026 |

Los importes se conservan con 4 decimales; los `NULL` no se convierten en cero.

\* Fila local etiquetada `00034`; por la incidencia de correlación descrita en §12, el dato pertenece al `SocCod` `04116`.

---

## 4. Endpoints

| Método | Ruta | Uso |
|---|---|---|
| GET | SIE `/integraciones/afi/v2/cuotas-socios/asociados/{socCod}/estado` | Contrato v2 autenticado, solo lectura |
| GET | `/api/afiliaciones/quotas/financial/summary` | Resumen local por moneda |
| GET | `/api/afiliaciones/quotas/financial/reconciliation` | Conciliación SIE v2 vs local |
| POST | `/api/afiliaciones/quotas/financial/backfill/preview` | Preview sin escrituras |
| POST | `/api/afiliaciones/quotas/financial/backfill/execute` | Backfill controlado (flag + permiso `sync:quotas`) |
| GET | `/api/afiliaciones/quotas/financial/backfill/runs` | Historial de corridas |

El endpoint v1 existente se mantiene sin cambios.

---

## 5. Archivos modificados en SIE

- `dto/EstadoFinancieroV2Response.java`, `dto/CuotaFinancieraV2Response.java`, `dto/ServicioContableV2Response.java`.
- `model/CuotaFinanciera.java`, `model/ServicioContable.java`.
- `repo/CuotaFinancieraRepository.java`.
- `service/CuotaFinancieraEstadoCalculator.java`, `service/CuotaFinancieraService.java`.
- `resource/IntegracionCuotasFinancierasV2Resource.java`.
- `JerseyApplication.java` (registro).
- Pruebas: `CuotaFinancieraEstadoCalculatorTest.java` (14), `CuotaFinancieraServiceTest.java` (3).

El WAR v2 se compiló y desplegó en el backend SIE **local**; se guardó respaldo del WAR anterior.

---

## 6. Archivos modificados en Afiliaciones

- `prisma/schema.prisma`, migración `20261203170000_add_quota_financial_v2`.
- `modules/afiliaciones/associates-integration/Models/AssociateIntegration.ts`, `Clients/AssociatesApiClient.ts`, `Clients/AssociatesApiError.ts`.
- `modules/afiliaciones/quotas/Config/QuotaFinancialConfig.ts`.
- `Services/QuotaNormalizer.ts`, `QuotaIdentityResolver.ts` (uso), `QuotaSieClient.ts`, `QuotaFinancialPlanner.ts`, `QuotaFinancialIngestionService.ts`, `QuotaFinancialBackfillService.ts`, `QuotaFinancialReconciliationService.ts`, `QuotaFinancialSummaryService.ts`, `quotaFinancialApi.ts`.
- `Repositories/PrismaQuotaRepository.ts`, `PrismaQuotaFinancialBackfillRepository.ts`, `quotaRepositoryMappers.ts`, interfaces.
- `Models/QuotaModels.ts`, `QuotaAdmin.ts`, `QuotaFinancialBackfill.ts`, `QuotaErrors.ts`.
- `Components/QuotaFinancialReconciliationView.tsx`, `QuotaFinancialDetailModal.tsx`, `QuotasHistoryView.tsx`, `quotaUi.ts`; `Views/QuotasWorkspace.tsx`; página de Cuotas.
- `app/api/afiliaciones/quotas/financial/**`.
- Pruebas nuevas: **7 archivos / 33 pruebas**.
- Scripts locales de diagnóstico/backfill/concurrencia/visual.
- `.env.example` y `.env.local` (flags; local únicamente).

---

## 7. Modelo Prisma

`AssociateQuota` ampliado de forma aditiva con: `orgCode`, `socCod`, `socPagIte`, `quotaType`, `originalAmount Decimal(12,4)`, `originalCurrency`, `currencyNormalized`, `paidAmount Decimal(12,4)`, `balanceAmount Decimal(12,4)`, `financialStatus`, `documentTypeCode`, `documentDate`, `legacyKey` único, `contractVersion`, `serviceReferences`, `financialDataQuality`, `financialEnrichedAt`.

`QuotaFinancialBackfillRun` registra modo, estado, checkpoint, contadores, issues y resumen. No se creó una segunda tabla de cuotas.

---

## 8. Migración aplicada

`prisma migrate deploy` aplicó `20261203170000_add_quota_financial_v2` (aditiva: enum, columnas nullable, índices, tabla de corridas). `prisma validate` y `prisma generate` OK. No se usó `migrate reset` ni `db push`.

---

## 9. Estrategia de identidad legacy

- `legacyKey = SIE|orgCode|socCod|socPagIte` (único, nullable para v1).
- `sourceKey` v1 se conserva; para filas nuevas no-C se usa la clave legacy como sourceKey.
- El planificador busca por `legacyKey`, luego `fallbackSourceKey` v1, luego identidad natural (`código+año+concepto+número`); si hay múltiples candidatos, `IDENTITY_CONFLICT`.
- No se regeneraron sourceKeys existentes ni se eliminaron registros.

---

## 10. Resultado del backfill

| Corrida | Códigos | Encontradas | Enriquecidas | Insertadas | Ambigüedades | Faltan target | Faltan source |
|---|---:|---:|---:|---:|---:|---:|---:|
| 1 (`00205`) | 1 | 73 | 73 | 0 | 0 | 0 | 0 |
| 2 (idempotente) | 1 | 73 | 0 | 0 | 0 | 0 | 0 |
| 3 (lote 5) | 5 | 355 | 282 | 0 | 0 | 0 | 0 |
| 4 (idempotente) | 5 | 355 | 0 | 0 | 0 | 0 | 0 |
| 5–6 (`00034`) | 1 | 32 | 0 | 0 | 0 | 32 | 5 |

- Total v2 enriquecido: **355 / 89.995** (cobertura piloto 0,39 %).
- No se ejecutó backfill masivo.
- Las corridas 5–6 quedaron `PARTIAL` como evidencia de la incidencia `00034`.

---

## 11. Registros enriquecidos

Los 355 registros tienen `contract_version='v2'`, `legacy_key` único, importes original/abonado/saldo, moneda normalizada, periodo (incluido pendiente), documento cuando existe y calidad financiera. Se preservaron `source_key`, `person_id` y `institutional_code`; `amount`/`currency`/`accounting_status` se alinearon al valor financiero v2.

---

## 12. Incidencias financieras

### `00034/04116` — causa raíz

- SIE: persona `P0000001884` tiene dos `SocCod`:
  - `00034`: 32 cuotas `C`, años 1982–2013, estado `X`.
  - `04116`: 5 cuotas (`I` 1 + `C` 4), años 2015–2018, estado `X`.
- Local: 5 filas con `institutional_code=00034`, años 2015–2018, `legacy_key=null`, `contract_version=null`.
- `sie_associate_records`: **ambos** `00034` y `04116` están `LINKED` al mismo `person_id 5673` (inconsistencia de doble vínculo).
- Comparación:
  - v2 `00034`: 32 cuotas, **0** `fallbackSourceKey` coinciden con las 5 locales.
  - v2 `04116`: 5 cuotas, **5/5** `fallbackSourceKey` coinciden con las 5 locales.
  - `codigoPersona` es el mismo (`P0000001884`).
- **Causa raíz:** error histórico de correlación/etiquetado en el espejo: las 5 cuotas de `04116` se guardaron con `institutional_code=00034` (código antiguo), y además existen dos códigos `LINKED`. **No es un error de identidad de persona, ni una diferencia de snapshot, ni un bug del conciliador.** El endpoint v2 y el conciliador detectan y aíslan correctamente.
- **No se modificó `00034`.** Reparación propuesta (requiere autorización): reetiquetar/reingresar las 5 cuotas bajo `04116`, resolver el doble `LINKED` y volver a conciliar ambos códigos.

---

## 13. Reincorporaciones

Se preservan las obligaciones por `SocCod`; no se fusionan. El caso `00034/04116` demuestra la necesidad de resolver el código vigente y la historia antes de ampliar el backfill. La política de asignación de códigos no se modificó.

---

## 14. Conciliación

- Lote de 5 códigos: **355 MATCH, 0 diferencias, 0 sin explicar**.
- `00034`: 32 `MISSING_IN_TARGET`, 5 `MISSING_IN_SOURCE`, explicados por la correlación cruzada `00034/04116`.
- No se usa `SNAPSHOT_DIFFERENCE` sin evidencia. No se suman PEN y USD.
- No se declara conciliación global completa.

---

## 15. Validaciones visuales

Capturas en `reports/sie-quotas-financial-02/`:

- `01-conciliacion-resumen.png`: resumen por moneda, 355 cuotas v2, desconocidas e inconsistentes separadas.
- `02-conciliacion-resultado.png`: conciliación con conteos.
- `03-backfill-preview.png`: preview sin escrituras.
- `04-detalle-financiero.png`: modal v2 con importe original/abonado/saldo, moneda, periodo, estados, documento e indicadores; ceros con badge y desconocidos como “Dato no disponible”.
- `05-filtro-moneda.png`: filtro por moneda.
- `06-permisos-readonly.png`: rol `GERENCIA_GENERAL` ve Conciliar/Preview, **no** Ejecutar backfill.

Sin errores de página. Los 403 de alertas operativas son preexistentes y ajenos a Financiero.

---

## 16. Pruebas ejecutadas

| Suite | Resultado |
|---|---|
| SIE calculadora + servicio | **17/17** |
| SIE compilación/package | OK |
| Afiliaciones nuevas financieras | **33/33** |
| Typecheck | OK |
| Lint | OK |
| Suite completa Afiliaciones | **339 archivos / 2.952 pruebas**, 10 skipped |
| Build producción local | OK |
| Visual autenticada | 6 capturas, 0 errores |

---

## 17. Resultados de concurrencia

**Defecto observado:** dos ejecuciones simultáneas de la misma cuota reportaban `enriched=1` cada una, con 2 auditorías y actualización redundante.

**Corrección:** en `applyFinancialPlan` se bloquea la fila (`SELECT ... FOR UPDATE`) y se revalida dentro de la transacción; si ya está v2 con misma `legacyKey` y sin diferencias, cuenta `unchanged` y no escribe ni audita.

**Resultado posterior (`concurrency-rollback.json`):**

- Corrida A: `enriched=1`, `matched=0`.
- Corrida B: `enriched=0`, `matched=1`.
- Auditorías: **1**.
- Filas: **1**, `legacy_key` **1**.
- Conciliación: **MATCH 1**, 0 diferencias.
- Rollback forzado: `10.0000 → 10.0000` sin cambio.
- Fila sintética, corridas y auditoría de prueba eliminadas.

---

## 18. Resultado del build

`npm run build` finalizó correctamente (Next.js 16.4.3/Turbopack). El backend SIE compiló y las pruebas afectadas pasaron.

---

## 19. Compatibilidad v1/v2

- Endpoint v1 intacto.
- `planQuotaUpsert` no degrada una cuota v2 con una respuesta v1; las pruebas de compatibilidad v1/v2 pasan.
- Las cuotas v1 no enriquecidas permanecen con datos financieros `NULL` (no se asume cero).
- La sincronización v2 no duplica: usa `legacyKey`/`sourceKey` y `sourceKey` existente.

---

## 20. Integridad de otros módulos

- **109 tarifas intactas**; checksum `c4b4f3a726d25b73f9b3b219e541a0fc`.
- No se modificaron pagos, facturación, carnet, estados de asociados ni vinculación institucional.
- No se generaron cuotas nuevas, pagos ni comprobantes.
- No se escribió en SQL Server (solo `SELECT`); el WAR local se desplegó con respaldo.
- No se ejecutaron commits ni push.
- Cuentas QA `qa.financial.local` y `qa.financial.readonly` desactivadas (`INACTIVE`).
- Servidor Afiliaciones detenido.
- `associate_quotas`: 89.995; v2: 355; sintéticas: 0.

---

## 21. Riesgos pendientes

1. **`00034/04116`**: correlación histórica errónea y doble vínculo; requiere reparación autorizada. Mantiene el cierre global en PARTIAL.
2. **Cobertura histórica**: 355/89.995 (0,39 %); el resto sigue v1/desconocido. No se declara cobertura completa.
3. **V1 puede seguir alimentando el espejo**: el guard v2 impide degradar cuotas v2, pero el histórico v1 sigue siendo incompleto.
4. **Fuente SIE vía HTTP local**: correcta para LOCAL; para producción se requiere el conector/contrato soportado.
5. **Doble `LINKED`**: la política de código vigente debe resolverse antes de ampliar el backfill.
6. **Anulaciones**: `ANULADA` no se infiere desde `AMSOC30`; se mantiene `DESCONOCIDA` cuando no hay evidencia.

---

## 22. Criterios para la siguiente fase

1. Autorizar y ejecutar la reparación controlada de `00034/04116` (reetiquetar/reingresar las 5 cuotas bajo `04116`, resolver doble `LINKED`).
2. Volver a conciliar ambos códigos y exigir 0 diferencias en las 5 cuotas de `04116` y en las 32 de `00034`.
3. Ampliar el backfill por lotes controlados, con preview y checkpoint, sin ejecución masiva no supervisada.
4. Mantener los flags `QUOTA_FINANCIAL_V2_ENABLED`/`QUOTA_FINANCIAL_BACKFILL_ENABLED` apagados fuera de LOCAL.
5. No iniciar generación nativa de cuotas ni motor de elegibilidad sin autorización.

---

## Dictamen final

- **Implementación financiera v2: VALIDADA.** Contrato, endpoint, modelo, migración, sincronización, backfill, conciliación, UI, permisos, flags, concurrencia, rollback, suite completa y build local aprobados.
- **Cobertura del enriquecimiento histórico: PARCIAL.** Piloto de 355 cuotas sobre 89.995; no es cobertura total.
- **Incidencias de datos pendientes:** `00034/04116` es un defecto técnico histórico de correlación/etiquetado y doble vínculo, correctamente detectado y aislado; no es un defecto del contrato v2. No se corrigió por la restricción de no modificar `00034`.

**Dictamen global de la fase: `SIE-QUOTAS-FINANCIAL-02-LOCAL-PARTIAL`.** Se mantiene PARTIAL hasta corregir la correlación histórica `00034/04116` y ampliar la cobertura con autorización. No se declara conciliación global completa.
