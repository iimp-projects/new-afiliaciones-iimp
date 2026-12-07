# SIE-QUOTAS-FULL-MIGRATION-01 — Auditoría integral para la migración definitiva de cuotas

| | |
|---|---|
| Fecha | 2026-12-07 |
| Fase | Diagnóstico (sin APPLY, sin escrituras, sin despliegues) |
| Ambiente priorizado | LOCAL |
| Fuentes | Repo Afiliaciones + repo SIE 2.0 (`C:\xampp\htdocs\sistema-eventos`), PostgreSQL local, evidencia histórica de sincronización masiva (QA) |
| Evidencia | `reports/sie-quotas-full-migration-01/` |
| Dictamen | **`FULL-MIGRATION-01-PARTIAL`** |

> Regla aplicada: este informe **no modifica** cuotas, personas, códigos, tarifas, pagos, estados, flags ni esquema. Solo lectura.

---

## 1. Resumen ejecutivo

- La tabla `associate_quotas` **ya existe y es reutilizable**: el contrato financiero v2 le agregó, de forma aditiva, identidad legacy (`org_code`, `soc_cod`, `soc_pag_ite`, `legacy_key` única), importes exactos `DECIMAL(12,4)`, moneda, período, documento, estado financiero y referencias de servicio.
- La **API correcta para la migración es la v2**: `GET /integraciones/afi/v2/cuotas-socios/asociados/{socCod}/estado`. Devuelve **todo el historial del código** (`AMSOC30` completo por `OrgCod+SocCod`, ordenado por `SocPagIte`, sin paginación ni límite), con `SocPagIte`, tipo de línea original y datos financieros. La v1 se mantiene pero **oculta período y documento en cuotas Pendiente** y no expone saldo/abonado; **no debe usarse para la importación histórica**.
- **No existe una API masiva de cuotas.** Sí existe una API masiva de **asociados** (`POST /ventas/asociados/lista`, paginada de 500) que sirve para enumerar códigos; las cuotas deben consultarse una por `SocCod`.
- **Estado verificado en LOCAL:** 90.027 cuotas; 402 en contrato v2 (0,45 %); 89.625 v1/desconocidas. Hay 11.827 registros de código SIE, 11.235 personas con código y 11.200 personas con al menos una cuota.
- **El espejo actual cubre solo un código por persona.** De 283 personas multi-código (869 códigos), solo 283 códigos tienen cuota local; **586 códigos históricos no tienen ninguna cuota local**. Esto explica las 2.772 importaciones históricas pendientes del manifiesto validado y deja una cola adicional no cuantificada hasta tener una foto SIE viva.
- **Hallazgo nuevo:** 247 cuotas `CUOTA` (42 personas, años 2020–2026) tienen `institutional_code = null`. No son v2, no están en personas multi-código y bloquean el emparejamiento por `legacyKey`; requieren re-atribución antes de conciliar.
- **La reparación histórica está validada en piloto** (15 reetiquetadas + 32 importadas, idempotente y con rollback probado). Quedan **1.227 reetiquetaciones** y **2.772 importaciones**, más 579 colisiones, 157 snapshots, 4 conflictos y el outlier de 299 códigos.
- **Bloqueos del diagnóstico:** el SQL Server local de SIE (puerto 1435) no está disponible y el 1433 es otra instancia; no se consultó PRODUCCIÓN. Por eso el total exacto de cuotas de SIE no se re-verificó en vivo.
- **Se puede migrar a los asociados ya vinculados sin esperar a los pendientes**, siempre que se corrijan antes: (a) la enumeración del universo por **código** (hoy colapsa por documento), (b) el origen de candidatos del backfill (hoy solo códigos ya presentes localmente), y (c) la re-atribución de las 247 filas sin código.

---

## 2. Estado actual verificado

Conteos de solo lectura ejecutados sobre `local_bd_afiliaciones` el 2026-12-07 (`reports/sie-quotas-full-migration-01/local-aggregates.json`).

| Indicador | Valor |
|---|---:|
| `associate_quotas` total | **90.027** |
| Contrato v2 (`contract_version='v2'`) | **402** |
| v1 / desconocido | 89.625 |
| v2 enriquecidas (con `financial_status`) | 387 |
| v2 reetiquetadas pendientes de enriquecer | 15 |
| Con `legacy_key` / `soc_cod` | 402 / 402 |
| Sin `person_id` | 0 |
| Sin `institutional_code` | **247** |
| Ausentes en la última sync (`is_present=false`) | 0 |
| `source_key` distintos | 90.027 (0 duplicados) |
| `legacy_key` distintos | 402 |
| Concepto `CUOTA` / `INSCRIPCION` | 84.591 / 5.436 |
| Estado contable `FACTURADO` / `PENDIENTE` | 37.983 / 52.044 |
| Moneda `S/` / `US$` | 69.708 / 20.319 |
| Importe acumulado v1 `S/` / `US$` | 6.681.981,50 / 952.956,36 |
| Años | 1950 – 2030 |
| Personas con cuota / con código SIE | 11.200 / 11.235 |
| Registros `sie_associate_records` | 11.827 (`LINKED` 11.821, `UNLINKED` 6) |
| Códigos distintos en cuotas / en records | 11.159 / 11.827 |
| Personas multi-código | **283** (869 códigos) |
| Personas con múltiples `LINKED` | 283 |
| Cuotas en personas multi-código | 2.014 (282 personas) |
| Tarifas (`quota_tariffs`) | **109** (80 ACTIVE, 29 INERT; 1999–2027) |
| Corridas de sync | 11 (10 SUCCEEDED, 1 PARTIAL) |
| Items de sync | 11.826 SUCCEEDED, 233 NOT_FOUND, 7 FAILED (`INVALID_YEAR`), 1 NO_DATA |
| Corridas de backfill financiero | 8 (6 SUCCEEDED, 2 PARTIAL) |

Verificado también: `financial_status` = PAGADA 266, DESCONOCIDA 117, PENDIENTE 4, NULL 89.640 (las 15 reetiquetadas conservan datos v1 y quedan pendientes de enriquecer, coherente con el piloto).

---

## 3. Arquitectura existente

### 3.1 Afiliaciones (consumidor/espejo)

```
Views (QuotasWorkspace, drawers, modales)
  → API Route / Server Action (app/api/afiliaciones/quotas/**)
    → Services (QuotaSyncService, QuotaFinancialBackfillService, QuotaCreationService, ...)
      → SieClient (QuotaSieClient → AssociatesApiClient → API SIE)
      → Repositories (PrismaQuotaRepository, PrismaQuotaUniverseRepository, ...)
        → Prisma → PostgreSQL (associate_quotas, quota_sync_runs/items, quota_financial_backfill_runs)
```

### 3.2 SIE 2.0 (fuente y escritor)

Resource Jersey → Service → Repository (JDBC) → SQL Server `siemax3` (`AMSOC10/30`, `ATESR10`, `ABTSO10`, `ATLOG10`). SIE sigue siendo el **único escritor** de cuotas, pagos, facturación, saldos y tarifas.

### 3.3 Flujo de sincronización actual

- **Universo** (`QuotaUniverseService`): lee `sie_associate_records` (`listSieRecords`, orden por `id`) y **colapsa por `documentType|documentNumber`** (`merge`). Resultado: **un candidato por persona/documento**, con un solo `institutionalCode` (el primero que aparece). También puede usar postulaciones `COMPLETED` o `personIds` explícitos.
- **Consulta** (`QuotaSyncService.queryCandidate`): si el candidato tiene código → `queryBySocCod`; si no → consulta documental (legacy).
- **Ingesta** (`QuotaIngestionService`): normaliza y hace upsert por `sourceKey` (v1). El guard de identidad rechaza `expectedInstitutionalCode` distinto y consultas documentales con código.
- **Progreso** (`QuotaSyncService`): `quota_sync_runs.checkpoint` + `quota_sync_items` por corrida; `resume`/`retry-failed` reanudan.
- **Backfill financiero v2** (`QuotaFinancialBackfillService`): candidatos desde `associate_quotas` (distinct `institutionalCode` con `person_id`), consulta v2 por código, planifica MATCH/ENRICH/INSERT/CONFLICT, escribe con lock y checkpoint en `quota_financial_backfill_runs`.

> **Consecuencia clave:** ni el sync v1 ni el backfill v2 enumeran hoy **todos** los `SocCod`. El primero consulta un código por persona; el segundo solo códigos que ya tienen alguna cuota local. Para una migración total hay que introducir la enumeración por código.

---

## 4. Endpoint y contrato real de consulta de cuotas

Fuente confirmada en el repo SIE: `IntegracionCuotasSocioResource.java`, `IntegracionCuotasFinancierasV2Resource.java`, `CuotaFinancieraService.java`, `CuotaFinancieraRepository.java`, `AsociadoService.java`, `CuotaEstadoResponse.java`, `CuotaFinancieraV2Response.java`, `EstadoFinancieroV2Response.java`.

### 4.1 Endpoints

| Método | Endpoint | Uso | Estado |
|---|---|---|---|
| POST | `/auth/login` `{usuario, clave}` → `{token, expiraEnSegundos}` | Autenticación Bearer | Reutilizable |
| GET | `/integraciones/afi/v2/cuotas-socios/asociados/{socCod}/estado` | **Historial completo v2 por código** | **Recomendado para migrar** |
| GET | `/integraciones/afi/cuotas-socios/asociados/{socio}/estado` | Historial v1 (fechas/documento ocultos si Pendiente) | No apto para histórico |
| GET | `/asociados/estado?tipo_documento=&num_documento=` | Fallback documental (último código) | Prohibido para identidad de cuotas |
| POST | `/ventas/asociados/lista` `{Pagina, TamanioPagina, Tipo?}` | Enumeración masiva de **asociados** | Reutilizable para universo |
| GET/POST | `/integraciones/afi/cuotas-socios/asociados/{socio}/preview` y `/nueva-cuota` | Creación (escritura) | Fuera de esta fase |

**No existe** endpoint masivo de cuotas. La única vía de cuotas es por `SocCod`. Sí conviene enumerar primero los códigos con `/ventas/asociados/lista`.

### 4.2 Autenticación y autorización

- Login en `/auth/login`; token Bearer en cada solicitud. El cliente cachea el token con ventana de seguridad de 30 s y re-loguea una vez ante 401.
- `@Secured(sistema = "SOC")` en ambos recursos de integración. La lectura no exige `escritura`.
- Afiliaciones obtiene credenciales de variables privadas (`ASSOCIATES_API_USER/PASSWORD`); no se registran en logs.

### 4.3 Parámetros y paginación

- Cuotas: **sin paginación**; el repositorio v2 hace `SELECT ... FROM AMSOC30 WHERE OrgCod=? AND SocCod=? ORDER BY SocPagIte` (todas las filas del código).
- Asociados: `Pagina`/`TamanioPagina` (default 500), respuesta con `totalRegistros` y `totalPaginas`. El script masivo limita a `MAX_PAGES=100` como guarda.

### 4.4 Estructura de respuesta v2 (contrato real)

Envelope (`EstadoFinancieroV2Response`): `status`, `message`, `orgCod`, `socCod`, `estadoAsociado`, `codigoPersona`, `sistemaOrigen`, `versionContrato`, `fechaConsulta`, `cuotas[]`.

Cada cuota (`CuotaFinancieraV2Response`):

| Grupo | Campos |
|---|---|
| Identidad | `orgCod`, `socCod`, `socPagIte` (PK real), `tipoLineaOriginal` (`I/C/R/5`), `numeroCuotaFuncional` (solo `C`), `estadoAsociado`, `codigoPersona` |
| Financiero | `importeOriginal`, `importeAbonado`, `saldoPendiente` (BigDecimal), `monedaOriginal`, `monedaNormalizada` (`PEN/USD`), `estadoFinanciero` (`PAGADA/PARCIAL/PENDIENTE/EXONERADA/ANULADA/DESCONOCIDA`) |
| Período | `anio`, `periodoInicio/Fin` (centinela 1753 → null), `periodoInicioOriginal/FinOriginal`, `fechaEmision/Original` |
| Contable | `estadoContable`, `documentoTipo/Serie/Numero/Fecha(/Original)`, `fechaPago(/Original)`, `referenciasServiciosContables[]` |
| Calidad | `estadoLegacy`, `saldoConsistente`, `periodoValido`, `importesConocidos`, `indicadoresCalidadFinanciera[]`, `clasificacionDatosDesconocidos`, `sistemaOrigen`, `versionContrato`, `fechaConsulta` |

### 4.5 Comportamiento relevante

| Caso | Comportamiento |
|---|---|
| Código inexistente | `status=false`, `message="No es asociado"` |
| Asociado sin cuotas | `status=true`, `cuotas=[]` (NO_DATA, no error) |
| Cuotas históricas | Devuelve **todas** las filas del código, incluidos años antiguos |
| Estados | Cubre pagadas, parciales, pendientes, exoneradas, anuladas y desconocidas (v2) |
| Monedas | Original + normalizada (`S/.`→PEN, `US$`→USD); valores inválidos quedan como desconocidos |
| Períodos | Fechas ISO; 1753 se normaliza a null y se conserva el original |
| Documentos | Tipo/serie/número/fecha cuando existen; sin reemisión |
| Identidad | v2 rechaza `socCod` de respuesta distinto del solicitado (`SIE_IDENTITY_MISMATCH`) |
| Timeouts | `ASSOCIATES_API_TIMEOUT_MS` (1000–60000, default 10000); AbortController |
| Reintentos | Lecturas hasta 3 intentos con backoff+jitter; 429/5xx/timeout/transport reintentables; circuito (umbral 5, cooldown 30 s) |
| Errores | Clasificados: `SIE_AUTHENTICATION/FORBIDDEN/BAD_REQUEST/RATE_LIMITED/SERVER_ERROR/TIMEOUT/TRANSPORT/INVALID_RESPONSE/CIRCUIT_OPEN/IDENTITY_MISMATCH/CODE_QUERY_UNAVAILABLE` |

### 4.6 Cobertura de la fuente

La v2 representa **íntegramente** lo que expone `AMSOC30` + referencias de `ATESR10`. Es suficiente para la migración histórica. La v1 **no** es suficiente: oculta período y documento en `Pendiente` y no expone abonado/saldo.

---

## 5. Estructura de las tablas involucradas

### 5.1 `associate_quotas` (modelo Prisma `AssociateQuota`)

**Origen:** migración `20261118120000_add_associate_quotas` + `20261203170000_add_quota_financial_v2` (ambas aditivas).

| Aspecto | Detalle |
|---|---|
| PK | `id` serial |
| Único | `source_key` (v1), `legacy_key` (v2, nullable, `SIE|orgCod|socCod|socPagIte`) |
| FK | `person_id → persons.id` (`ON DELETE SET NULL`) |
| Índices | `person_id`, `institutional_code`, `(document_type, document_number_hash)`, `year`, `accounting_status`, `is_present_in_last_successful_sync`, `last_seen_at`, `(org_code, soc_cod, soc_pag_ite)`, `financial_status`, `contract_version`, `financial_enriched_at` |
| Identidad v1 | `provider`, `document_type`, `document_number_hash`, `source_key` (sin `SocCod`) |
| Identidad v2 | `org_code`, `soc_cod`, `soc_pag_ite`, `quota_type`, `legacy_key`, `contract_version` |
| Financiero v2 | `original_amount`, `original_currency`, `currency_normalized`, `paid_amount`, `balance_amount` (`DECIMAL(12,4)`), `financial_status`, `document_type_code`, `document_date`, `service_references` (JSON), `financial_data_quality` (JSON), `financial_enriched_at` |
| Concepto | enum `INSCRIPCION` / `CUOTA` |
| Estado contable | enum `FACTURADO` / `PENDIENTE` (documento, **no** saldo) |
| Moneda | `currency` varchar (v1 `S/`/`US$`; v2 normalizada PEN/USD) |
| Relación con personas | `person_id` (FK) |
| Relación con códigos | Lógica: `institutional_code` / `soc_cod`; **sin FK** a `sie_associate_records` |
| Relación con pagos | **Ninguna** (no hay tabla de pagos en Afiliaciones) |
| Relación con tarifas | **Ninguna** (tarifas separadas en `quota_tariffs`) |
| Histórico vs nativo | **No hay marcador explícito**. Todas las filas tienen `provider='SIE'` |

### 5.2 `sie_associate_records` (vínculo institucional)

`id`, `provider`, `external_code` (SocCod), `source_document_type`, `document_number`, `source_type` (estado SIE), `person_id` (FK), `link_status` (`LINKED/UNLINKED/CONFLICT/...`), `origin`, `organization_code`, `sequence_id`. Únicos: `(provider, external_code)` y `external_code`.

### 5.3 Tablas de corrida

| Tabla | Rol |
|---|---|
| `quota_sync_runs` | Corrida v1 (scope, contadores, `checkpoint`, `summary`) |
| `quota_sync_items` | Item por identidad de persona/código (status, intentos, error) |
| `quota_financial_backfill_runs` | Corrida v2 (modo, checkpoint, contadores, issues, summary) |
| `quota_tariffs` / revisiones | Tarifas locales (109 registros, no afectadas) |

### 5.4 ¿Permite representar íntegramente la respuesta v2?

**Sí**, con dos salvedades:
1. No existe una columna de **origen nativo vs espejo histórico**. Para esta fase todas las filas son `provider='SIE'` (0 cuotas nativas), así que el riesgo es nulo hoy, pero debe reservarse un marcador antes de habilitar generación nativa.
2. El estado operativo de la migración (clasificación por cuota: ALREADY_SYNCED, INSERT_REQUIRED, etc.) no se persiste por cuota; vive en corridas/manifiestos. Si se requiere reanudación fina, conviene un manifiesto persistente por fila.

**No se requiere crear una tabla paralela de cuotas.**

---

## 6. Inventario de componentes reutilizables

| Componente | Rol | Reutilización |
|---|---|---|
| `QuotaSieClient` | Envoltura con reintentos/circuito/errores | Alta |
| `AssociatesApiClient` | Login, v2 por código, listado masivo | Alta |
| `QuotaNormalizer.normalizeFinancial` | Normaliza v2 + `legacyKey` | Alta |
| `QuotaIdentityResolver.resolveLegacyKey` | Identidad `SIE|org|socCod|socPagIte` | Alta |
| `QuotaFinancialPlanner` / `QuotaUpsertPlanner` | Clasifica MATCH/ENRICH/INSERT/CONFLICT, detecta diferencias | Alta |
| `QuotaFinancialIngestionService` | Plan/apply por código y por cuota | Alta |
| `QuotaFinancialBackfillService` | Preview/execute por lotes con checkpoint | Alta (requiere cambiar la fuente de candidatos) |
| `PrismaQuotaRepository` | Upsert v1/v2, lock `FOR UPDATE`, auditoría, protección v2 | Alta |
| `PrismaQuotaFinancialBackfillRepository` | Persistencia de corridas y candidatos | Alta (ajustar candidatos) |
| `QuotaFinancialReconciliationService` | Conciliación SIE v2 ↔ local | Alta |
| `QuotaUniverseService` | Universo por persona/documento | **Requiere extensión por código** |
| `SieActiveCodeSyncService` / `sie-associate-code-mass-sync` | Enumeración masiva de códigos/asociados | Alta para universo |
| Guard de identidad v2 (`SIE_IDENTITY_MISMATCH`) | Evita mezclar códigos | Alta |
| `QuotaFinancialConfig` (flags) | Control de activación | Alta |
| Pruebas (70+ dirigidas, 33 financieras) | Cobertura de servicios críticos | Alta |

---

## 7. Conteos actuales por ambiente

### 7.1 LOCAL (verificado hoy)

Ver §2. Resumen: **90.027 cuotas**, 402 v2, 89.625 v1; 11.235 personas con código; 283 multi-código; 109 tarifas.

### 7.2 Fuente SIE (histórico, no vivo)

| Fuente | Corte | Valor |
|---|---|---|
| Respaldo local `siemax20260525.bak` | 2026-05-25 | `AMSOC30` 87.981; `C` 82.448; `I` 5.306; `R` 3; tipo 5: 224; `AMSOC10` 12.535 socios; 11.516 con cuota; 1.021 sin cuota |
| Sync masiva de códigos (QA `secure2.iimp.org:8443`) | 2026-12-03 | 11.826 registros/códigos; 11.239 documentos distintos |

> El SQL Server local de SIE (1435) **no está disponible** y el 1433 es otra instancia (login rechazado). **No se pudo re-verificar el total vivo de cuotas del SIE.** No se consultó PRODUCCIÓN.

### 7.3 PRODUCCIÓN

No auditada en esta fase. Sin cifras.

### 7.4 Universo de migración (derivado, LOCAL)

| # | Métrica | Valor |
|---|---|---:|
| 1 | Asociados SIE (histórico respaldo) | 12.535 |
| 2 | Códigos institucionales únicos (records locales) | 11.827 |
| 3 | Personas únicas vinculadas | 11.235 |
| 4 | Asociados vinculados en Afiliaciones (con persona) | 11.821 registros |
| 5 | Códigos históricos vinculados | 11.827 (6 `UNLINKED`) |
| 6 | Personas vinculadas sin cuota | 35 |
| 7 | Cuotas existentes en SIE | **No verificable en vivo** (histórico 87.981) |
| 8 | Cuotas históricas en Afiliaciones | 90.027 (todas espejo SIE) |
| 9 | Cuotas nativas de Afiliaciones | **0** (no existe generación nativa; sin marcador) |
| 10 | Cuotas faltantes | **2.772 confirmadas** + cola no cuantificada (ver §8) |
| 11 | Cuotas con conflicto de identidad | 4 (persona 12703) + 283 doble `LINKED` |
| 12 | Cuotas pendientes de conciliación | 89.625 v1 + 15 v2 sin enriquecer |

> No se usó el máximo código institucional como sustituto del total de asociados.

---

## 8. Cobertura real de la migración

| Dimensión | Valor | Lectura |
|---|---:|---|
| Personas con código y con cuota | 11.200 / 11.235 | 99,69 % de personas cubiertas |
| Códigos con al menos una cuota local | 11.159 / 11.827 | 94,4 %; **668 códigos sin cuota local** |
| Personas multi-código | 283 (869 códigos) | Solo 283 códigos tienen cuota; **586 códigos sin cuota** |
| Cuotas en personas multi-código | 2.014 (282 personas) | Solo un código por persona representado |
| Cobertura v2 (enriquecimiento) | 402 / 90.027 | 0,45 % |
| Faltantes confirmadas (manifiesto) | 2.772 | Importación histórica pendiente |
| Reetiquetaciones pendientes | 1.227 | Correlación errónea |

**¿Cuántas faltan realmente?** 
- **Confirmado:** 2.772 cuotas históricas (manifiesto validado de IDENTITY-REPAIR-02, sobre foto SIE 2026-05-25) + 1.227 reetiquetaciones.
- **No cuantificado aún:** cuotas de los 586 códigos multi-código sin cuota local (muchos pueden ser códigos sin obligaciones, p. ej. los 299 códigos `U` del outlier 9207), cuotas de los 668 códigos sin cuota local, 4 códigos `NOT_FOUND`, 247 filas locales sin código por re-atribuir, y cuotas creadas en SIE después del corte 2026-05-25.
- **Conclusión:** el número **no puede cerrarse** hasta obtener una foto SIE viva y ejecutar enumeración por código + conciliación. Declarar un total distinto sería especulativo.

---

## 9. Estado de la reparación histórica pendiente

| Categoría | Manifiesto | Ejecutado en piloto | Pendiente |
|---|---:|---:|---:|
| `SAFE_RELABEL` | 1.242 | 15 | **1.227** |
| `SAFE_HISTORICAL_IMPORT` | 2.804 | 32 | **2.772** |
| `POTENTIAL_ENROLLMENT_COLLISION` | 579 | 0 | **579** |
| `SNAPSHOT_UNVERIFIED` | 157 | 0 | **157** |
| `IDENTITY_CONFLICT` | 4 | 0 | **4** |
| Outlier `9207` (299 códigos `U`) | — | 0 | Revisión manual |
| **Total manifiesto** | **4.786** | 47 | — |

- Caso `00034/04116` **resuelto en piloto**: 5 cuotas reetiquetadas a `04116`, 32 históricas importadas de `00034`.
- Piloto **idempotente**: segunda corrida `relabeled=0`, `importMatched=32`, integridad idéntica.
- Rollback transaccional probado sin cambio (`540.0000 → 540.0000`).
- Tarifas intactas: 109 (`checksum c4b4f3a726d25b73f9b3b219e541a0fc`).

---

## 10. Diferencias y excepciones identificadas

| Excepción | Evidencia | Impacto / acción |
|---|---|---|
| **247 cuotas sin `institutional_code`** | 42 personas, años 2020–2026, todas `CUOTA`, 0 v2, 0 en multi-código | No se pueden emparejar por `legacyKey`; requieren re-atribución por v2 antes de conciliar |
| **586 códigos multi-código sin cuota local** | `local-coverage-diagnostics.json` | Fuente principal de faltantes; requiere enumeración por código |
| **668 códigos de records sin cuota local** | ídem | Incluye códigos sin obligaciones; revisar por código |
| **233 items `NOT_FOUND`** | Solo **4 códigos** distintos | Revisar si son códigos sin asociado/vacíos; no descartar en silencio |
| **7 `INVALID_YEAR`** | `quota_sync_items` | Cuotas con año fuera de 1900–2100; revisar en origen |
| **157 `SNAPSHOT_UNVERIFIED`** | Años 2026–2027; sync local 2026-12-03 vs respaldo SIE 2026-05-25 | Refrescar foto SIE; no reetiquetar a ciegas |
| **579 `POTENTIAL_ENROLLMENT_COLLISION`** | 114 personas con múltiples inscripciones | `sourceKey` v1 de inscripción no distingue código; usar `legacyKey` v2 |
| **4 conflictos de identidad** | Persona 12703: dos `SocEpeCod` distintos | Revisión manual; no asignar automáticamente |
| **Outlier 9207** | 299 códigos `U`, 0 cuotas | Revisión de vinculación; excluir de importación |
| **283 doble `LINKED`** | Política actual solo bloquea nuevos | Resolver código de referencia antes de ampliar |
| **Diferencia `PENDIENTE`** | Local = sin documento; SIE = saldo>0 sin documento | No comparar directamente; usar `financial_status` v2 |
| **Sin marcador de origen nativo** | Todas `provider='SIE'` | Reservar marcador antes de generación nativa |

---

## 11. Dependencias activas del SIE

| Dependencia | Uso en Afiliaciones | Riesgo si cae |
|---|---|---|
| `POST /auth/login` | Token para toda consulta | Bloquea sync/backfill |
| `GET .../v2/.../estado` | Fuente de verdad de cuotas | Sin migración posible |
| `POST /ventas/asociados/lista` | Enumeración de universo | Sin descubrimiento de códigos nuevos |
| `sie_associate_records` (local) | Universo alterno y vínculo | Desactualizado si no se re-sincroniza |
| `AMSOC30` / `ATESR10` | Origen de cuotas y servicios | Datos incompletos |
| `ABTSO10` / `quota_tariffs` | Tarifas | No bloquea lectura de cuotas, sí conciliación de importes |
| `ATVOE10/20`, `ATDOG10/20` | Documentos/pagos | Fuera de esta fase; no se tocan |
| SIE como único escritor | Generación/pagos/facturación | Afiliaciones no debe escribir cuotas nativas aún |

---

## 12. Estrategia de migración definitiva

Reutilizar la integración v2 existente; **no** crear una integración nueva.

1. **Enumerar códigos** desde `POST /ventas/asociados/lista` (paginado 500) y/o `sie_associate_records`, sin filtrar solo activos. Persistir un universo de códigos versionado.
2. **Consultar v2 por cada `SocCod`** (no por documento). Rechazar respuestas cuyo `socCod` no coincida.
3. **Normalizar** con `normalizeFinancial` y `legacyKey` (`SIE|org|socCod|socPagIte`).
4. **Resolver identidad**: por `legacyKey`, luego `fallbackSourceKey`, luego identidad natural; ambigüedad → `AMBIGUOUS_IDENTITY`.
5. **Comparar contra PostgreSQL** por `legacyKey`/`soc_cod+soc_pag_ite`.
6. **Clasificar** cada cuota (ver §12.2) y **generar manifiesto** antes de escribir.
7. **Escribir por lotes**: insertar faltantes (`allowHistoricalInsert`), enriquecer existentes, nunca sobrescribir pagos/nativos.
8. **Proteger nativos**: mientras no exista marcador, tratar como protegidas las filas `provider!='SIE'` (hoy ninguna) y abstenerse de tocar `financial_status` de cuotas pagadas sin evidencia.
9. **Checkpoint por código** en `quota_financial_backfill_runs.checkpoint` (offset + `lastCode`), reanudable.
10. **Idempotencia**: `legacy_key` única + `applyFinancialPlan` con `FOR UPDATE` + revalidación; segunda corrida = MATCH.
11. **Reintentos** acotados en lecturas; nunca reintentar escrituras inciertas sin conciliar.
12. **Auditoría** por corrida (`auditLog`, run counters, issues).
13. **Conciliación** por código/año/estado/moneda con decimales exactos.
14. **Separar** reparación histórica (reetiquetado) de importación general para no aplicar dos veces.

### 12.1 Estrategia de snapshot

- Tomar foto SIE con `fechaConsulta` por código y registrar `asOf`.
- Procesar por lotes; al reanudar, si el código cambió desde la foto, reclasificar (no asumir).
- Antes del corte definitivo, congelar escrituras en SIE o acordar ventana; refrescar y reconciliar incremental.

### 12.2 Clasificación propuesta (reutilizando lo existente)

| Categoría | Base existente |
|---|---|
| `ALREADY_SYNCED` | `MATCH` |
| `INSERT_REQUIRED` | `INSERT` / `MISSING_IN_TARGET` |
| `UPDATE_REQUIRED` | `ENRICH` / diferencias |
| `IDENTITY_REPAIR_REQUIRED` | manifiesto `SAFE_RELABEL` |
| `UNLINKED_ASSOCIATE` | `sie_associate_records.LINKED=UNLINKED` |
| `AMBIGUOUS_IDENTITY` | `IDENTITY_CONFLICT` |
| `POTENTIAL_DUPLICATE` | `POTENTIAL_ENROLLMENT_COLLISION` |
| `NATIVE_QUOTA_PROTECTED` | Nuevo marcador (hoy 0) |
| `SOURCE_ERROR` | `SIE_QUERY_FAILED` / `NOT_FOUND` |
| `REQUIRES_REVIEW` | `SNAPSHOT_UNVERIFIED`, diferencias financieras, `INVALID_YEAR` |

---

## 13. Plan de ejecución por fases

> Ninguna fase se ejecuta sin autorización expresa. Esta fase es solo diagnóstico.

### Fase 0 — Gobierno y línea base
- Congelar generación externa (GeneXus) para el corte de migración.
- Respaldo de `associate_quotas` y vínculos; `asOf` de SIE.
- Baseline reproducible (scripts de `reports/...`).
- **Aceptación:** baseline firmado; SIE único escritor confirmado.

### Fase 1 — Correcciones previas a importar (código)
- Extender universo para enumerar **por código** (no colapsar por documento).
- Cambiar la fuente de candidatos del backfill a **universo de códigos** (no solo cuotas existentes).
- Re-atribuir las **247 filas sin código** vía v2.
- Añadir marcador de origen nativo (diseño), sin habilitar generación.
- Revisar 4 códigos `NOT_FOUND` y 7 `INVALID_YEAR`.
- **Aceptación:** universo por código = 11.827 (o el vigente); 0 filas sin código sin clasificar; pruebas dirigidas OK.

### Fase 2 — Reparación histórica masiva
- Ejecutar `SAFE_RELABEL` (1.227) por lotes, transacción por persona/código, checkpoint y rollback.
- Resolver 4 conflictos, outlier 9207, 579 colisiones y 157 snapshot (con foto actualizada).
- **Aceptación:** 0 `SAFE_RELABEL` pendientes verificadas; conciliación de identidad 100 % explicada; tarifas 109 intactas.

### Fase 3 — Importación histórica validada
- Importar 2.772 `SAFE_HISTORICAL_IMPORT` con `allowHistoricalInsert` y `legacyKey`.
- Conciliación por código.
- **Aceptación:** 2.772 insertadas o clasificadas; 0 duplicados; conciliación 0 diferencias no explicadas en el lote.

### Fase 4 — Importación general por enumeración completa
- Procesar todos los códigos del universo no cubiertos en Fase 3.
- Los no vinculados quedan en manifiesto `UNLINKED_ASSOCIATE` reprocesable.
- **Aceptación:** cobertura de códigos vinculados = 100 % consultada; manifiesto de pendientes explícito; 0 descartes silenciosos.

### Fase 5 — Enriquecimiento financiero v2
- Backfill v2 de cuotas v1 restantes por lotes.
- **Aceptación:** cobertura v2 acordada; conciliación financiera por moneda/año/estado.

### Fase 6 — Conciliación y cierre
- Conciliación integral SIE↔Afiliaciones; resolución de diferencias.
- **Aceptación:** 100 % de diferencias explicadas; rollback documentado; retiro de consultas legacy autorizado.

---

## 14. Riesgos y controles

| Riesgo | Control |
|---|---|
| Duplicar cuotas por reejecución | `legacy_key` única + `FOR UPDATE` + checkpoint + idempotencia probada |
| Importar bajo código equivocado | Consulta v2 por `SocCod` + `SIE_IDENTITY_MISMATCH` + `legacyKey` |
| Perder cuotas de códigos históricos | Enumeración por código; manifiesto de pendientes; no descartar |
| Sobrescribir pagos/nativos | No tocar `financial_status` pagado sin evidencia; marcador nativo; SIE escritor |
| Mezclar monedas | Conciliación separada PEN/USD; `DECIMAL(12,4)` |
| Diferencias por snapshot | Registrar `asOf`; refrescar antes del corte; clasificar `SNAPSHOT_UNVERIFIED` |
| Filas sin código (247) | Re-atribuir antes de conciliar; bloquear ese lote |
| Doble `LINKED` / conflictos | Resolver código de referencia con evidencia; no fusionar personas |
| Rate limit / caída SIE | Reintentos acotados, circuito, lotes pequeños, checkpoint |
| Reescribir v2 con v1 | Guard existente que no degrada v2 (`contractVersion='v2'`) |
| Interrupción a mitad de lote | Reanudar por `checkpoint`/offset; no reiniciar desde cero |

---

## 15. Comandos existentes reutilizables

| Comando | Efecto | Autorización |
|---|---|---|
| `npm run quotas:sync -- --person-id=ID` | Dry-run por persona (sin `--execute`) | Lectura |
| `npm run quotas:sync -- --limit=N --offset=O` | Dry-run por lote | Lectura |
| `npm run quotas:sync -- --execute --limit=N` | **Escribe** cuotas v1 en PostgreSQL | Requiere autorización |
| `npm run quotas:sync -- --resume=RUN --retry-failed=RUN` | Reanudar/reintentar | Requiere autorización |
| `npm run sie-associate-code-mass-sync -- preview` | Enumeración de códigos (sin apply) | Lectura |
| `npm run sie-associate-code-mass-sync -- apply confirm` | **Escribe** vínculos | Requiere autorización |
| `POST /api/afiliaciones/quotas/financial/backfill/preview` | Preview v2 | Permiso `sync:quotas` |
| `POST /api/afiliaciones/quotas/financial/backfill/execute` | **Escribe** enriquecimiento v2 (flag + permiso) | Requiere autorización |
| `GET /api/afiliaciones/quotas/financial/reconciliation` | Conciliación | Permiso |
| `npx tsx reports/sie-quotas-full-migration-01/*.cjs` | Baseline de solo lectura | Lectura |

> Los scripts `read-only-*.cjs` de evidencia son estrictamente `SELECT`.

---

## 16. Criterios de aceptación por fase

| Fase | Criterio de aceptación |
|---|---|
| 0 | Baseline reproducible; `asOf` SIE; respaldo; SIE único escritor |
| 1 | Universo por código completo; 0 filas sin código sin clasificar; tests verdes |
| 2 | 1.227 reetiquetados o explicados; conflictos/outlier resueltos; tarifas intactas |
| 3 | 2.772 importados/clasificados; 0 duplicados; conciliación del lote sin diferencias no explicadas |
| 4 | 100 % de códigos vinculados consultados; manifiesto `UNLINKED`/`AMBIGUOUS` explícito |
| 5 | Cobertura v2 acordada; conciliación financiera por moneda/año/estado |
| 6 | 100 % diferencias explicadas; rollback probado; cierre autorizado |

---

## 17. Evidencias reproducibles

`reports/sie-quotas-full-migration-01/`:

- `local-aggregates.json` — baseline agregado (sin PII).
- `local-coverage-diagnostics.json` — cobertura por código/persona y anomalías.
- `read-only-counts.cjs`, `read-only-coverage.cjs`, `read-only-nullcode.cjs` — scripts reproducibles de solo lectura.
- `README.md` — entorno, comandos y limitaciones.

Evidencias históricas citadas:

- `reports/sie-quotas-identity-repair-01/` (`manifest-summary.json`, `scope.json`, `pilot-*`, `rollback-transactional.json`).
- `reports/sie-quotas-financial-02/` (conciliación, concurrencia, integridad).
- `reports/sie-associate-code-mass-sync/` (enumeración de códigos, QA).
- `docs/SIE-QUOTAS-AUDIT-01.md`, `docs/migration/CUOTAS-01-CONTRACT.md`, `SIE-QUOTAS-FINANCIAL-02-REPORT.md`, `SIE-QUOTAS-IDENTITY-REPAIR-01/02-REPORT.md`, `RECONCILIATION-DESIGN.md`, `SOURCE-OF-TRUTH-MATRIX.md`.

---

## Dictamen final

**`FULL-MIGRATION-01-PARTIAL`**

La API v2 y `associate_quotas` son reutilizables y la reparación está validada en piloto. La ejecución masiva **no está lista** porque: (1) el universo actual enumera un código por persona y el backfill solo códigos ya presentes; (2) existen 247 filas sin código y 586 códigos históricos sin cuota local; (3) el total exacto de faltantes requiere una foto SIE viva (1435 no disponible, PROD fuera de alcance); y (4) la cola de reparación (1.227 + 2.772 + 579 + 157 + 4) sigue pendiente de autorización.

### Respuestas concretas

1. **¿Cuántas cuotas tenemos actualmente?** **90.027** en LOCAL (402 v2; 89.625 v1/desconocidas).
2. **¿Cuántas faltan realmente?** **2.772 confirmadas** por el manifiesto validado, más una cola no cuantificada (586 códigos multi-código sin cuota local, 668 códigos sin cuota local, 4 `NOT_FOUND`, 247 filas sin código, y actividad SIE posterior al corte). El total exacto no es determinable sin foto SIE viva.
3. **¿Podemos reutilizar la API existente?** **Sí.** La v2 por `SocCod` es completa; el listado masivo de asociados sirve para el universo. No hay API masiva de cuotas.
4. **¿Podemos reutilizar `associate_quotas`?** **Sí.** Su modelo v2 representa toda la respuesta; no hace falta tabla paralela. Falta un marcador de origen nativo y, opcionalmente, manifiesto por fila.
5. **¿Qué componentes están implementados?** Cliente v2, normalizador, planner, ingesta, backfill con checkpoint, conciliación, identidad `legacyKey`, piloto de reparación y sync masiva de códigos.
6. **¿Qué corregir antes de importar?** Enumeración por código; candidatos del backfill desde universo de códigos; re-atribución de 247 filas sin código; revisión de 4 `NOT_FOUND` y 7 `INVALID_YEAR`; marcador nativo; snapshot estable.
7. **¿Podemos migrar a los vinculados sin esperar pendientes?** **Sí**, con las correcciones de la Fase 1; los códigos sin vínculo quedan en manifiesto reprocesable, sin descartes silenciosos.
8. **¿Procedimiento más seguro?** Enumerar códigos → consultar v2 por código → normalizar/`legacyKey` → clasificar en manifiesto → aplicar por lotes con checkpoint/idempotencia/rollback → conciliar por moneda/año/estado → cierre con autorización.

**Se detiene el diagnóstico. No se ejecutó APPLY ni ninguna escritura. Se requiere autorización expresa para iniciar cualquiera de las fases.**
