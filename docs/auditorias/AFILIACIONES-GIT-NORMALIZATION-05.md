# AFILIACIONES-GIT-NORMALIZATION-05

## Crear rama development y auditar seguridad antes de QA

- **Proyecto:** Afiliaciones IIMP
- **Repositorio:** `iimp-projects/new-afiliaciones-iimp` (GitHub)
- **Consolidación aprobada:** `8c4de8ea44b3b5bd9540a90d666e6954bcfbcbe2`
- **Fecha:** 2026-10-22
- **Modalidad:** Verificación + auditoría de seguridad + propuesta de protección. **La creación de `development` quedó DETENIDA por divergencia detectada (ver §1.4).**

Hallazgos clasificados: **CONFIRMADO** · **PROBABLE** · **NO VERIFICADO**.

---

## 1. Resumen ejecutivo

1. La consolidación remota sigue en `8c4de8e` (CONFIRMADO). `development` no existe todavía.
2. **Se detectó una divergencia nueva:** la rama `integration/niubiz-cert-02-qa` avanzó de `0345d13` a `6a77039` (`fix(pagos): mostrar monto real y capturar código postal del titular`), que **no está en la consolidación** y además modifica archivos que la consolidación ya tocó (`ApplicationRepository.ts`, `UpdateDraftService.ts`, `env.ts`, `onemine/route.test.ts`).
   - Conforme a la instrucción de FASE 01 («si aparece divergencia inesperada, detener la creación y reportar»), **la creación de `development` quedó detenida** y se reporta con un plan de integración.
3. La auditoría Dependabot (81 alertas en `master`) revela que **la mayoría son alertas obsoletas (stale)**: las versiones resueltas en el lockfile ya están parcheadas (`next` 16.3.8, `@auth/core` 0.41.3, `nodemailer` 10.0.13, etc.).
4. La revisión documental de `ensureDocument` confirma **sin borrados destructivos ni duplicados exactos**, pero identifica dos riesgos: (a) sin determinación de «documento vigente» al reemplazar, y (b) sin restricción de unicidad a nivel BD ante concurrencia.

---

## 2. Verificaciones previas (FASE 01)

### 2.1 Consolidación remota (CONFIRMADO)
| Ref | SHA |
|---|---|
| `origin/consolidation/afiliaciones-consolidacion-03` | `8c4de8ea44b3b5bd9540a90d666e6954bcfbcbe2` |

Coincide exactamente con el SHA aprobado.

### 2.2 `development` (CONFIRMADO)
- `origin/development`: **NO EXISTE**.
- `development` (local): **NO EXISTE**.

### 2.3 Cambios locales / worktrees (CONFIRMADO)
- Worktree principal (`afiliaciones-desarrollo`) ahora en `6a77039` (rama Niubiz), con los mismos 8 archivos modificados sin commitear + `instrumentation-node.ts` + informes de auditoría. **Intactos.**
- Worktree de consolidación en `8c4de8e`, limpio.

### 2.4 Divergencia detectada (CONFIRMADO) — motivo de detención
```
origin/integration/niubiz-cert-02-qa: 0345d13  →  6a77039  (+1 commit)
```
`6a77039` `fix(pagos): mostrar monto real y capturar código postal del titular`:
- Añade `GET /api/payments/amount` (resolver monto real antes de la sesión).
- Añade `postalCode` a la postulación y lo persiste en `Address.zipCode` (corrige el 503 «cardholderPostalCode»).
- **10 archivos**, solapando 4 archivos ya modificados por la consolidación (`ApplicationRepository.ts`, `UpdateDraftService.ts`, `env.ts`, `onemine/route.test.ts`).

**Consecuencia:** hay dos líneas divergentes:
- `consolidation` (`8c4de8e`) = master + Niubiz(→`0345d13`) + **recuperación documental** (`8fe8b9f`).
- `niubiz` (`6a77039`) = master + Niubiz(→`0345d13`) + **postalCode/monto**, **SIN** recuperación documental.

La integración de `6a77039` sobre la consolidación producirá conflictos en los archivos solapados.

---

## 3. Crear development (FASE 02) — DETENIDO

**No se creó `development`.** Se detuvo por la divergencia `6a77039` (FASE 01).

### 3.1 Plan recomendado (requiere autorización)

**Opción A (recomendada):** integrar `6a77039` en la consolidación **antes** de crear `development`:
1. Cherry-pick/merge de `6a77039` sobre `8c4de8e`, resolviendo por archivo (preservando `ensureDocument`/`deepMergeDraft` de `8fe8b9f` + `postalCode`/`amount` de `6a77039`).
2. Revalidar (typecheck/lint/test/build/security).
3. Actualizar `origin/consolidation/afiliaciones-consolidacion-03` (sin force push) y crear `development` desde el nuevo SHA.

**Opción B:** crear `development` desde `8c4de8e` ya, y luego PR de `6a77039` (quedaría temporalmente sin la corrección de código postal/monto).

**Comandos de referencia (Opción A, no ejecutados):**
```bash
git checkout -b development 8c4de8e     # tras integrar 6a77039
git push -u origin development          # sin force push
```

---

## 4. Auditoría Dependabot (FASE 03)

### 4.1 Inventario (CONFIRMADO — estado actualizado vía API)
| Severidad | Count |
|---|---:|
| critical | 9 |
| high | 33 |
| moderate | 36 |
| low | 3 |
| **Total** | **81** |

Distribución por paquete: `next` 32 · `nodemailer` 14 · `fast-uri` 7 · `hono` 7 · `next-auth` 4 · `@auth/core` 3 · `postcss` 3 · `sharp` 2 · `js-yaml` 2 · `@hono/node-server` 1 · `brace-expansion` 1 · `source-map-js` 1 · `nanoid` 1 · `browserslist` 1 · `mysql2` 1 · `baseline-browser-mapping` 1.

### 4.2 Versiones resueltas vs parcheadas (CONFIRMADO)

| Paquete | Resuelto | Patched (primera versión corregida) | Veredicto |
|---|---|---|---|
| `next` | **16.3.8** | 16.3.3 / 16.3.6 (critical), 16.2.11 / 16.3.8 (high) | **Parcheado → alertas stale** |
| `@auth/core` | **0.41.3** | 0.41.3 | **Parcheado (exacto)** |
| `next-auth` | **5.0.0-beta.32** | 5.0.0-beta.32 | **Parcheado (exacto)** |
| `nodemailer` | **10.0.13** | 9.1.0 / 10.0.6 | **Parcheado** |
| `nanoid` | **3.3.19** | 3.3.18 | Parcheado |
| `sharp` | **0.35.4** | 0.35.4 / 0.35.0 | Parcheado |
| `postcss` | **8.5.25** | 8.5.18 / 8.5.12 | Parcheado |
| `source-map-js` | **1.2.2** | 1.2.2 | Parcheado |
| `js-yaml` | **4.3.2** | 4.3.1 / 4.3.2 | Parcheado |
| `browserslist` | **4.29.0** | 4.28.7 | Parcheado |
| `hono` / `@hono/node-server` / `fast-uri` / `mysql2` | **ausentes del lockfile** | — | **Stale (ya no son dependencias)** |
| `brace-expansion` | **1.1.21** | — | **Probablemente VIGENTE (transitiva dev)** |

### 4.3 Conclusiones de impacto (PROBABLE, basado en evidencia de versiones)
- **Autenticación (`@auth/core`, `next-auth`):** las advisories críticas están parcheadas en las versiones resueltas. **Sin exposición vigente confirmada.**
- **Pagos (`next`):** las advisories críticas/high de `next` están parcheadas en 16.3.8. **Sin exposición vigente confirmada.**
- **Comunicaciones (`nodemailer`):** parcheado en 10.0.13. **Sin exposición vigente confirmada.**
- **Coherente con `security:runtime` = PASS** (0 CRITICAL / 0 HIGH en árbol de producción).
- **Único riesgo plausible vigente:** `brace-expansion 1.1.21` (transitiva/dev, vía `glob@7`) y posibles moderadas transitivas de tooling.

### 4.4 Acciones recomendadas (NO ejecutadas)
1. Re-disparar el escaneo de Dependabot para que **auto-descarte** las alertas stale.
2. Revisar/eliminar `brace-expansion` (transitiva de `glob@7`/`rimraf@2`, tooling dev) y las moderadas dev restantes.
3. **No** actualizar `next`/`next-auth`/`nodemailer` sin autorización (están en versiones ya parcheadas).
4. **No** desactivar alertas ni relajar quality gates.

---

## 5. Revisión documental de `ensureDocument` (FASE 04)

### 5.1 Hallazgos (CONFIRMADO por código/esquema)

| Aspecto | Estado | Detalle |
|---|---|---|
| Reemplazo de documentos | **Retiene la referencia anterior** | `ensureDocument` solo inserta si `(applicationId, fileUrl)` no existe; nunca borra. Reemplazar un documento (nueva URL) deja la fila vieja. |
| Documento vigente | **No determinado** | `findSwornDeclaration` usa `findFirst({ where: { applicationId, category } })` **sin `orderBy`**. Con 2 filas de la misma categoría, devuelve una arbitraria. |
| Conservación de historial | **Sí** | Sin borrado; categorías históricas (CV, RECOMMENDATION_LETTER, PAYMENT_VOUCHER, DEGREE_CERTIFICATE) intactas. |
| Consultas de lectura | `findFirst` (single) | `findSwornDeclaration`, `file/route.ts`; `update` en `AssociateProfileService` (foto). No hay `findMany` que liste todas. |
| Duplicaciones visibles | **Limitadas** | Lecturas con `findFirst` no exponen listas duplicadas, pero pueden devolver un documento **obsoleto** (sin orden). |
| Unicidad | **Sin constraint** | `ApplicationDocument` no tiene `@@unique` en `(applicationId, fileUrl)` ni `(applicationId, category)`. |
| Concurrencia | **Sin protección BD** | `findFirst` → `create` en transacción sin índice único: dos escrituras concurrentes podrían insertar duplicados. |

### 5.2 Solución propuesta (NO implementada)
1. Añadir índice único `@@unique([applicationId, fileUrl])` (o por categoría si el negocio exige un único vigente) en `ApplicationDocument`.
2. Determinar «documento vigente»: `orderBy: { createdAt: "desc" }` en `findSwornDeclaration` (y equivalentes).
3. Opcional: ruta de **reemplazo** autorizada (borrar anterior + crear nuevo) para categorías singulares (`ID_DOCUMENT`, `SWORN_DECLARATION`), sin reintroducir `deleteMany` masivo.
4. Manejar `P2002` (unique violation) en `ensureDocument` para concurrencia.

> Requiere modificación de `schema.prisma` y una migración → **bloqueado hasta autorización explícita** (AGENTS.md prohíbe tocar `schema.prisma`/migraciones sin permiso).

---

## 6. Protección de GitHub (FASE 05 — propuesta, sin cambios)

| Objetivo | Propuesta |
|---|---|
| `master` | Branch protection: PR obligatorio, ≥1 aprobación, sin push directo, required status checks (`verify`, `docker-artifact`). |
| `development` | Protección con PR obligatorio + checks; base para integración de features. |
| `qa/stable` | Protección con `deployment_branch_policy` en el entorno `qa` (solo ramas autorizadas). |
| Secret scanning | Activar (push protection + alertas). Hoy **DESHABILITADO**. |
| Rulesets | Crear ruleset que cubra `master`/`development`/`qa/stable` (required checks + reviewers). |
| Entorno `prod` | Crear con aprobación obligatoria y `deployment_branch_policy: master`. |
| Permisos | Revisar collaborators (3 admin + 3 push); mínimos necesarios. |
| Visibilidad | Evaluar pasar a privado (decisión del owner; **no** cambiar sin autorización). |

---

## 7. Plan de integración QA y bloqueos antes de PROD

### 7.1 Plan de integración QA (no ejecutado)
1. Resolver la divergencia `6a77039` (Opción A recomendada).
2. Crear `development` desde la consolidación actualizada.
3. Alinear `qa/stable` desde `development` (PR).
4. Desplegar QA desde `qa/stable` (no desde ramas arbitrarias).
5. Verificar: pago (monto real + postalCode), términos, recuperación documental.

### 7.2 Bloqueos antes de PROD
- **`LEGAL_APPROVAL_STATUS = PENDING`** (Niubiz sin aprobación contractual).
- Callback Niubiz sin firma del proveedor (solo referencia firmada de la app).
- `master` sigue en `follow-redirects` 1.16.0 (el parche está en consolidación, no en `master`).
- Repo PUBLIC + sin branch protection + secret scanning OFF.
- `brace-expansion 1.1.21` y alertas dev transitivas sin resolver.
- SHA real de PROD **NO VERIFICADO** (sin acceso AWS).

---

## FLAGS FINALES

```text
NORMALIZATION_STATUS         = DETENIDO (divergencia 6a77039 en rama Niubiz)
DEVELOPMENT_BRANCH_EXISTS    = NO (no creada)
CONSOLIDATION_REMOTE_SHA     = 8c4de8ea44b3b5bd9540a90d666e6954bcfbcbe2 (intacta)
NIUBIZ_BRANCH_HEAD           = 6a77039be6ac8a315561c3ebca114adecbab99fb (+1 commit pendiente)
DEPENDABOT_ALERTS            = 81 (9 critical / 33 high) — mayormente STALE (versiones resueltas ya parcheadas)
DOCUMENT_REVIEW              = sin deleteMany destructivo; sin unicidad BD; vigente no determinado
SECURITY_REVIEW_STATUS       = RIESGO (PUBLIC, sin protection, secret scanning OFF)
BLOCKING_BEFORE_DEVELOPMENT  = integrar 6a77039 (conflictos en 4 archivos)
BLOCKING_BEFORE_PROD         = LEGAL PENDING + follow-redirects en master + protección GitHub
```

---

### Limitaciones registradas
- **AWS/PROD:** sin acceso → SHA de PROD **NO VERIFICADO**.
- **GitHub:** acceso autenticado; solo lectura en esta intervención (no se creó `development`, no se tocó ninguna rama principal).
- **No se ejecutó:** creación de `development`, migraciones, cambios AWS, despliegues, modificación de dependencias ni de reglas de seguridad.
- **Trabajo local:** preservado; no se sobrescribió nada.
