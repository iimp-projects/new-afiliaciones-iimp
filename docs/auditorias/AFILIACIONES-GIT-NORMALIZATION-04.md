# AFILIACIONES-GIT-NORMALIZATION-04

## Preservar consolidación y preparar rama development

- **Proyecto:** Afiliaciones IIMP
- **Repositorio:** `iimp-projects/new-afiliaciones-iimp` (GitHub)
- **Base consolidada:** `8c4de8e`
- **Rama:** `consolidation/afiliaciones-consolidacion-03`
- **Fecha:** 2026-10-22
- **Modalidad:** Verificación + preservación remota (push de rama temporal) + preparación de plan. Sin tocar `master`/`qa/stable`/PROD, sin migraciones, sin despliegues.

Hallazgos clasificados: **CONFIRMADO** · **PROBABLE** · **NO VERIFICADO**.

---

## 1. Resumen ejecutivo

1. La rama de consolidación **se preservó remotamente** en `origin/consolidation/afiliaciones-consolidacion-03` = `8c4de8e` (push sin force, rama nueva). **CONFIRMADO.**
2. El último QA (`39808953753`, SHA `0345d13`) finalizó **SUCCESS**. QA corre el commit base de la consolidación (Niubiz + follow-redirects), **sin** el commit documental `8c4de8e`.
3. La consolidación está **7 commits por delante de `master`** y **13 por delante de `qa/stable`** (cadena lineal).
4. **No existe rama `development`** (ni local ni remota) → se prepara propuesta para crearla desde `8c4de8e`.
5. Revisión funcional completa: todas las funcionalidades objetivo presentes. La revisión específica de operaciones documentales confirmó que **no queda ningún `deleteMany` destructivo** y que la sincronización es idempotente por `fileUrl`.

---

## 2. SHA remoto de consolidación (FASE 01 y 02)

| Campo | Valor |
|---|---|
| Commit consolidado | `8c4de8ea44b3b5bd9540a90d666e6954bcfbcbe2` |
| Rama local | `consolidation/afiliaciones-consolidacion-03` → `8c4de8e` |
| Rama remota creada | `origin/consolidation/afiliaciones-consolidacion-03` → `8c4de8e` |
| Método de publicación | `git push origin ...:refs/heads/consolidation/afiliaciones-consolidacion-03` (sin `--force`) |
| ¿Rama remota preexistente? | No (verificado con `git ls-remote` antes del push) |

**CONFIRMADO:** `8c4de8e` está disponible remotamente; `git merge-base --is-ancestor 8c4de8e origin/consolidation/...` = 0.

### Estado del worktree de consolidación (CONFIRMADO)
Limpio: único archivo sin trackear es `AFILIACIONES-GIT-CONSOLIDATION-03.md` (el informe). Sin cambios pendientes.

### Commits pendientes en la rama Niubiz (CONFIRMADO)
`origin/integration/niubiz-cert-02-qa` = `0345d13`, sin commits posteriores. La base de la consolidación está al día.

---

## 3. Estado del último QA (FASE 01)

| Campo | Valor |
|---|---|
| Run | `39808953753` |
| Rama | `integration/niubiz-cert-02-qa` |
| SHA | `0345d13c2db7962072cdd26724096dd4394732c9` |
| Conclusión | **success** |
| Inicio/fin | 2026-10-22T15:52:50Z → 16:00:12Z |

**CONFIRMADO:** QA está desplegado en `0345d13` (base de la consolidación). El commit documental (`8c4de8e`) **no** está en QA aún.

---

## 4. Diferencias con ramas principales (FASE 01)

| Comparación | Ahead | Behind | Merge-base | Interpretación |
|---|---:|---:|---|---|
| Consolidación (`8c4de8e`) ↔ `origin/master` (`5bbb30c`) | 0 | 7 | `5bbb30c` (master es ancestro) | consolidación = master + 7 commits |
| Consolidación ↔ `origin/qa/stable` (`869a117`) | 0 | 13 | `869a117` (qa/stable es ancestro) | consolidación = qa/stable + 13 commits |

Commits de la consolidación sobre `master`:
```
8c4de8e  feat(consolidacion): sincronización documental no destructiva (8fe8b9f)
0345d13  fix(niubiz): dataMap con dirección real del titular
c153a21  fix(niubiz): checkbox único + botón pago siempre visible
18deb84  fix(security): follow-redirects 1.16.1
18b7292  feat(niubiz): homologar UX pago + PDF términos
af878a8  docs(niubiz): CERT-02
dd0aecb  feat(niubiz): corrección Niubiz V3
```

Topología resultante (cadena lineal, **CONFIRMADO**):
```
origin/qa/stable (869a117) → origin/master (5bbb30c) → consolidation (8c4de8e)
```

---

## 5. Validaciones funcionales (FASE 03)

### 5.1 Presencia de funcionalidades (CONFIRMADO)

| Funcionalidad | Evidencia | Estado |
|---|---|---|
| Niubiz CERT-02 + dataMap (dirección real del titular) | `0345d13`, `NiubizPaymentProvider.ts`, `PaymentRepository.ts` | PRESENTE |
| Términos y Condiciones (PDF) | `public/docs/terminos-condiciones.pdf` | PRESENTE |
| Checkbox unificado + botón pago visible | `c153a21`, `PaymentProcessStep.tsx` (sin `TermsAndConditionsCard`) | PRESENTE |
| MDD4/MDD32/MDD75/MDD77 | `NiubizPaymentProvider.ts` + `NiubizCertification.test.ts` | PRESENTE |
| Recuperación documental no destructiva | `ensureDocument` en `ApplicationRepository` y `UpdateDraftService`; sin `deleteMany` | PRESENTE |
| Compatibilidad expedientes legacy | `isLegacy` + `DocumentCategory` (CV, RECOMMENDATION_LETTER, PAYMENT_VOUCHER, DEGREE_CERTIFICATE) preservados | PRESENTE |
| SMTP DEFAULT | `CampaignMailService` con `new MailService()`; no se tocó | PRESENTE |
| Adjuntos opcionales (expedientes) | `StatusChangeAttachmentService.ts` (ya en master) | PRESENTE |
| `follow-redirects` 1.16.1 | `package.json` overrides | PRESENTE |

### 5.2 Revisión específica de operaciones documentales (actualización/eliminación) — FASE 03

**Hallazgos (CONFIRMADO):**
1. **No queda ningún `deleteMany`/`delete` de `applicationDocument`** en código de producción de la rama consolidada (solo aparece en aserciones `not.toHaveBeenCalled()` de los tests).
2. **Idempotencia por `fileUrl`:** `ensureDocument` consulta `findFirst({ where: { applicationId, fileUrl } })` y solo inserta si no existe → **no duplica la misma referencia**.
3. **Múltiples archivos por categoría (`OTHER`) preservados** (intencional, cubierto por TEST-07).
4. **Categorías históricas intactas:** CV, RECOMMENDATION_LETTER, PAYMENT_VOUCHER, DEGREE_CERTIFICATE ya no son barridas por el sync (el `deleteMany` anterior las eliminaba).

**Matiz de comportamiento (PROBABLE, a documentar):**
- El sync ya **no elimina nada**. Si un postulante **reemplaza** un documento (misma categoría, distinta `fileUrl`), la referencia anterior **permanece** (no se borra) y se añade la nueva. Esto evita la pérdida de datos (objetivo del fix) pero puede dejar referencias obsoletas en `ID_DOCUMENT`/`SWORN_DECLARATION`.
- No hay ruta de borrado explícita en el sync. Si el dominio requiere "reemplazo = borrar viejo + crear nuevo", debe implementarse como un paso de limpieza **autorizado e independiente**, no re-introducir `deleteMany` masivo.

**Conclusión:** la corrección **no bloquea eliminaciones legítimas del flujo existente** (antes tampoco había un borrado selectivo; era un borrado total), y **no ocasiona duplicados exactos** (dedup por `fileUrl`). El único efecto es la retención de referencias reemplazadas, que es el comportamiento deseado para preservar historial.

---

## 6. Preparación de development (FASE 04)

### 6.1 Existencia (CONFIRMADO)
- `origin/development`: **NO EXISTE**.
- `development` (local): **NO EXISTE**.

### 6.2 Propuesta (NO ejecutada — requiere revisión explícita)

Como **no existe** `development`, se propone crearla a partir del commit consolidado:

```
git checkout -b development 8c4de8e        # rama local nueva
git push -u origin development             # publicar (sin force, rama nueva)
```

**Plan exacto de promoción (cuando se autorice):**
1. Revisar `origin/consolidation/afiliaciones-consolidacion-03` (`8c4de8e`).
2. Crear `development` desde `8c4de8e` y publicar.
3. Abrir PR `consolidation/afiliaciones-consolidacion-03 → development` (o `development → master`) según el flujo aprobado.
4. Alinear `qa/stable` desde `development` tras validación.
5. Mantener `master` como única fuente autorizada para PROD.

### 6.3 Acciones que requieren autorización
- Crear/renombrar `development` en el remoto.
- Cualquier push a `master`, `qa/stable` o `development`.
- Cambiar la visibilidad del repositorio o las reglas de protección.
- Ejecutar migraciones o desplegar (QA/PROD).

---

## 7. Seguridad (FASE 05 — revisión, sin cambios)

| Aspecto | Estado | Notas |
|---|---|---|
| Visibilidad | **PUBLIC** | sin cambios |
| Protección `master` | **NO configurada** | sin cambios |
| Rulesets | **ninguno** | sin cambios |
| Entorno GitHub | solo `qa` (sin protection rules ni `deployment_branch_policy`) | sin cambios |
| Secret scanning | **DESHABILITADO** | sin cambios |
| Dependabot alerts (rama por defecto `master`) | **81 abiertas** | 9 critical, 33 high, 36 moderate, 3 low |
| `follow-redirects` | 1.16.1 en consolidación; 1.16.0 en `master` | ver §7.1 |

### 7.1 Distribución de dependabot alerts (default branch) — CONFIRMADO
| Paquete | Alerts | Ámbito |
|---|---:|---|
| `next` (16.3.8) | 32 | runtime |
| `nodemailer` | 14 | runtime |
| `fast-uri` | 7 | development |
| `hono` / `@hono/node-server` | 8 | runtime/transitivo |
| `next-auth` / `@auth/core` | 7 | runtime |
| `postcss`, `sharp`, `source-map-js`, `nanoid`, `js-yaml`, etc. | resto | mixto |

> **Matiz importante (PROBABLE):** el gate `security:runtime` (npm `audit --omit=dev --omit=optional`) reportó **0 CRITICAL / 0 HIGH** en la rama consolidada, mientras Dependabot reporta critical/high runtime (p. ej. `next` 16.3.8, `@auth/core`). La discrepancia se debe a fuentes de advisories distintas (npm vs GitHub Advisory Database). **La rama consolidada no elimina esta exposición heredada** (viene de `master`); se recomienda una revisión dedicada de las advisories de `next`/`@auth/core` antes de producción.

### 7.2 Recomendaciones (sin cambios todavía)
1. Activar branch protection + ruleset en `master` (y, al crearse, en `development`/`qa/stable`).
2. Activar **secret scanning** (push protection + alertas).
3. Restringir entorno `qa` con `deployment_branch_policy`.
4. Crear entorno `prod` con aprobación obligatoria.
5. Revisar las advisories críticas de `next`/`@auth/core` (fuera del alcance de esta consolidación).
6. Mantener quality gates (`security:runtime` blocking, `security:secrets`, `check`, `build`).

---

## 8. Riesgos pendientes

| Riesgo | Severidad | Estado |
|---|---|---|
| `LEGAL_APPROVAL_STATUS = PENDING` (Niubiz sin aprobación) | ALTA | CONFIRMADO |
| `master` sigue en `follow-redirects` 1.16.0 | ALTA | CONFIRMADO |
| Repo PUBLIC + sin protección + secret scanning OFF | ALTA | CONFIRMADO |
| Dependabot: 9 critical / 33 high en `master` (heredadas) | ALTA | CONFIRMADO |
| QA desplegado en `0345d13` sin el commit documental `8c4de8e` | MEDIA | CONFIRMADO |
| Retención de documentos reemplazados (trade-off del sync no destructivo) | BAJA | PROBABLE |
| `development` no existe → flujo de integración aún no formalizado | MEDIA | CONFIRMADO |

---

## FLAGS FINALES

```text
NORMALIZATION_STATUS         = PREPARADO  (rama remota preservada, plan listo, sin mover ramas principales)
CONSOLIDATION_REMOTE_SHA     = 8c4de8ea44b3b5bd9540a90d666e6954bcfbcbe2
QA_LAST_RUN                  = 39808953753 success (SHA 0345d13)
DEVELOPMENT_BRANCH_EXISTS    = NO
DOCUMENT_OPERATIONS_REVIEW   = SIN deleteMany destructivo + idempotente por fileUrl
SMTP_DEFAULT_PRESERVED       = SI
FOLLOW_REDIRECTS             = 1.16.1 (consolidación) / 1.16.0 (master)
SECURITY_REVIEW_STATUS       = RIESGO (PUBLIC, sin protection, secret scanning OFF, 81 dependabot alerts)
READY_FOR_DEVELOPMENT        = SI (pendiente autorización para crear/ramificar development)
READY_FOR_QA                 = NO (no desplegado; documental pendiente en QA)
READY_FOR_PROD               = NO (LEGAL PENDING + dependabot críticas + PROD SHA no confirmado)
```

---

### Limitaciones registradas
- **AWS/PROD:** sin acceso → SHA real de PROD **NO VERIFICADO**.
- **GitHub:** acceso autenticado; solo se publicó la rama temporal `consolidation/afiliaciones-consolidacion-03` (sin force push, sin tocar otras ramas).
- **No se ejecutó:** push a `master`/`qa/stable`/`development`, migraciones, despliegues, cambios AWS, ni modificación de configuraciones de seguridad.
- **Trabajo local:** no se descartó ni sobrescribió.
