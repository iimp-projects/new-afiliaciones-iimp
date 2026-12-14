# SIE-ASSOCIATE-FULL-MIGRATION-V2-06 — Migración definitiva del padrón en PRODUCCIÓN

- Fase: **APPLY + despliegue PROD** (completado). Incluyó preparación/PREVIEW (read-only), snapshot RDS, migración estructural, APPLY institucional, despliegue blue/green y VERIFY.
- Precedente: `FULL-MIGRATION-V2-05-FINAL-READY-FOR-PROD` (QA desplegado y validado).
- Fecha: 2026-12-09 / 2026-12-10.

---

## 1. Estado de referencia (validado en LOCAL y QA)

- SIE: 12.320 códigos oficiales; LOCAL y QA: 12.320 presentes; QA faltantes: 0.
- Pipeline QA: SUCCESS (run `48428399009`, SHA `8f58cfb…`).
- Suite: 3.070 pruebas (10 omitidas, 0 fallidas); security runtime PASS.

---

## 2. Auditoría específica de PROD (READ-ONLY)

PROD es un despliegue real (Terraform + RDS + ECR + ASG blue/green), hostname `afiliaciones.iimp.org.pe`.

| Indicador | PROD |
|---|---:|
| Aplicación | `prod-d03557b9…`, healthy (live/ready 200) |
| Instancia | `afiliaciones-prod-ec2` (`i-00a5794348c155285`) |
| RDS | `afiliaciones-prod-rds` (postgres, 20 GB) |
| Proxy BD | `afiliaciones-prod-pgproxy` (HAProxy :5432 → RDS) |
| Migración `vigente` | **NO aplicada** (última: `20261207210000`) |
| Códigos institucionales SIE | **11.850** |
| Personas únicas vinculadas | 11.258 |
| Personas totales | 13.305 |
| Estados | A 2.928, E 3.768, F 193, H 8, R 498, T 4, U 299, V 121, X 4.031 |
| Registros especiales | ninguno (sin `99990004`, sin `QA-TEST-*`) |
| Cuotas / pagos / facturas / expedientes / usuarios | 89.991 / 1.554 / 0 / 5.468 / 6.627 |
| SIE integración | deshabilitada (según runbook PROD 2026-12-02) |

> PROD difiere de LOCAL y QA: tiene **11.850** códigos (no 12.320), sin columna `vigente` y sin registro especial.

---

## 3. PREVIEW de migración PROD

Extracción PROD actualizada (`POST /ventas/asociados/lista`, sin `Tipo`), universo **12.320** (estable), huella `f68bbadd…` (con la normalización documental vigente). Motor validado + `normalizeDocumentIdentity`.

| Manifiesto PROD | Cantidad |
|---|---:|
| Códigos faltantes | **470** |
| `INSERT_PERSON` | 391 |
| `INSERT_ASSOCIATE_CODE` | 470 (391 personas nuevas + 79 reincorporaciones) |
| `UPDATE_DOCUMENT_TYPE` | 99 |
| `UPDATE_INSTITUTIONAL_STATUS` | 205 |
| `BACKFILL_VIGENTE` | 11.841 |
| `MULTIPLE_CURRENT_CODES` | 1 (10254) |
| `PRESERVE_HISTORICAL_CODE` | 1 (10168) |
| `IDENTITY_CONFLICT` | 1 (08401) |
| `REQUIRES_MANUAL_REVIEW` | 6 (tipos 0/A) |
| `LOCAL_ONLY_RECORD` | 0 |

**Proyección:** `missingBefore=470 → missingAfter=0`; registros físicos proyectados 12.320 (sin registro especial local en PROD). Excepciones idénticas a LOCAL/QA.

---

## 4. Preparación del despliegue PROD

- **Promoción:** de `master` con `AUTHORIZED_COMMIT_SHA`/`IMAGE_TAG` (gobernanza). Requiere merge de `feature/sie-associate-full-migration` → `master` (PR aprobado).
- **Artifactos incluidos:** migración aditiva, tipos documentales, `vigente`, motor, normalización, hotfix `unzipper` (0.12.5), corrección de aislamiento de tests.
- **Secuencia:** Preflight → Backup RDS (snapshot) → Migración estructural (`prisma migrate deploy`, imagen migration) → APPLY institucional (transaccional, lotes, audit) → Despliegue app (`prod-deploy.yml`, blue/green) → VERIFY.
- **Controles:** sin pérdida de datos, sin duplicación de personas, conservación de históricos, integridad económica, excepciones aisladas, efectos externos deshabilitados.

---

## 5. Protección de producción

- `@@unique(documentType, documentNumber)` + `@@unique(externalCode)` evitan duplicados.
- Identidad por `TipoDocumento + NumDocumento` normalizada; código por `Codigo` independiente.
- Sin reasignación de cuotas/pagos; sin fusión/eliminación; sin `CLEAR_PRINCIPAL_CODE`.
- Excepciones (08401, 10168/10254, tipos 0/A) aisladas sin acceso indebido ni asignación incorrecta de beneficios.

---

## 6. Restricciones respetadas

Durante la preparación (read-only) no se ejecutó APPLY, migración estructural ni despliegue. En la fase de APPLY se respetó: sin escrituras en SIE, sin `CLEAR_PRINCIPAL_CODE`, sin reasignación de cuotas/pagos, sin fusión/eliminación de personas, sin activación del generador interno, sin deshabilitación de la API institucional, sin correos/Wallet.

---

## 7. Dictamen

**`FULL-MIGRATION-V2-06-PROD-COMPLETED`**

### Despliegue (completado)

- Run `48592525109` (`build-and-deploy`): **success** (Resolver artefacto + Build + Deploy, los 3 jobs).
- SHA autorizado desplegado: `a90b4271ab9f2fd86e717d3de8c2290cb06fce0e`.
- Imagen: `afiliaciones-prod-app:prod-a90b427…`, digest `sha256:2d0e221c…`.
- Instancia `i-0e3c1bec65cf84958` (blue/green completado; instancias previas terminadas).
- Health: `/api/health/live` 200, `/api/health/ready` 200.

> Nota de diagnosis: el run `48568792005` falló por `mode=deploy` con imagen inexistente; el run `48585526836` se canceló por aprobación incompleta del job build. El run `48592525109` (`build-and-deploy`) completó los tres jobs.

### Validación funcional (smoke)

- `/login` 200, `/consulta` 200, `/intranet/asociados` 307 (redirige a login), `/api/afiliaciones/asociados/export` 401 (requiere autenticación). Sin regresiones.

### Ejecutado (padrón completo)

- **Promoción:** PR #122 fusionado a `master` (`a90b427…`), solo los 3 commits validados (cherry-pick limpio).
- **Respaldo:** snapshot RDS `afiliaciones-prod-pre-sie-migration-v2-06` (available, cifrado).
- **Migración estructural:** `DocumentType` (RUC/DIPLOMATIC/NO_DOMICILIADO) + `vigente` + índice, aplicados y registrados en `_prisma_migrations`.
- **APPLY:** 390 personas, 470 códigos, 99 tipos documentales, 205 estados, 11.850 backfills. 0 errores.
- **VERIFY:** **12.320 códigos (0 faltantes)**, `vigente` 6.628 true / 5.692 false (coincide con SIE), idempotente.
- **Integridad económica:** cuotas 89.991, pagos 1.554, facturas 0, usuarios 6.627 sin cambios; expedientes 5.468→5.470 por actividad concurrente de PROD (no atribuible a la migración).
- **Excepciones aisladas:** 08401 (conflicto), 10168/10254 (multi-vigente), 6 tipos 0/A. Sin acceso indebido ni asignación incorrecta de beneficios.

### 391 vs 390 personas

El motor cuenta `INSERT_PERSON` por **código** (391); el APPLY crea personas por **identidad documental** (390). Una identidad nueva tiene dos códigos institucionales (391 códigos → 390 personas). Además, un defecto de splitting del script SQL descartó 3 sentencias (persona `08245603`, código `00002`, backfill `00004`) por el prefijo de comentario; se reaplicaron y se verificó conciliación exacta (0 faltantes).

### Cierre

La migración definitiva del padrón institucional está completa y verificada en PRODUCCIÓN. Se cierra la fase V2-06 sin repetir APPLY, sin modificar SIE, sin `CLEAR_PRINCIPAL_CODE` y sin activar el generador interno.

---

## 8. Entregables

| Archivo | Contenido |
|---|---|
| `docs/migration/SIE-ASSOCIATE-FULL-MIGRATION-V2-06-REPORT.md` | Este informe. |
| `reports/sie-associate-full-migration-v2-06/prod-baseline.json` | Auditoría PROD (read-only). |
| `reports/.../prod-preview.json` | PREVIEW PROD. |
| `reports/.../prod-manifest-summary.json` | Manifiesto PROD. |
| `reports/.../prod-deployment-plan.json` | Plan de despliegue PROD. |
| `reports/.../rollback-plan.json` | Plan de reversión. |
| `reports/.../summary.json` | Resumen + dictamen. |
