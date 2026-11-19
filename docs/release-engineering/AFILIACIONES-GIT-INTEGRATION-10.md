# AFILIACIONES IIMP — GIT-INTEGRATION-10

**Fecha:** 2026-10-26
**Objetivo:** recuperar e integrar progresivamente las funcionalidades pendientes en QA, conservando solo `master` y `qa`, sin tocar producción.

## 1. Respaldos (FASE 01)

| Elemento | Ubicación | Verificación |
|---|---|---|
| Bundle 17 ramas | `C:\Users\maxic\git-backups\afiliaciones\afiliaciones-17-branches-20261026.bundle` | SHA256 `651E3B040853996FF55B3F380D682656183DA8379A890CC15CF5AF67DEC11B2E`, `git bundle verify` = "is okay" |
| Restauración de prueba | fetch desde bundle → `integration/niubiz-cert-02-qa` = `5937cdb…` ✓ | recuperable |
| WIP Niubiz/pagos (tracked) | `…\wip-tracked-modified.patch` (244 KB) + `wip-manifest.txt` | — |
| WIP untracked | `…\wip-untracked\` (62 archivos; 2 fotos con tilde redundantes con master) | — |

## 2. Matriz funcional (FASE 02)

`master` = `dd39764f…` · `qa` = `27e8e0e…` (mismo árbol funcional).

| FUNCIONALIDAD | ORIGEN (rama en bundle) | INTEGRADA | PENDIENTE | CONFLICTOS | RIESGO |
|---|---|---|---|---|---|
| Niubiz V3 CERT-02 + pagos (monto real, código postal, PAGA AQUÍ, dirección titular, follow-redirects) | `integration/niubiz-cert-02-qa` (5937cdb) | NO | SÍ (8 commits) | `modules/afiliaciones/payments/*`, `consulta/*` (master sin cambios) | **ALTO** (LEGAL_APPROVAL_STATUS = PENDING) |
| SIE aval institucional (asociados históricos) | `hotfix/aval-fix-01` / `release/aval-next-16.4.3` (`0157765`) | NO | SÍ | `SponsorEligibility.ts` | MEDIO |
| Subsanación documental legacy | `fix/afiliaciones-legacy-specialty-compatibility`, `recovery10-subsanacion-integration`, `hotfix/containment-subsanacion` | PARCIAL (`release/subsanacion-legacy-prod` ya mergeado) | PARCIAL (delta) | módulo subsanación | MEDIO |
| API de verificación de asociados | `integration/recuperar-api-asociados` (d6f2845) | NO | SÍ (4 commits) | — | MEDIO |
| Carnet virtual MVP | `feature/carnet-virtual-mvp` (613ff4d) | PARCIAL | PARCIAL (3 commits) | — | BAJO |
| Contenido / postulación | `feature/actualizar-contenido`, `feature/actualizar-postulacion` | PARCIAL (testimonios ya en master) | PARCIAL (textos) | `app/postulacion/page.tsx` | BAJO |
| SMTP multiprovider + seguridad (zod/puppeteer/follow-redirects) | `release/smtp-multiprovider-prod` | **SÍ** (merge #26) | NO | — | — |
| Prisma generate CI + gobernanza | `fix/ci-prisma-generate`, `docs/*` | **SÍ** | NO | — | — |

## 3. Plan de integración (FASE 03)

Base de todos los lotes: `origin/qa`. Restaurar desde el bundle, incorporar solo commits/archivos requeridos, validar, y **no desplegar** (esta fase).

### Lote C — API de asociados (recomendado primero, menor riesgo)
- Origen: `integration/recuperar-api-asociados` (d6f2845).
- Alcance: recuperar API de verificación de asociados + subsanación legacy.
- Validación: `tsc`, `eslint`, `vitest`, `npm run build`, `security:runtime`.
- Riesgo: MEDIO (sin Prisma/infra en principio; revisar).

### Lote B — Subsanación documental (delta no integrado)
- Origen: `fix/afiliaciones-legacy-specialty-compatibility`, `recovery10-subsanacion-integration`, `hotfix/containment-subsanacion`.
- Verificar qué NO está ya en master (vía `release/subsanacion-legacy-prod`).
- Riesgo: MEDIO (revisar compatibilidad con el flujo actual de subsanación).

### Lote D — Carnet MVP y contenido
- Origen: `feature/carnet-virtual-mvp`, `feature/actualizar-contenido`.
- Riesgo: BAJO. Carnet: verificar flags/URLs; contenido: solo textos.

### Lote A — Niubiz CERT-02 + pagos (último, gated por aprobación legal)
- Origen: `integration/niubiz-cert-02-qa` (5937cdb).
- **Bloqueado** por `LEGAL_APPROVAL_STATUS = PENDING` (Niubiz: callback sin firma, MDD75/77, `TRANSACTION_DATE`, dataMap institucional).
- Incluye `follow-redirects 1.16.1` (seguridad) que conviene separar e integrar de forma independiente.
- Riesgo: **ALTO**.

### Procedimiento por lote
```bash
# 1. Restaurar rama temporal desde el bundle
git fetch afiliaciones-17-branches-20261026.bundle \
  refs/remotes/origin/<rama>:refs/heads/integration/<rama>
# 2. Ramas de trabajo desde qa
git checkout -b feature/<lote> origin/qa
# 3. Cherry-pick únicamente los commits requeridos
git cherry-pick <sha1> <sha2> …
# 4. Validar
npm run check && npm run build && npm run security:runtime
# 5. PR feature/<lote> → qa (sin merge aquí; sin deploy)
```

## 4. QA (FASE 04)

No se despliega. Propuesta:
1. Empezar por **Lote C** (API asociados) y **Lote B** (subsanación delta) — sin Niubiz.
2. **Lote D** (contenido/carnet) — baja prioridad.
3. **Lote A (Niubiz)** — solo tras aprobación legal; separar `follow-redirects` como parche de seguridad independiente.

## 5. Riesgos

- `integration/niubiz-cert-02-qa` contiene `follow-redirects` (seguridad) mezclado con pagos funcionales → separar.
- Cualquier lote que toque `prisma/schema.prisma` requiere autorización (AGENTS.md).
- No se ejecuta migración ni `terraform apply`; infraestructura intacta.

```text
BACKUPS_VERIFIED          = YES (SHA256 + bundle verify + restore test)
MASTER_SHA                = dd39764f4d5c9ed425302577ff4fc8bee8e06bcd
QA_SHA                    = 27e8e0eb171ea7afb74d0357f8e63058c37d346c
ALREADY_INTEGRATED        = SMTP multiprovider+seguridad, subsanación (parcial), carnet (parcial), testimonios, gobernanza
PENDING_FEATURES          = Niubiz CERT-02+pagos, SIE aval institucional, API asociados, subsanación (delta), carnet MVP (delta), contenido
CONFLICTS                 = Niubiz sobre modules/afiliaciones/payments (master sin cambios); subsanación sobre módulo subsanación
RECOMMENDED_INTEGRATION_ORDER = C (API asociados) → B (subsanación delta) → D (carnet/contenido) → A (Niubiz, gated legal)
QA_MODIFIED               = NO
PROD_MODIFIED             = NO
```
