# CUOTAS-01 — Contrato funcional de cuotas

| | |
|---|---|
| Versión | 0.1 (documento de migración; no implementado) |
| Fecha | 2026-12-03 |
| Fuentes | SIE 2.0 (`C:\xampp\htdocs\sistema-eventos`), base local `siemax3`, informe `docs/SIE-QUOTAS-AUDIT-01.md` |
| Estado | Contrato de referencia para Afiliaciones; no reemplaza al SIE hasta el cutover |
| Regla de oro | Una regla solo es definitiva si está **VERIFIED** o aprobada por negocio. **PROPOSED** no se implementa sin aprobación. |

## Leyenda de clasificación

| Clasificación | Significado |
|---|---|
| **VERIFIED** | Confirmada en código, catálogo o datos de solo lectura. Es el comportamiento actual. |
| **PROPOSED** | Mejora técnica/funcional propuesta para Afiliaciones. No es una regla vigente. |
| **BUSINESS_DECISION_REQUIRED** | Requiere aprobación administrativa antes de implementar. No se asume nada. |

---

## 1. Identidad y claves

| Regla | Clasificación | Evidencia / nota |
|---|---|---|
| La organización es `OrgCod='001'` en las tablas de socios. | VERIFIED | `SocioRepository.java:40`; datos locales |
| El identificador institucional de la persona es `SocCod` (5 dígitos con ceros, `char(10)`). | VERIFIED | `SocioRepository.java:22-30`; `docs/ASOCIADOS-CONTRATO.md` |
| El ítem de cuota es `SocPagIte`, correlativo continuo por socio (incluye inscripción, cuota, reingreso y tipo 5). | VERIFIED | `AMSOC30` PK `(OrgCod,SocCod,SocPagIte)`; `SocioRepository.java:281-295` |
| El “número de cuota” funcional (`numero`) es un correlativo **solo de tipo C**, calculado, y **no** es `SocPagIte`. | VERIFIED | `AsociadoService.java:156-189`; `CuotaEstadoResponse.java` |
| Una persona puede tener varios `SocCod` (reincorporaciones): 346 personas en la base local. | VERIFIED | §8.1 del informe; `SocioRepository.buscarPorDocumento` |
| El SIE resuelve a la persona por documento y toma el **último `SocCod`** (orden por `SocCod` descendente). | VERIFIED | `SocioRepository.java:52-78,98-117` |
| Afiliaciones impide que una persona tenga dos códigos vinculados (`CONFLICT_PERSON_ALREADY_LINKED`). | VERIFIED | `SieActiveCodeSyncService.ts:78-100` |
| La creación exige **un solo** `externalCode` no vacío; si hay más de uno o un `CONFLICT`, responde 409. | VERIFIED | `QuotaCreationService.ts:145-154` |
| El `sourceKey` local usa `provider\|personIdentityHash\|concept\|year\|quotaNumber`; **no incluye `SocCod` ni `SocPagIte`**. | VERIFIED | `QuotaIdentityResolver.ts:82-105` |
| Para reincorporados, definir cuál `SocCod` es el vigente y si la historia del código anterior se conserva en el espejo. | BUSINESS_DECISION_REQUIRED | Ver §4.2 del informe y §12 de este contrato |
| Incorporar `SocCod` y `SocPagIte` como claves de correlación en el contrato/espejo. | PROPOSED | Necesario para conciliar por `SocCod`+`SocPagIte` |

---

## 2. Estados de asociados elegibles

| Estado (`SocStatus`) | Nombre | ¿Elegible para cuota individual? | Clasificación |
|---|---|---|---|
| `A` | Activo | Sí | VERIFIED |
| `E` | Estudiante | Sí | VERIFIED |
| `V` | Vitalicio | No | VERIFIED |
| `H` | Honorario | No | VERIFIED |
| `T` | Adherente (persona) | No; los adherentes son empresas (`AMSAD10`) | VERIFIED |
| `X` | Separado | No | VERIFIED |
| `R` | Renunciante | No | VERIFIED |
| `F` | Fallecido | No | VERIFIED |
| `U` | Anulado | No | VERIFIED |

Evidencia: `ProcesoCuotasService.java:318-319`; `GeneracionCuotasRepository.java:60,125`; `CuotasSocioResource.java:312-314`; `docs/ASOCIADOS-CONTRATO.md:197-213`; `docs/ADHERENTES-DISENO.md`.

**No existen como estados persistidos:** “suspendido”, “inactivo”. “Recién incorporado” y “reincorporado” son situaciones derivadas, no `SocStatus`. No inventar códigos nuevos.

---

## 3. Tipos de membresía y de cuota

| Concepto | Regla | Clasificación | Evidencia |
|---|---|---|---|
| Tipo de membresía | `AMSOC10.SocStatus` (A/E/T/V/H/F/R/X/U) | VERIFIED | Catálogo |
| Tipo de línea de cuota | `AMSOC30.SocPagTip`: `I` inscripción, `C` cuota, `R` reingreso, `5` tipo no documentado | VERIFIED | Catálogo; datos locales |
| Concepto expuesto por SIE | `C` → `CUOTA`; **todo lo demás** (`I`, `R`, `5`) → `INSCRIPCION` | VERIFIED | `AsociadoService.java:171-175` |
| Tipo 5 | 224 filas, importe 0, 2019-2026; no generado por este módulo | VERIFIED (existencia) / BUSINESS_DECISION_REQUIRED (significado) | Datos locales |
| Reingreso `R` | 3 filas; el reingreso documentado crea `SocCod` nuevo con `I`+`C`, no `R` | VERIFIED | Datos locales; `AsociadoAltaService` |
| Exponer el tipo real de línea (`I/C/R/5`) en el contrato | PROPOSED | Evita que `R`/`5` se confundan con inscripción |

> No usar `membershipType` como si identificara una tarifa: es un estado/inferencia, no una variante tarifaria. Ver `TARIFAS-MODEL-PROPOSAL.md`.

---

## 4. Períodos de membresía

| Regla | Clasificación | Evidencia |
|---|---|---|
| El período es **anual**. | VERIFIED | `ProcesoCuotasService.java:280-281,395-396` |
| `inicio = fin de la última cuota C + 1 día`. | VERIFIED | `ProcesoCuotasService.java:280,337-338,395` |
| `fin = inicio + 1 año − 1 día`. | VERIFIED | `ProcesoCuotasService.java:281,339,396` |
| `año de la cuota = año del inicio`. | VERIFIED | `ProcesoCuotasService.java:282,340` |
| No se generan períodos anteriores por encadenamiento; un atraso se recupera de a un período por corrida. | VERIFIED | `ProcesoCuotasService.java:280-282`; proceso diario |
| El importe de la cuota **no se prorratea**; el prorrateo es de las líneas de servicio al cruzar el 31-dic. | VERIFIED | `AsociadoService.java:432-458` |
| Compartir `SocPagAni` no implica duplicado: puede haber dos períodos anuales distintos en el mismo año calendario. | VERIFIED | Datos locales (2 socios, 4 filas); §8.4 del informe |
| Se permiten cuotas de años futuros (individual). | VERIFIED | `ProcesoCuotasService.java:323-340,368-375` |
| El proceso automático solo anticipa hasta el 31-dic del año en curso. | VERIFIED | `ProcesoCuotasService.java:78-80,135,213` |
| No hay selección de período ni saltos: siempre el siguiente. | VERIFIED | `ProcesoCuotasService.planNueva` |
| Exigir período esperado en toda creación integrada y rechazar si el período calculado difiere. | PROPOSED | Ver §19 |
| Definir si se permiten dos cuotas del mismo período (no debería) y su unicidad. | BUSINESS_DECISION_REQUIRED | Ver §19 y conciliación |

---

## 5. Cuotas anticipadas

| Regla | Clasificación | Evidencia |
|---|---|---|
| “Anticipada” = el socio ya tiene cuota más allá del 31-dic del año en curso. | VERIFIED | `ProcesoCuotasService.java:327`; `NuevaCuotaResponse.anticipada`; PRD §23.1 |
| La creación individual anticipada está permitida para A/E, aunque el proceso masivo no anticipe más allá del 31-dic. | VERIFIED | `ProcesoCuotasService.java:323-340`; PRD §23.1 |
| Una cuota anticipada **no se crea** si el socio ya tiene 3 o más cuotas sin pagar (para no pasar a Separado). | VERIFIED | `ProcesoCuotasService.java:331-334` |
| La cuota vigente (no anticipada) se crea con hasta 3 pendientes; con 4 o más no. | VERIFIED | `ProcesoCuotasService.java:329-330`; `GeneracionCuotasRepository.java:45` |
| Conservar la regla de anticipadas en Afiliaciones. | PROPOSED (replicar) | Debe decidirse el límite de años |
| Límite de años anticipables y aprobación requerida. | BUSINESS_DECISION_REQUIRED | Hoy no hay límite explícito salvo pendientes |

---

## 6. Morosidad

| Regla | Clasificación | Evidencia |
|---|---|---|
| “Sin pagar” = cuota `C` con `SocPagSdo > 0` y sin documento (`RTRIM(ISNULL(SocPagDPv,''))=''`). | VERIFIED | `GeneracionCuotasRepository.java:48-50` |
| Con **más de 3** cuotas sin pagar, el socio A/E pasa a Separado y no se le genera cuota ni servicio. | VERIFIED | `GeneracionCuotasRepository.java:45,119-126`; `GeneracionCuotasService.java:96-131`; `ProcesoCuotasService.java:205-208` |
| Con 3 o menos, se le puede generar la cuota. | VERIFIED | `ProcesoCuotasRepository.java:49`; `GeneracionCuotasRepository.java:65` |
| El proceso diario separa **antes** de crear cuotas. | VERIFIED | `ProcesoCuotasService.java:205-213` |
| El servicio masivo excluye a los socios con más de 3 pendientes. | VERIFIED | `GeneracionCuotasRepository.java:67`; `GeneracionCuotasService.java:56-58` |
| “Pendiente” de saldo **no** es lo mismo que “sin documento”: una cuota puede no tener documento y tener saldo 0, o tener documento y saldo. | VERIFIED | `AsociadoService.java:172-188`; `DocumentoRepository.java:227-239` |
| No usar `estadoContable=Pendiente` como sinónimo de impago. | VERIFIED | `QuotaNormalizer.ts:149-155`; §8.3 del informe |

---

## 7. Separación de asociados

| Regla | Clasificación | Evidencia |
|---|---|---|
| Separar = `AMSOC10.SocStatus='X'`, `SocFecSep=hoy`, auditoría (`SocFchUpd/SocUsrUpd/SocEstUpd/SocHorUpd`). | VERIFIED | `GeneracionCuotasRepository.java:147-161` |
| Se revalida dentro de la transacción que siga A/E y con >3 pendientes. | VERIFIED | `GeneracionCuotasRepository.java:150-152` |
| Cada socio va en su transacción y deja `ATLOG10` (`CUOTAS_SEPARADO`). | VERIFIED | `GeneracionCuotasService.java:105-124` |
| La separación no borra cuotas ni deuda. | VERIFIED | No hay DELETE; solo cambio de estado |
| ¿La separación debe seguir siendo automática en Afiliaciones o requerir aprobación? | BUSINESS_DECISION_REQUIRED | Política administrativa |
| ¿Se permite reactivar un Separado? | BUSINESS_DECISION_REQUIRED | Hoy solo reingreso con nuevo `SocCod` |

---

## 8. Numeración

| Regla | Clasificación | Evidencia |
|---|---|---|
| `SocPagIte = MAX(SocPagIte)+1` por socio, con `UPDLOCK, HOLDLOCK`. | VERIFIED | `SocioRepository.java:281-295` |
| `ParRItem = MAX(ParRItem)+1` por `EntCod` en `ATESR10`, con `UPDLOCK, HOLDLOCK`. | VERIFIED | `ServicioSocioRepository.java:81-99` |
| `numero` funcional = correlativo de `C` en orden de `SocPagIte`, sin contar `I`/`R`/`5`; se calcula, no se persiste. | VERIFIED | `AsociadoService.java:156-189` |
| No existe secuencia atómica ni `UNIQUE` natural de cuota por período. | VERIFIED | Catálogo SQL (`sys.indexes`); §7.1 del informe |
| Reemplazar `MAX+1` por secuencia/tabla con `UNIQUE` en Afiliaciones. | PROPOSED | Evita colisiones |
| ¿Se conserva `SocPagIte` como número visible o se usa el `numero` funcional? | BUSINESS_DECISION_REQUIRED | Compatibilidad con SIE/documentos |

---

## 9. Monedas

| Regla | Clasificación | Evidencia |
|---|---|---|
| Monedas reales: `MonCod` `S/.` y `US$`; hay 5 filas con moneda inválida (`2`, vacío) en la base local. | VERIFIED | Datos locales; `QuotaNormalizer.ts:12` |
| El proceso automático fuerza `S/.` al crear la cuota. | VERIFIED | `ProcesoCuotasService.java:292` |
| La creación individual copia la moneda de la última cuota (`US...` → `US$`, resto `S/`). | VERIFIED | `ProcesoCuotasService.java:341-342,397-399` |
| El alta de asociado usa `S/.` fijo. | VERIFIED | `AsociadoAltaService.java:45,227,233` |
| No sumar importes de distintas monedas como equivalentes. | VERIFIED (regla de negocio) | Informe §8; conciliación |
| ¿El proceso nativo debe respetar la moneda de la última cuota o normalizar a soles? | BUSINESS_DECISION_REQUIRED | Hoy hay divergencia |
| Normalizar o rechazar monedas inválidas en el espejo. | PROPOSED | Datos locales |

---

## 10. Tarifas

| Regla | Clasificación | Evidencia |
|---|---|---|
| `ABTSO10` tiene una fila por año (`TarAnno` PK): Activo, colaborador, estudiante y EG. | VERIFIED | Catálogo; `TarifaSocioRepository.java` |
| Moneda de tarifa: `S/.` en el mantenimiento. | VERIFIED | `TarifaSocioRepository.java:20,82-87` |
| Activo > 0; colaborador opcional y ≤ Activo; estudiante ≥ 0. | VERIFIED | `TarifaSocioService.java:170-190` |
| No se elimina el año actual/pasado ni un año con cuotas. | VERIFIED | `TarifaSocioService.java:142-159` |
| No hay versionado de importes; solo `ATLOG10` de la acción. | VERIFIED | `TarifaSocioService.java:119-138` |
| La generación automática usa la tarifa del año; la individual copia la última cuota y valida tarifa para Activo. | VERIFIED | `ProcesoCuotasService.java:341-355,544-556` |
| Diferenciar tarifa estándar de colaborador sin depender solo de `membershipType`. | PROPOSED | Ver `TARIFAS-MODEL-PROPOSAL.md` |
| Preservar importes históricos y el identificador legacy (`TarAnno`). | PROPOSED | Ver modelo propuesto |
| ¿Afiliaciones administra tarifas o solo las replica? | BUSINESS_DECISION_REQUIRED | Fase 1 |
| ¿La tarifa colaborador se mantiene como variante separada? | VERIFIED (existe) / BUSINESS_DECISION_REQUIRED (política) | `TarMontCol` |

---

## 11. Conceptos de cuotas

| Concepto | Regla | Clasificación |
|---|---|---|
| Cuota de membresía | `SocPagTip='C'`, período anual, importe y moneda de la cuota | VERIFIED |
| Inscripción | `SocPagTip='I'`, sin período (centinela 1753), pago único | VERIFIED |
| Reingreso | `SocPagTip='R'` existe en datos, pero el alta de reingreso usa `I`+`C` con nuevo `SocCod` | VERIFIED |
| Tipo 5 | Existe (224 filas, importe 0), sin documentación | VERIFIED (existencia) / BUSINESS_DECISION_REQUIRED (regla) |
| Cuota extraordinaria | No hay concepto propio documentado; no inventarlo | BUSINESS_DECISION_REQUIRED |
| Cuota de incorporación | Es la inscripción (`I`) al alta; no es una cuota `C` | VERIFIED |
| Cuota de reincorporación | Se crean `I`+`C` con nuevo `SocCod` | VERIFIED |
| Concepto “CUOTA” en el espejo | Solo `C`; `R`/`5` se mapean a `INSCRIPCION` | VERIFIED (limitación) / PROPOSED (corregir) |

---

## 12. Cuotas de incorporación

| Regla | Clasificación | Evidencia |
|---|---|---|
| El alta crea inscripción `I` + cuota `C` + servicios de ambas. | VERIFIED | `AsociadoAltaService.java:225-235` |
| La inscripción no tiene período (`1753-01-01`). | VERIFIED | `SocioRepository.java:392-393` |
| El alta desde SOC permite modificar importes de inscripción/cuota; el Activo solo puede usar tarifa estándar/colaborador o 0. | VERIFIED | `AsociadoAltaService.java:181-192` |
| El alta no actualiza `SocFFMem` (se actualiza al pagar). | VERIFIED | `AsociadoAltaService.java:28-34`; PRD §27 |
| La inscripción es un cobro único; no se repite en renovaciones. | VERIFIED | `AsociadoService.java:336-342` |

---

## 13. Cuotas de reincorporación

| Regla | Clasificación | Evidencia |
|---|---|---|
| Solo reingresan personas cuyo último `SocCod` está `X`, `R` o `U`. | VERIFIED | `AsociadoAltaService.java:42-43,202-209` |
| Se crea un **nuevo `SocCod`** (correlativo), nueva clave web, `I`+`C` y servicios. | VERIFIED | `AsociadoAltaService.java:216-235` |
| El código anterior no se modifica; conserva su historia y deudas. | VERIFIED | `AsociadoAltaService.java:33-34`; PRD §27.1 |
| Un `SocCod` nuevo implica dos filas en `AMSOC10` para la misma persona. | VERIFIED | Datos locales: 346 personas |
| Definir el código vigente para cuotas y cómo representar la historia del código anterior en el espejo. | BUSINESS_DECISION_REQUIRED | Ver §1 y conciliación |
| Afiliaciones debe permitir crear cuotas del código vigente sin bloquear por múltiples códigos. | PROPOSED | Hoy responde 409 |

---

## 14. Servicios contables (`ATESR10`)

| Regla | Clasificación | Evidencia |
|---|---|---|
| Cada cuota se factura como servicio `TipEvCod=4`, `EvenCod=1`, `TipSerCod=28`, `EntTip='P'`. | VERIFIED | `CuotaSocioRepository.java:26-28`; `ServicioSocioRepository.java:28-30` |
| `SerCod` se resuelve por estado, año y variante (estándar/colaborador) contra `AMSRV10`. | VERIFIED | `AsociadoService.java:518-545` |
| Si el período cruza el 31-dic, se generan **dos líneas** `ATESR10` que suman el importe de la cuota. | VERIFIED | `AsociadoService.java:432-458` |
| Los datos contables/SAP salen de `ATSRV20` por `SerCod`. | VERIFIED | `ServicioSocioRepository.java:49-79` |
| `AMSOC30.SocParRIte`/`SocParRIte2` enlazan la cuota con sus líneas. | VERIFIED | `GeneracionCuotasRepository.java:234-243` |
| La **generación masiva de servicios** completa `ATESR10` de cuotas existentes; no crea cuotas. | VERIFIED | `GeneracionCuotasService.java`; §7.5 del informe |
| La **generación masiva de nuevas cuotas** no existe como tal; el proceso diario crea de a una por socio. | VERIFIED | `ProcesoCuotasService.java:268-305` |
| Mantener la separación “servicio contable” vs “cuota” en el diseño nativo. | PROPOSED | Evita mezclar responsabilidades |

---

## 15. Pagos parciales

| Regla | Clasificación | Evidencia |
|---|---|---|
| `AMSOC30.SocPagICu` = importe; `SocPagACt` = abonado; `SocPagSdo` = saldo. | VERIFIED | Catálogo `AMSOC30` |
| El flujo de documento/pago actual salda la línea completa (`ACt=ICu`, `Sdo=0`) y registra `SocPagDFc`. | VERIFIED | `DocumentoRepository.java:227-239` |
| La anulación revierte a `Sdo=ICu`, `ACt=0` y recalcula `SocFFMem`/`SocUltPag`. | VERIFIED | `AnulacionVoucherRepository.java:129-149` |
| El endpoint `GET /asociados/estado` **no expone** `SocPagACt` ni `SocPagSdo`; solo `monto`, `estadoContable`, `fechaPago`, documento. | VERIFIED | `CuotaEstadoResponse.java`; `AsociadoService.java:166-189` |
| No calcular saldos históricos por aproximación (`ICu − ACt` solo si ambos vienen de la fuente). | VERIFIED (regla de auditoría) | §8.3 del informe |
| Exponer importe original, abonado y saldo reales en el contrato. | PROPOSED | Ver `FINANCIAL-CONTRACT-PROPOSAL.md` |
| ¿Se admiten pagos parciales en Afiliaciones o solo en SIE? | BUSINESS_DECISION_REQUIRED | Fuera de alcance inicial |

---

## 16. Facturación

| Regla | Clasificación | Evidencia |
|---|---|---|
| Una cuota se factura generando voucher (`ATVOE10/20`) y documento (`ATDOG10/20`). | VERIFIED | `docs/CUOTAS-ASOCIADOS-PRD.md`; `DocumentoRepository` |
| `ParRStaFac`: `N` pendiente, `V` en voucher, `F` facturado. | VERIFIED | `CuotaSocioRepository.java:39-44`; PRD §3 |
| `estadoContable=Facturado` significa **tiene documento** (`DocGNro>0`), no que esté pagado. | VERIFIED | `AsociadoService.java:164,172-188` |
| `estadoContable=Pendiente` significa **sin documento**, no necesariamente impago. | VERIFIED | Ídem; `QuotaNormalizer.ts:149-155` |
| Una cuota puede estar pagada sin documento (p. ej. cortesía o dato legado) y facturada con saldo (anulación). | VERIFIED | Datos locales; §8.3 del informe |
| No confundir generación de cuota con facturación ni con pago. | VERIFIED | Informe §7.3 |
| ¿Afiliaciones asume facturación individual/grupal en el futuro? | BUSINESS_DECISION_REQUIRED | Fase 7 |
| Mantener la facturación en SIE durante la migración. | PROPOSED | Reduce riesgo |

---

## 17. Auditoría

| Regla | Clasificación | Evidencia |
|---|---|---|
| SIE registra acciones en `ATLOG10` (`CUOTAS_NUEVA`, `CUOTAS_PROCESO`, `CUOTAS_SERVICIOS`, `CUOTAS_SEPARADO`, `CUOTAS_INTERRUPTOR`, `SOCIOS_TARIFA`, etc.). | VERIFIED | `LogSeguridadRepository.java`; servicios |
| El detalle se recorta a 500 caracteres. | VERIFIED | `LogSeguridadRepository.java:26-39` |
| Afiliaciones registra `QUOTA_INDIVIDUAL_CREATE` / `..._REPLAYED` en su `auditLog`. | VERIFIED | `QuotaCreationService.ts:194-219` |
| Correlacionar auditoría de ambos sistemas por `correlationId`/`idempotencyKey`. | PROPOSED | Trazabilidad |
| No usar `ATLOG10` como almacén de idempotencia definitivo. | PROPOSED | Ver §19 |

---

## 18. Sincronización

| Regla | Clasificación | Evidencia |
|---|---|---|
| Afiliaciones sincroniza cuotas SIE→PostgreSQL por persona (`QuotaSyncService`). | VERIFIED | `QuotaSyncService.ts`; `associate_quotas` |
| La consulta usa `GET .../estado` por `SocCod` (si está vinculado) o por documento. | VERIFIED | `QuotaSyncService.queryCandidate`; `AssociatesApiClient` |
| `sourceKey` es único; el espejo no duplica por clave. | VERIFIED | `associate_quotas_source_key_key`; 89.995/89.995 |
| El espejo no tiene saldo, abonado, tipo/serie/fecha de documento ni `SocPagIte`. | VERIFIED | `prisma/schema.prisma:1826-1863` |
| El endpoint SIE **oculta** período y documento cuando la cuota está “Pendiente”. | VERIFIED | `AsociadoService.java:161-188` |
| El endpoint SIE **no expone** `SocPagSdo`/`SocPagACt`. | VERIFIED | `CuotaEstadoResponse.java` |
| Sincronizar por `SocCod`+`SocPagIte` y conservar período aunque no haya documento. | PROPOSED | Requiere ampliar contrato SIE |
| Las diferencias de conteo entre bases no prueban pérdida/duplicación. | VERIFIED (regla de auditoría) | §9.5 del informe; conciliación |

---

## 19. Reintentos e idempotencia

> Esta sección cubre dos aspectos distintos: **reintentos** (lecturas con backoff/circuito y escrituras sin reintento automático) e **idempotencia** (claves, intención/período y persistencia). No confundir “clave distinta” con “operación distinta”.

| Regla | Clasificación | Evidencia |
|---|---|---|
| El endpoint legacy `POST /cuotas-socios/asociados/{socio}/nueva-cuota` **no es idempotente**. | VERIFIED | `CuotasSocioResource.java:309-317`; `ProcesoCuotasService.crearCuotaSocio` |
| El endpoint de integración exige `idempotencyKey` `[A-Za-z0-9_-]{16,80}`. | VERIFIED | `ProcesoCuotasService.java:421-425` |
| Si la clave ya fue confirmada, devuelve la cuota existente (`idempotente=true`). | VERIFIED | `ProcesoCuotasService.java:437-447,484-511` |
| Si la clave se usó para otro socio, responde 409. | VERIFIED | `ProcesoCuotasService.java:491-493` |
| La idempotencia se guarda en `ATLOG10` (texto), sin tabla ni índice único. | VERIFIED | `LogSeguridadRepository.java` |
| Al crear con `esperadoInicio/Fin`, si el período calculado cambió, responde 409. | VERIFIED | `ProcesoCuotasService.java:469-482` |
| Una **clave nueva** no debe crear otra obligación para la **misma intención/período**; debe devolver la existente o 409. | PROPOSED | Corrige la corrección #9 de MIGRATION-00 |
| Guarda de período: no crear si ya existe una cuota con el mismo inicio/fin para el socio (o `UNIQUE(proveedor,persona,periodo)`). | PROPOSED | Evita doble obligación |
| Persistir idempotencia en tabla con `UNIQUE(idempotencyKey)` y `payloadHash`; conflicto si el payload difiere. | PROPOSED | Reemplaza `ATLOG10` |
| Las lecturas (`QuotaSieClient`) reintentan hasta 3 veces con backoff y circuito; las escrituras no reintentan solas. | VERIFIED | `QuotaSieClient.ts:61-135`; `QuotaCreationService.ts:261-276` |
| Tras timeout de creación, el estado es incierto: conciliar antes de reintentar. | VERIFIED | `SIE_OPERATION_UNCERTAIN`; `QuotaCreationModal.tsx:147-152` |
| Exigir `esperadoInicio`/`esperadoFin` en la integración (o derivar la intención del período). | BUSINESS_DECISION_REQUIRED | Contrato de integración |

---

## 20. Resumen de reglas por clasificación

| Clasificación | Cantidad aproximada | Ejemplos |
|---|---:|---|
| VERIFIED | 60+ | A/E elegibles, período anual, >3 separa, `SocPagIte=MAX+1`, FACTURADO≠PAGADO |
| PROPOSED | 18 | guarda de período, tabla de idempotencia, `SocCod`+`SocPagIte`, tarifa con variante, exponer saldo |
| BUSINESS_DECISION_REQUIRED | 14 | código vigente en reingreso, límite de anticipadas, moneda del proceso, propiedad de tarifas, alcance de facturación/pagos, numeración visible |

---

## 21. Decisiones abiertas que bloquean la implementación nativa

1. ¿Cuál es el `SocCod` vigente de una persona con múltiples códigos y cómo se conserva la historia del anterior?
2. ¿Se permite más de una cuota `C` en el mismo año? ¿Qué unicidad se exige?
3. ¿El proceso nativo respeta la moneda de la última cuota o normaliza a `S/`?
4. ¿Se mantiene “copiar la última cuota” o se unifica con “tarifa del año”?
5. ¿Hasta cuántos años se anticipa y con qué aprobación?
6. ¿La separación por >3 sigue siendo automática?
7. ¿Afiliaciones administra tarifas o solo las replica?
8. ¿Se exponen saldo/abonado/documento en el contrato SIE?
9. ¿Se exige período esperado en toda creación integrada?
10. ¿Afiliaciones asume facturación/pagos o permanecen en SIE?

**No se implementa ninguna regla PROPOSED sin aprobación.**
