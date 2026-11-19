# AFILIACIONES-GIT-CONSOLIDATION-03

## Consolidación segura de ramas DEV / QA / PROD

- **Proyecto:** Afiliaciones IIMP
- **Repositorio:** `iimp-projects/new-afiliaciones-iimp` (GitHub)
- **Directorio principal:** `C:\xampp\htdocs\afiliaciones-desarrollo`
- **Referencias:** `AFILIACIONES-GIT-AUDIT-01.md`, `AFILIACIONES-GIT-RECOVERY-02.md`
- **Fecha:** 2026-10-22
- **Modalidad:** Consolidación LOCAL en worktree aislado. Sin push, sin merge a ramas principales, sin migraciones en BD compartida, sin despliegues.

Hallazgos clasificados: **CONFIRMADO** · **PROBABLE** · **NO VERIFICADO**.

---

## 1. Resumen ejecutivo

Se creó una **rama temporal de consolidación** `consolidation/afiliaciones-consolidacion-03` en un worktree aislado, basada en la referencia remota verificada `origin/integration/niubiz-cert-02-qa` (`0345d13`), que ya contiene **todo `master` + Niubiz CERT-02 + fix `follow-redirects`**. Sobre ella se incorporó selectivamente el fix documental `8fe8b9f` (sincronización no destructiva + `deepMergeDraft`).

Resultado validado: **typecheck 0 errores · ESLint 0 errores · 1890 tests PASS · build PASS · security:runtime PASS (0 CRITICAL / 0 HIGH) · prisma validate válido**.

No se integró `74bb8d8` (SMTP) por su `@default(PROV)` incompatible, ni se re-aplicó `e799400` (adjuntos) porque ya está integrado en `master`.

---

## 2. Rama temporal utilizada

| Campo | Valor |
|---|---|
| Rama | `consolidation/afiliaciones-consolidacion-03` |
| HEAD final | `8c4de8e` `feat(consolidacion): integrar sincronización documental no destructiva (8fe8b9f)` |
| Base | `origin/integration/niubiz-cert-02-qa` = `0345d13` `fix(niubiz): usar dirección real del titular en dataMap de sesión` |
| Worktree | `C:\Users\maxic\AppData\Local\Temp\opencode\afiliaciones-consolidation-03` |
| Tracking | `origin/integration/niubiz-cert-02-qa` (sin push) |
| Estado | Local, lista para revisión. **No pusheada.** |

> `master`, `qa/stable` y todas las ramas existentes permanecen **intactas**. No se descartó trabajo local (los cambios sin commitear del worktree principal quedaron tal cual).

---

## 3. Commits incorporados

| Commit | Contenido | Método |
|---|---|---|
| `dd0aecb` | Niubiz V3 corrección integral (Security/Session/Checkout/Authorization, MDD) | ya en base (ancestro de `0345d13`) |
| `af878a8` | docs Niubiz CERT-02 | ya en base |
| `18b7292` | homologar UX pago + PDF términos + fix build | ya en base |
| `18deb84` | **follow-redirects 1.16.1** | ya en base |
| `c153a21` | checkbox único + botón pago siempre visible | ya en base |
| `0345d13` | dataMap con dirección real del titular | ya en base |
| `8fe8b9f` | **sincronización documental no destructiva + deepMergeDraft** | cherry-pick (`--no-commit`) resuelto y commiteado como `8c4de8e` |

**No incorporados (decisión explícita):**
- `74bb8d8` (SMTP selección + cuota): introduce `EmailSmtpAccount @default(PROV)` + 3 migraciones incompatibles con el remitente DEFAULT. Documentado como decisión independiente.
- `e799400` (adjuntos opcionales): **ya integrado en `master`** (verificado byte a byte en `StatusChangeAttachmentService.ts`, `NotifyApplicantService.ts`, `route.ts`). No requiere re-aplicación.

---

## 4. Archivos modificados (36 vs `origin/master`)

```
M  app/api/integrations/onemine/route.test.ts          (8fe8b9f: test OneMine determinista)
M  app/api/payments/route.test.ts
A  docs/niubiz-certificacion/NIUBIZ_CERT_01.md
A  docs/niubiz-certificacion/NIUBIZ_CERT_02_QA.md
M  lib/config/env.ts                                   (Niubiz + isSubsanacionSyncDisabled)
A  modules/afiliaciones/consulta/Components/PaymentStepper/InstitutionalContactCard.tsx
M  modules/afiliaciones/consulta/Components/PaymentStepper/PaymentProcessStep.test.tsx
M  modules/afiliaciones/consulta/Components/PaymentStepper/PaymentProcessStep.tsx
M  modules/afiliaciones/consulta/Components/StatusPaymentReady.tsx
A  modules/afiliaciones/consulta/Constants/paymentTerms.ts
M  modules/afiliaciones/payments/Components/NiubizCheckout.tsx
M  modules/afiliaciones/payments/DTOs/create-payment.schema.ts
M  modules/afiliaciones/payments/Models/PaymentRequest.ts
M  modules/afiliaciones/payments/Providers/NiubizPaymentProvider.ts
M  modules/afiliaciones/payments/Providers/PaymentProvider.ts
M  modules/afiliaciones/payments/Repositories/Interfaces/IPaymentRepository.ts
M  modules/afiliaciones/payments/Repositories/PaymentRepository.ts
M  modules/afiliaciones/payments/Services/Niubiz/NiubizResponseMapper.ts
M  modules/afiliaciones/payments/Services/Niubiz/NiubizSecurityService.ts
M  modules/afiliaciones/payments/Services/PaymentService.ts
A  modules/afiliaciones/payments/Tests/NiubizCertification.test.ts
M  modules/afiliaciones/payments/Tests/NiubizServices.test.ts
M  modules/afiliaciones/payments/Tests/PaymentApi.test.ts
M  modules/afiliaciones/payments/Tests/PaymentAuthorizationRecovery.test.ts
M  modules/afiliaciones/payments/Tests/PaymentService.test.ts
M  modules/afiliaciones/postulacion/Repositories/ApplicationRepository.ts  (deepMergeDraft + ensureDocument)
M  modules/afiliaciones/postulacion/Services/Exceptions/ApplicationFlowError.ts
M  modules/afiliaciones/postulacion/Services/UpdateDraftService.ts          (sync no destructivo + guard)
A  modules/afiliaciones/postulacion/Tests/DocumentSync.test.ts
A  modules/afiliaciones/postulacion/Tests/deepMerge.test.ts
A  modules/afiliaciones/postulacion/utils/deepMerge.ts
M  modules/auth/context/ContextRepository.test.ts
M  modules/auth/context/repository.ts
M  package-lock.json                                  (follow-redirects 1.16.1)
M  package.json
A  public/docs/terminos-condiciones.pdf
```

Sin cambios en `prisma/schema.prisma` ni migraciones.

---

## 5. Conflictos resueltos

### 5.1 `lib/config/env.ts` (CONFIRMADO)
Conflicto add/add en el mismo punto. Resolución: conservar las funciones de HEAD (`getCardIssuanceEnabled`, `getIntegrationsV1AssociatesToken`) **y** añadir `isSubsanacionSyncDisabled` de `8fe8b9f`.

### 5.2 `UpdateDraftService.ts` (CONFIRMADO)
Tres conflictos resueltos por archivo (no `ours`/`theirs` ciego):
1. **Imports:** mantener `isLegacyTrackingCode`/`findUnauthorizedChange`/`applicationNotificationEvents` (HEAD) + añadir `isSubsanacionSyncDisabled` (8fe8b9f).
2. **Guard + isLegacy:** mantener `const isLegacy = isLegacyTrackingCode(...)` y `validateStudentAcademicCatalog(dto, application, isLegacy)` (HEAD) + anteponer el guard `SUBSANACION_SYNC_DISABLED` (8fe8b9f).
3. **Llamada a sync:** adoptar `syncPersistedEntities(id, updatedApplication.draftData, isLegacy)` — combina el `updatedApplication.draftData` (deep-merged) de `8fe8b9f` con el parámetro `isLegacy` de HEAD.

El cuerpo de `syncPersistedEntities` (deleteMany → `ensureDocument`) y `ApplicationRepository.persistDocuments` se fusionaron limpiamente (sin conflicto) conservando `isLegacy` y `persistAcademicInfos`.

---

## 6. Funcionalidades preservadas

| Funcionalidad | Estado en la rama consolidada |
|---|---|
| Niubiz CERT-02 (UX pago, PDF términos, checkbox único, botón visible) | PRESENTE |
| MDD4/MDD32/MDD75/MDD77 + dataMap (dirección real del titular) | PRESENTE |
| Idempotencia / doble pago (JTI + claim) | PRESENTE |
| `follow-redirects` 1.16.1 | PRESENTE |
| Sincronización documental no destructiva (no `deleteMany`) | PRESENTE (incorporada) |
| `deepMergeDraft` (no sobrescribir secciones omitidas) | PRESENTE (incorporada) |
| Flag `SUBSANACION_SYNC_DISABLED` + auditoría `SUBSANACION_DOCUMENT_SYNC` | PRESENTE (incorporada) |
| Compatibilidad legacy (isLegacy + especialidades históricas) | PRESENTE (preservada de HEAD) |
| Notificaciones internas de subsanación (`markCorrectionSubmitted` + `corrections`) | PRESENTE (preservada de HEAD) |
| SMTP DEFAULT + circuit-breaker | PRESENTE (no alterado) |
| Adjuntos opcionales (expedientes) | PRESENTE (ya en master) |

---

## 7. Pruebas realizadas (FASE 06)

| Validación | Resultado |
|---|---|
| Typecheck (`tsc --noEmit`) | **PASS** (0 errores) |
| ESLint (`eslint . --quiet`) | **PASS** (0 errores) |
| Tests unitarios + integración (`vitest run`) | **PASS** — 212 archivos, **1890/1890** |
| Pruebas de recuperación documental (`DocumentSync`, `deepMerge`, `DraftComparison`, `LegacySpecialtyCompatibility`) | **PASS** — 111/111 |
| Build (`next build`) | **PASS** (rutas compiladas) |
| Security runtime (`npm audit --omit=dev --omit=optional`) | **PASS** — 0 CRITICAL, 0 HIGH (2 moderate no bloqueantes) |
| Secret scan (`security:secrets`) | **PASS** — sin coincidencias de alta confianza |
| `prisma validate` | **PASS** — schema válido |

**SKIPPED / NO VERIFICADO (por infraestructura no disponible):**
- Pruebas de autenticación contra PostgreSQL real (requieren base de datos; se ejecutaron las unitarias con mocks).
- Pruebas Niubiz en Sandbox real (requieren credenciales `NIUBIZ_TEST_*` oficiales).
- Pruebas SMTP contra servidor real (no se envían correos).
- Migración real (`prisma migrate deploy`) — **prohibida** en esta intervención.

Ninguna prueba anteriormente aprobada desapareció: el total subió de 1867 → 1890 por las pruebas nuevas.

---

## 8. Riesgos pendientes

| Riesgo | Severidad | Estado |
|---|---|---|
| `LEGAL_APPROVAL_STATUS = PENDING` — Niubiz sin aprobación contractual | ALTA | CONFIRMADO |
| Callback Niubiz sin firma propia del proveedor (solo referencia firmada de la app) | ALTA | CONFIRMADO |
| `master` (PROD) sigue en `follow-redirects` 1.16.0 hasta que se mergee/despliegue | ALTA | CONFIRMADO |
| SMTP `74bb8d8` sin integrar (decisión pendiente, `@default(PROV)`) | MEDIA | CONFIRMADO |
| `8fe8b9f` usa flag `SUBSANACION_SYNC_DISABLED` (contención) — debe permanecer `false` por defecto | BAJA | CONFIRMADO |
| Repo PUBLIC, sin branch protection/rulesets, secret scanning OFF | ALTA | CONFIRMADO (sin cambios) |
| Cambios sin commitear en worktree principal (CSP Niubiz, auth mustChangePassword, prod variables.tf) | MEDIA | CONFIRMADO (preservados, no incluidos) |

---

## 9. Estado de seguridad (FASE 05 — recomendaciones, no ejecutadas)

1. **`follow-redirects` 1.16.1 ya integrado** en la rama consolidada (CONFIRMADO). Preparar parche independiente `18deb84` para `master`/PROD **sin** mezclarlo con Niubiz.
2. **Proteger `master`:** branch protection + ruleset (requiere PR + aprobación + status checks).
3. **Restringir QA:** `deployment_branch_policy` en el entorno `qa` (hoy sin restricción).
4. **Revisar visibilidad PUBLIC** y activar **secret scanning** (hoy deshabilitado).
5. **Confirmar SHA real de PROD** antes de cualquier cambio en ese ambiente (NO VERIFICADO).
6. Mantener quality gates (`security:runtime` blocking, `security:secrets`, `check`, `build`).

---

## 10. Plan para promover a `development`

1. Revisar la rama `consolidation/afiliaciones-consolidacion-03` (PR/merge local, sin push todavía).
2. Tras revisión humana, crear/alinear `development` desde esta rama consolidada.
3. Decidir (separado) SMTP `74bb8d8` y provisión SIE PENDING antes de incorporar.

---

## 11. Plan posterior para QA y PROD

```
development → qa/stable → master
```
- **QA:** desplegar desde `qa/stable` (una vez alineada a `development`), no desde ramas arbitrarias.
- **PROD:** publicar desde `master` mediante entorno `prod` con aprobación; promover la **misma imagen Docker inmutable** validada en QA.
- **Hotfix:** `hotfix/*` desde `master` → merge a `master` → downmerge a `qa/stable`.
- **Rollback:** QA = re-dispatch de run anterior; PROD = re-apuntar `app_image_tag` + instance refresh.
- **Trazabilidad:** tag inmutable `qa-<sha>-<run>` / `prod-<sha>`; registro SHA + artefacto en cada despliegue.

---

## 12. Optimización CI/CD (FASE 08 — propuesta, no aplicada)

Métricas reales (run QA `39803278394`, 9m23s): Docker build/push **283s (50%)**, typecheck+lint+test 76s, `next build` 54s, SSM 53s.

| Acción | Impacto estimado | Notas |
|---|---|---|
| Cache BuildKit de `node_modules`/`.next` en Dockerfile | -1 a -3 min | reordenar Dockerfile (deps → build → runtime) |
| Evitar doble `next build` (quality-gates + Dockerfile) | -40s a -1 min | validar contra el artefacto publicado |
| Promover imagen inmutable entre ambientes | elimina re-build en PROD | pipeline PROD que promueva la imagen QA |
| Garantizar pruebas sobre el artefacto publicado | n/a (calidad) | smoke test ya en `security.yml` |

No se reducen controles de seguridad.

---

## FLAGS FINALES

```text
CONSOLIDATION_STATUS        = COMPLETED  (rama local 8c4de8e, no pusheada)
DOCUMENT_RECOVERY_STATUS    = INTEGRADO_EN_CONSOLIDACION  (8fe8b9f aplicado; no desplegado)
NIUBIZ_STATUS               = INTEGRADO_EN_CONSOLIDACION  (LEGAL_APPROVAL_STATUS=PENDING)
SMTP_STATUS                 = NO_INTEGRADO  (74bb8d8 excluido: @default(PROV) incompatible)
TEST_STATUS                 = PASS  (typecheck 0, eslint 0, 1890/1890, build OK, security:runtime OK)
SECURITY_STATUS             = PARCIAL  (follow-redirects 1.16.1 integrado; repo PUBLIC sin protección)
READY_FOR_DEVELOPMENT       = SI
READY_FOR_QA                = NO  (no desplegado; requiere revisión y alineación de qa/stable)
READY_FOR_PROD              = NO  (LEGAL PENDING + PROD SHA no confirmado + sin aprobación)
```

---

### Limitaciones registradas
- **AWS/PROD:** sin acceso → SHA real de PROD **NO VERIFICADO**.
- **GitHub:** acceso autenticado; no se modificó ninguna regla/entorno.
- **No se ejecutó:** push, merge a ramas principales, migraciones en BD compartida, despliegues, cambios AWS.
- **Trabajo local:** no se descartó ni sobrescribió; los cambios sin commitear del worktree principal quedaron intactos.
