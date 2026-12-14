# SIE-ASSOCIATE-FULL-MIGRATION-V2-01 — Auditoría y conciliación institucional integral

- Fase: **READ-ONLY** (diagnóstico). No se ejecutó APPLY, no se modificó ninguna base, no se desplegó, no se ejecutaron migraciones Prisma, no se eliminaron ni fusionaron registros, no se activó el generador interno de códigos.
- Fecha de la foto: 2026-12-09.
- Fuente: API institucional de **PRODUCCIÓN** (`https://secure2.iimp.org:8443/servicio-eventos/api`).
- Base local comparada: `localhost/local_bd_afiliaciones` (solo lectura).

---

## 1. Resumen ejecutivo

Se extrajo el **universo completo** de asociados del IIMP usando `POST /ventas/asociados/lista`
(paginado 500, sin filtro `Tipo`), reutilizando la cuenta técnica institucional existente
(sin exponer credenciales). La respuesta ya incorpora el campo **`Vigente`** (disponible desde
el 09-12-2026) y **ya no trae `Clave`**.

| Resultado | Valor |
|---|---:|
| Registros institucionales obtenidos de la API PROD | **12.320** |
| Códigos institucionales únicos | **12.320** |
| Documentos únicos (TipoDocumento + NumDocumento) | **11.654** |
| Páginas recorridas | 25 (500 por página) |
| Integridad de la extracción | **SIN incidencias** |
| Registros SIE equivalentes en Afiliaciones (local) | **11.827** |
| Diferencia de códigos (SIE − Afiliaciones) | **+493** |
| Dictamen | **FULL-MIGRATION-V2-01-READY** |

El universo institucional está **íntegro y verificado** (total declarado = total recibido,
sin páginas faltantes, sin códigos duplicados, sin estados desconocidos, `Vigente` presente en
el 100% de los registros). La diferencia de 493 códigos corresponde a **altas y reincorporaciones
posteriores al último sincronismo local** y está totalmente catalogada en el manifiesto
(391 identidades nuevas + 102 códigos nuevos de personas ya existentes). El resto de diferencias
son de estado y de datos personales, todas explicadas y clasificadas.

---

## 2. Fuente oficial y método

- **Base:** `https://secure2.iimp.org:8443/servicio-eventos/api` (PRODUCCIÓN).
- **Autenticación:** `POST /auth/login` con la cuenta técnica VTA existente (`ASSOCIATES_API_USER` /
  `ASSOCIATES_API_PASSWORD` del proyecto). Token Bearer, reutilizado; sin exponer secretos en logs.
- **Endpoint:** `POST /ventas/asociados/lista` con `{ "Pagina": N, "TamanioPagina": 500 }`,
  **sin** enviar `Tipo` (para recuperar todos los estados).
- **Recorrido:** página 1 → `TotalPaginas`, dinámico (no se fija el total). Orden estable por `Codigo`.
- **Límite:** 60 consultas/minuto respetado (separación de 1,2 s entre páginas; ~26 consultas totales).
  Gestión de `429` con `Retry-After` y reintentos acotados.
- **Verificación de integridad:** se controló que no hubiera cambios de `TotalRegistros`/`TotalPaginas`
  durante la pasada (los hubo en 0 páginas), por lo que **no fue necesaria una segunda extracción**
  (la foto fue estable).
- **Privacidad:** no se persistieron nombres, correos, teléfonos, direcciones ni números de documento.
  Solo se conservan códigos institucionales y hashes SHA-256 de la identidad documental
  (`reports/sie-associate-full-migration-v2-01/universe-hashed.jsonl`).

---

## 3. Integridad de la extracción

Controles aplicados y resultado:

| Control | Resultado |
|---|---:|
| Páginas faltantes | 0 |
| Cambios de `TotalRegistros` entre páginas | 0 |
| Cambios de `TotalPaginas` entre páginas | 0 |
| Respuestas incompletas (página no llena) | 0 |
| Códigos duplicados entre páginas | 0 |
| Códigos asociados a más de una identidad | 0 |
| Documentos inválidos / sin número | 0 |
| Tipos de documento desconocidos | 0 |
| Estados institucionales desconocidos | 0 |
| Registros sin campo `Vigente` | 0 |
| Errores de autenticación / transporte | 0 |
| Segunda pasada de verificación | No requerida (foto estable) |

**Tipos de documento soportados y observados** (se preservaron ceros a la izquierda):

| Tipo | Descripción | Registros |
|---|---|---:|
| `0` | No domiciliado | 6 |
| `1` | DNI | 11.799 |
| `4` | Carné de extranjería | 391 |
| `6` | RUC | 0 |
| `7` | Pasaporte | 123 |
| `A` | Carné diplomático | 1 |

**Estados institucionales** (todos los definidos por el contrato): `A`, `E`, `T`, `V`, `H`, `F`, `R`, `X`, `U`.
Ninguno desconocido.

---

## 4. Validación de la estructura actual (Prisma)

Fuente de verdad: `prisma/schema.prisma` (no se asumieron campos ni enums).

### 4.1. Modelos clave

- **`Person`** (`persons`): identidad por `@@unique([documentType, documentNumber])`.
  `documentType` es enum `DocumentType { DNI, CE, PASSPORT, OTHER }`. `associateCode` es `@unique`
  (columna legacy de **un solo** código).
- **`SieAssociateRecord`** (`sie_associate_records`): registra cada código institucional
  (`provider`, `externalCode` con `@@unique([externalCode])`), su `sourceDocumentType`,
  `documentNumber`, `sourceType` (letra del estado), `sourceDescription`, `personId` (FK nullable),
  `categoryId` → `MembershipCategory`, `linkStatus` (`LINKED/UNLINKED/CONFLICT`), `origin`,
  `incorporationKey`, `sequenceId`, `lastSyncedAt`.
- **`MembershipCategory`** (`membership_categories`): mapea cada letra de estado
  (`A, E, T, V, H, F, R, X, U`) a `mappedAffiliateType` / `mappedRoleSlug` / `allowsLogin`.
  Todas las 9 categorías están sembradas.
- **`SiePersonLink`** (`sie_person_links`): vínculo 1:1 (`personId @unique`, `epeCod @unique`).
- **`AssociateQuota`** (`associate_quotas`): cada obligación financiera conserva su
  `institutionalCode`, `orgCode`, `socCod`, `socPagIte`, `legacyKey` — la relación económica con su
  código institucional se preserva de forma independiente de la persona.
- **`AssociateCard`** (`associate_cards`): 1 carné por persona (`personId @unique`).
- **`MembershipApplication`** (`membership_applications`): postulaciones (no asociados).

### 4.2. Soporte para múltiples códigos por persona

- **No hay restricción** en `SieAssociateRecord` que impida varios códigos para la misma persona:
  `personId` es una FK simple con índice, **sin** unicidad. ✓ (varios registros pueden apuntar a la
  misma `Person`).
- **Restricciones a considerar en la fase de APPLY:**
  1. `Person.associateCode` es `@unique` y aloja **un** código. No puede representar el histórico
     multi-código; el "código vigente" se **deriva** hoy en runtime mediante
     `selectCurrentInstitutionalCode` (`modules/shared/Utils/institutionalCode.ts`), que usa
     `sourceType`/`category` y `linkStatus`, y devuelve `null` si hay más de un estado vigente.
  2. No existe columna `vigente` (ni `isCurrent`) en `SieAssociateRecord`. El nuevo flag `Vigente`
     de la API **no tiene dónde persistirse** sin un cambio de esquema (requiere autorización
     explícita: hoy `selectCurrentInstitutionalCode` lo reconstruye desde `sourceType`).
  3. `SiePersonLink` es 1:1 (`personId @unique`), insuficiente para representar varios `epeCod`
     por persona en un reingreso. Debe revisarse antes de generalizar el multi-código.

**Conclusión estructural:** la plataforma **sí** puede vincular múltiples códigos a una persona
(vía `SieAssociateRecord`), pero la noción de "código vigente" está derivada y no persistida, y hay
dos campos 1:1 (`Person.associateCode`, `SiePersonLink`) que acotan la representación del
multi-código. Ninguno de estos cambios se realizó en esta fase READ-ONLY.

---

## 5. Conciliación SIE vs Afiliaciones

> No se compara el universo institucional contra el total de `persons` (13.296, que incluye
> postulantes y otras identidades). La columna "Afiliaciones" usa los registros
> `sie_associate_records` con `provider = 'SIE'`.

| Indicador | SIE (API PROD) | Afiliaciones (local) | Diferencia |
|---|---:|---:|---:|
| Total de registros institucionales | 12.320 | 11.827 | **+493** |
| Códigos institucionales únicos | 12.320 | 11.827 | **+493** |
| Documentos únicos | 11.654 | 11.240 | **+414** |
| Personas con código vigente | 6.627 | 6.714 | −87 |
| Códigos históricos (no vigentes) | 5.692 | 5.021 | +671 |
| Personas con múltiples códigos | 354 | 283 | +71 |
| Personas sin código vigente | 5.027 | 4.521 | +506 |
| Activos (A) | 2.726 | 2.923 | −197 |
| Estudiantes (E) | 3.769 | 3.750 | +19 |
| Adherentes (T) | 4 | 4 | 0 |
| Vitalicios (V) | 121 | 121 | 0 |
| Honorarios (H) | 8 | 8 | 0 |
| Fallecidos (F) | 239 | 193 | +46 |
| Renunciantes (R) | 559 | 498 | +61 |
| Separados (X) | 4.595 | 4.031 | +564 |
| Anulados (U) | 299 | 299 | 0 |

### 5.1. Explicación de las diferencias

- **+493 códigos / +414 documentos:** altas y reincorporaciones ocurridas en el IIMP **después del
  último sincronismo local**. Desglose del manifiesto: **391 identidades nuevas** (`INSERT_PERSON`)
  + **102 códigos nuevos de personas ya existentes** (`INSERT_ASSOCIATE_CODE`). El universo crece
  con cada alta (el contrato indica ~12.320 hoy; la foto anterior del 07-12 era 11.829).
- **−197 Activos / +564 Separados (y +46 F, +61 R):** deriva de **estado**. Hay **205 códigos** que
  localmente figuran `A` (Activo) y la API hoy reporta `X` (Separado) — separaciones no propagadas
  (`UPDATE_INSTITUTIONAL_STATUS`). El resto de la deriva en F/R corresponde a reingresos donde el
  código viejo cambió de estado en el IIMP.
- **Personas "con/sin código vigente" con signo opuesto (−87 / +506):** consecuencia de la misma
  deriva de estado: la columna local considera "vigente" a códigos `A` que el IIMP ya dio de baja.
- **+71 personas con múltiples códigos:** nuevos reingresos incorporados desde el 07-12.
- **1 caso de "múltiples códigos vigentes":** ver §5.2 (excepción a registrar).

### 5.2. Excepciones a registrar para revisión institucional

1. **Múltiples `Vigente=true` para una misma identidad (1 caso).** Corresponde al caso aislado
   documentado en el contrato: una identidad DNI con dos códigos vigentes **10168** y **10254**
   (fusión pendiente en el IIMP). Según el contrato se toma como vigente el **código mayor (10254)**
   y se **preserva** el 10168. Clasificado como `MULTIPLE_CURRENT_CODES` (10254) +
   `PRESERVE_HISTORICAL_CODE` (10168).
2. **Conflicto de identidad (1 caso):** código `08401` (Carné de extranjería) cuyo documento resuelve
   a **más de una persona local** (`IDENTITY_CONFLICT`). Requiere decisión manual; no se fusiona
   automáticamente.
3. **Identidad con 299 códigos (1 caso).** Una identidad DNI acumula 299 códigos secuenciales
   (05523…05821), todos en estado `U` (Anulado) y sin `Vigente`. Es una anomalía de calidad de datos
   (posible lote anulado masivo / DNI corporativo). **No es conflicto** según la regla de negocio:
   todos se conservan como históricos. Queda registrada para revisión institucional.
4. **Tipos de documento sin equivalente local (7 casos):** 6 "No domiciliado" (`0`) y 1 "Carné
   diplomático" (`A`). El enum local `DocumentType` solo tiene `DNI/CE/PASSPORT/OTHER`, por lo que
   no hay mapeo directo (`UNSUPPORTED_DOCUMENT`). Requieren decisión de modelado (p. ej., extender el
   enum o mapear a `OTHER`) antes de su inserción.
5. **Registro local sin correspondencia en la API (1 caso):** código especial `99990004`
   (`LOCAL_ONLY_RECORD`), que no existe en el IIMP. **No es candidato a eliminación.**

### 5.3. Distribución de personas con múltiples códigos

| Códigos por identidad | Identidades |
|---:|---:|
| 2 | 338 |
| 3 | 15 |
| 299 | 1 (anomalía §5.2.3) |

---

## 6. Manifiesto de operaciones propuestas

Categorías adaptadas a la estructura real del proyecto. **No ejecutadas** (fase READ-ONLY).

| Operación | Cantidad | Descripción |
|---|---:|---|
| `MATCH` | 10.012 | Código ya conciliado (persona, estado y vigencia coinciden). |
| `UPDATE_PERSONAL_DATA` | 1.600 | Nombres/apellidos difieren entre la API y la persona local (heurística; requiere revisión caso a caso antes de tocar datos). |
| `INSERT_PERSON` | 391 | Identidad sin persona local y código sin registro. |
| `UPDATE_INSTITUTIONAL_STATUS` | 205 | Estado institucional local desactualizado (mayoritariamente local `A` → API `X`). |
| `INSERT_ASSOCIATE_CODE` | 102 | Código nuevo para persona ya existente (reincorporación); se agrega preservando el histórico. |
| `UNSUPPORTED_DOCUMENT` | 7 | Tipo de documento `0`/`A` sin equivalente en `DocumentType`. |
| `MULTIPLE_CURRENT_CODES` | 1 | Código principal (mayor) entre múltiples `Vigente=true`. |
| `PRESERVE_HISTORICAL_CODE` | 1 | Código `Vigente=true` redundante (fusión pendiente); se preserva sin eliminar. |
| `IDENTITY_CONFLICT` | 1 | Código cuyo documento resuelve a varias personas locales. |
| `LOCAL_ONLY_RECORD` | 1 | Registro local sin par en la API (código especial `99990004`). |
| `LINK_EXISTING_PERSON` | 0 | — |
| `UPDATE_CURRENT_CODE` | 0 | — |
| `REQUIRES_REVIEW` | 0 | — |

Notas:
- `UPDATE_PERSONAL_DATA` (1.600) es una **heurística de nombres** (normalización sin tildes/mayúsculas
  y comparación campo a campo). No implica actualización automática; el criterio de no sobrescribir
  datos locales válidos con valores nulos se mantiene (los campos `null` de la API no se propagan).
- Los 493 códigos nuevos y las 205 actualizaciones de estado son el núcleo del APPLY de la próxima fase.

---

## 7. Diferencias respecto a migraciones anteriores

| Métrica | 03-12 (masa) | 07-12 (live-05) | **09-12 (este informe)** |
|---|---:|---:|---:|
| Registros / códigos | ~11.826 (11.756 códigos) | 11.829 | **12.320** |
| Documentos únicos | — | 11.242 | **11.654** |
| Personas con múltiples códigos | — | 283 | **354** |
| Documentos sin persona local | — | 8 | 391 `INSERT_PERSON` |

Aclaración sobre el salto de "8" a "391": la métrica anterior ("documentos sin persona local")
se calculaba contra `sie_associate_records`; la nueva (`INSERT_PERSON`) se calcula contra la tabla
canónica `persons`, más estricta. Además el universo creció ~+491 códigos entre el 07-12 y el 09-12.
No hay regresión: los 391 son identidades del IIMP sin persona en `persons` (la mayoría altas
recientes), y se integrarán creando la persona en la fase de APPLY.

---

## 8. Impacto sobre funcionalidades existentes (evaluación, sin cambios)

- **Cuentas y autenticación:** el vínculo persona↔usuario es `User.personId @unique`; no se ve
  afectado por el multi-código. El "código vigente" que se muestra hoy se deriva en
  `selectCurrentInstitutionalCode`; al persistir el `Vigente` institucional se deberá alinear ese
  selector sin romper el login de reingresados.
- **Membresías / expedientes:** `MembershipApplication` no se altera; la migración solo añade
  `SieAssociateRecord` y, de ser necesario, crea `Person`.
- **Cuotas / pagos / comprobantes:** `AssociateQuota` conserva `institutionalCode`, `orgCode`,
  `socCod`, `socPagIte` y `legacyKey`. **No se reasigna ninguna cuota ni pago al código vigente**: la
  relación original de cada obligación con su código institucional se preserva.
- **Directorio / carnet virtual / Wallet (Google/Apple):** dependen de `selectCurrentInstitutionalCode`
  y de `AssociateCard.personId @unique`; no se ven afectados por añadir códigos históricos.
- **Beneficios / control de accesos:** se basan en `MembershipCategory` (estado) y persona; se
  mantienen.

---

## 9. Propuesta técnica para la fase de migración (APPLY posterior)

1. **Persistir el flag `Vigente`** en `SieAssociateRecord` (columna nueva, p. ej. `isCurrent`/`vigente`)
   o, en su defecto, derivarlo exclusivamente de `Tipo` (que es equivalente: `Vigente=true` ⟺
   `Tipo ∈ {A,E,T,V,H}`, verificado en esta auditoría). **Requiere autorización de esquema.**
2. **Resolver la identidad** por `TipoDocumento + NumDocumento`; **el código** por `Codigo`
   (independiente). Preservar ceros a la izquierda como cadena.
3. **Crear personas faltantes** (`INSERT_PERSON` 391) y **agregar códigos** (`INSERT_ASSOCIATE_CODE` 102)
   sin sobrescribir `Person.associateCode` (que es 1:1) ni reasignar cuotas.
4. **Aplicar actualizaciones de estado** (`UPDATE_INSTITUTIONAL_STATUS` 205) con respaldo transaccional
   y auditoría, sin tocar `linkStatus` de códigos en `CONFLICT`.
5. **Revisión institucional previa** para: multi-vigente (10168/10254), conflicto `08401`, identidad de
   299 códigos, y tipos de documento `0`/`A`.
6. **Carnet/Wallet:** regenerar solo si cambia el código vigente; no por añadir históricos.
7. **Post-migración:** deshabilitar la API de lista solo tras verificar 100% de paridad
   (`UPDATE dbo.ABPSI10 SET ParSisFlg3 = 'N' WHERE ParSisCod = 222`), según el contrato.

---

## 10. Riesgos y bloqueantes

| Riesgo | Severidad | Mitigación |
|---|---|---|
| Fusión pendiente (multi-vigente 10168/10254) | Media | No tocar hasta que el IIMP fusione; mientras, usar el mayor. |
| Identidad con 299 códigos (anomalía de datos) | Media | Preservar como históricos; escalar al IIMP. |
| Tipos de documento `0`/`A` sin enum local | Media | Decidir modelado (extender `DocumentType` o mapear a `OTHER`). |
| `UPDATE_PERSONAL_DATA` heurístico (1.600) | Media | Nunca aplicar ciegamente; comparar antes de sobrescribir. |
| Necesidad de columna `Vigente` (esquema) | Alta (autorización) | Bloqueante de diseño: sin ella el flag institucional no se persiste. |
| `SiePersonLink` 1:1 vs multi-código | Baja | Revisar solo si se materializan reingresos con múltiples `epeCod`. |

**Bloqueantes reales para la fase de APPLY:** (1) autorización para la columna `Vigente`/`isCurrent`
en `SieAssociateRecord`; (2) decisión de modelado para tipos `0`/`A`. No hay bloqueantes en esta fase
de diagnóstico.

---

## 11. Plan de reversión (para fases posteriores de escritura)

1. **Respaldo lógico previo** de `sie_associate_records`, `persons`, `membership_categories` y
   `associate_quotas` afectadas (solo identificadores, sin datos personales en el respaldo).
2. **Transacciones por lote** con `AuditLog` (acción/entidad/oldValues/newValues) por cada operación.
3. **Idempotencia** por `externalCode` (`@@unique`) y por identidad `@@unique([documentType, documentNumber])`.
4. **Reversión:** restaurar filas `sie_associate_records` previas y re-vincular `personId` original;
   las personas creadas por `INSERT_PERSON` se pueden desvincular (no eliminar físicamente) si son
   erróneas, dado que `onDelete` de la FK es `SetNull`.
5. **No deshabilitar la API institucional** hasta validar el 100% de conciliación post-APPLY.

---

## 12. Criterios de aceptación verificables

- Extracción PROD: `TotalRegistros == registros recibidos == códigos únicos` (12.320 ✓).
- Sin páginas faltantes, duplicados ni estados desconocidos (✓, §3).
- 100% de códigos institucionales representados en el manifiesto (12.320 = suma de categorías ✓).
- Toda diferencia explicada y catalogada (✓, §5.1 / §6).
- Ningún dato personal persistido (✓, solo hashes SHA-256).
- El flag `Vigente` y el caso multi-vigente documentados para revisión institucional (✓, §5.2).
- Ninguna cuota/pago reasignado y ninguna identidad fusionada en esta fase (✓).

---

## 13. Dictamen final

**`FULL-MIGRATION-V2-01-READY`**

El diagnóstico de conciliación está **completo y verificado**: universo íntegro (12.320/12.320),
sin incidencias de integridad, sin diferencias sin explicar, y con un manifiesto de operaciones
clasificado al 100%. La fase siguiente (APPLY) podrá ejecutarse una vez resueltos los dos puntos de
autorización señalados en §10 (columna `Vigente` y tipos de documento `0`/`A`), sin reasignar cuotas
ni fusionar identidades, y preservando personas, códigos históricos, estados y vigencias.

---

## 14. Entregables generados

| Archivo | Contenido |
|---|---|
| `docs/migration/SIE-ASSOCIATE-FULL-MIGRATION-V2-01-REPORT.md` | Este informe. |
| `reports/sie-associate-full-migration-v2-01/summary.json` | Resumen + integridad + dictamen. |
| `reports/sie-associate-full-migration-v2-01/reconciliation.json` | Tabla de conciliación SIE vs Afiliaciones. |
| `reports/sie-associate-full-migration-v2-01/manifest-summary.json` | Manifiesto de operaciones (conteos + muestras protegidas). |
| `reports/sie-associate-full-migration-v2-01/integrity.json` | Controles de integridad por pasada. |
| `reports/sie-associate-full-migration-v2-01/universe-hashed.jsonl` | Universo por código (hash de identidad, sin PII). |

Runner de solo lectura: `scripts/sie-associate-full-migration-v2-01-audit.ts`
(`npx tsx scripts/sie-associate-full-migration-v2-01-audit.ts`).
