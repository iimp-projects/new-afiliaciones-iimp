# AFILIACIONES IIMP — GIT-INTEGRATION-11

**Fecha:** 2026-10-26
**Alcance:** reconciliar API de asociados y subsanación documental vs `qa`, sin duplicar código ni revertir correcciones productivas.

## FASE 01 — Precheck
- `origin/qa` = `27e8e0e…`, `origin/master` = `dd39764f…`.
- Bundle permanente verificado ("is okay", "records a complete history").
- Ramas restauradas del bundle a refs locales `__analyze/*`: `integration/recuperar-api-asociados` (d6f2845), `fix/afiliaciones-legacy-specialty-compatibility` (c579216), `recovery10-subsanacion-integration` (d0a0aba), `hotfix/containment-subsanacion` (6da2bfc).
- Worktree principal de Niubiz/pagos intacto (64 WIP).

## FASE 02 — API de asociados → YA INTEGRADA

`POST /api/integrations/v1/associates/verify` **ya existe en `qa`** y es idéntico al de la rama (diff vacío):
- `app/api/integrations/v1/associates/verify/route.ts` + `route.test.ts` (presentes en qa).
- Contrato: `parseVerifyAssociateRequest` (validator), `associatesVerificationService`, `AssociatesApiError` (mapeo 400/401/403/409/5xx → mensajes seguros).
- Auth: Bearer token técnico (`getIntegrationsV1AssociatesToken`) + `isAuthorizedBearer`/`readBearerToken`.
- Rate limiting: `verificationTokenRateLimiter` (30 req / 1 min por token).

**Conclusión:** no incorporar código; ya está implementado correctamente.

## FASE 03 — Subsanación → mayormente integrada; falta solo "sync de documentos"

| Commit | Descripción | ¿En qa? |
|---|---|---|
| c579216 | compatibilidad de especialidades históricas legacy | **SÍ** (`StudentAcademicRules.ts`, `LegacySpecialtyCompatibility.test.ts` presentes) |
| d0a0aba | compatibilidad legacy + `DraftComparison` | **SÍ** (`DraftComparison.ts`, `DraftComparison.test.ts` presentes) |
| 8fe8b9f | sincronizar documentos de subsanación sin borrar referencias | **NO** (`utils/deepMerge.ts` y `Tests/DocumentSync.test.ts` ausentes; `UpdateDraftService.ts` y `ApplicationRepository.ts` difieren) |
| 6da2bfc | contener subsanaciones destructivas temporalmente | **OBSOLETO** (contención temporal, no restaurar) |

## FASE 04 — Matriz final

| Cambio | Archivo/Función | Commit | Estado | Diferencia funcional | Riesgo | Pruebas | Recomendación |
|---|---|---|---|---|---|---|---|
| API verificación asociados | `app/api/integrations/v1/associates/verify/*`, `modules/afiliaciones/institutional-verification/*` | (recuperar-api) | INTEGRADO | ninguna (idéntico) | — | ya cubiertas | **Descartar** (ya está) |
| Compatibilidad especialidades legacy | `StudentAcademicRules.ts`, `LegacySpecialtyCompatibility.test.ts` | c579216 / d0a0aba | INTEGRADO | ninguna | — | ya cubiertas | **Descartar** (ya está) |
| DraftComparison (legacy) | `DraftComparison.ts` + test | d0a0aba | INTEGRADO | ninguna | — | ya cubiertas | **Descartar** (ya está) |
| Sync de documentos sin borrar referencias | `utils/deepMerge.ts` (nuevo), `ApplicationRepository.ts`, `UpdateDraftService.ts`, `DocumentSync.test.ts` | 8fe8b9f | **FALTA** | evita borrar referencias de documentos al sincronizar subsanación | MEDIO | DocumentSync.test.ts + regresión subsanación | **Investigar** (posible bugfix real) |
| Contención subsanaciones destructivas | (contención temporal) | 6da2bfc | OBSOLETO | contención temporal | — | — | **Descartar** |

## Propuesta segura (SAFE_PR_PROPOSAL)
Solo **1 candidato** requiere atención: el commit `8fe8b9f` ("sync de documentos sin borrar referencias"). Antes de integrar:
1. Confirmar si `qa` ya resuelve la sincronización de documentos de otra forma (revisar `UpdateDraftService.ts`/`ApplicationRepository.ts` actuales).
2. Si sigue borrando referencias, cherry-pick **solo** `8fe8b9f` sobre `origin/qa` y validar `npm run check` + `security:runtime` + `DocumentSync.test.ts`.

```text
API_ASSOCIATES_STATUS   = ALREADY_INTEGRATED (no action)
SUBSANACION_STATUS      = PARCIAL (legacy integrada; sync de documentos FALTA; contención obsoleta)
ALREADY_INTEGRATED      = API asociados, especialidades legacy, DraftComparison
ACTUALLY_MISSING        = sync de documentos sin borrar referencias (8fe8b9f)
OBSOLETE_CHANGES        = contención subsanaciones (6da2bfc)
SAFE_PR_PROPOSAL        = cherry-pick 8fe8b9f sobre origin/qa (tras confirmar que qa no lo resuelve)
QA_MODIFIED             = NO
PROD_MODIFIED           = NO
```
