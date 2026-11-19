# SMTP-PROD-RELEASE-CONSOLIDATION-02 — Release consolidado SMTP multiproveedor

- **Fecha:** 2026-10-24 · **AWS:** 564914947461 / us-east-2
- **Rama consolidada:** `release/smtp-multiprovider-prod` @ **`1a060331217c14e44ca20df47f764a4ced95f106`**
- **Base productiva:** `5bbb30c0f2cb21e57ed30615a1728e63cd0d25dd` (lo que PROD ejecuta)
- **Modalidad:** consolidación local (worktree aislado). **No se modificó PROD, no se hizo merge a master, no se enviaron correos ni se alteraron campañas.**

---

## Resumen ejecutivo

Se construyó un release consolidado que **preserva toda la funcionalidad productiva** (API institucional de asociados, enriquecimiento SIE, fix de AMI, SMTP DEFAULT + circuit-breaker de ventana temporal) y añade **únicamente** el SMTP multiproveedor y los parches de seguridad, reconciliando `56510f0` y `a71072a8` sin duplicar dependencias.

El commit queda **validado y listo para PR**, pero **NO listo para desplegar** hasta: (1) subir/abrir el PR y su revisión, (2) autorizar la sincronización de los secretos `PROV_MAIL_*` en PROD, y (3) aplicar la migración aditiva.

---

## FASE 01 — Base productiva

| Ítem | Resultado | Evidencia |
|---|---|---|
| Imagen/commit activo en PROD | `prod-5bbb30c0f2cb21e57ed30615a1728e63cd0d25dd` | launch template LT v51 (`IMAGE=…afiliaciones-prod-app:prod-5bbb30c…`) |
| Digest PROD actual | `sha256:7c2c1c95536cd2beaba8d936aa9a0ecb3432576ac54c8a6c8302303bd556d475` | ECR `afiliaciones-prod-app` |
| Estado de master | `12c11d8` (5bbb30c + 4 commits `ci(prod)` workflow/terraform, no desplegados) | `git log origin/master` |
| Últimos deploys | `40131061360` build+publish success (deploy skipped); `40132979881`/`40133453117` en curso/fallo | `gh run list` |
| Merge-base master ↔ 56510f0 | `869a117` (qa/stable) | `git merge-base` |
| Merge-base master ↔ a71072a8 | `5bbb30c` (el aval fix parte exactamente de la base productiva) | `git merge-base` |

**Comparación de referencias (cambios exclusivos):**
- `master` (vs 56510f0): API asociados (`5bbb30c`), enriquecimiento SIE (`6aad2e3`), fix AMI (`3d2eda2`), workflow prod (`7256de7`+).
- `56510f0`: SMTP multiproveedor (`5aa625c`) + next 16.4.3/follow-redirects 1.16.1 (`b62ddb5`) + zod 4.6.7/puppeteer 25.16.0 (`56510f0`).
- `a71072a8`: SponsorEligibility aval activo + next/follow-redirects/zod ^4.6.6/puppeteer 25.13.0 (versiones anteriores).

## FASE 02 — Release consolidado

- Rama creada desde `5bbb30c` (worktree aislado; el worktree principal y sus 45 archivos sin commitear quedaron intactos).
- Cherry-picks en orden: `5aa625c` (SMTP), `b62ddb5`, `56510f0` (seguridad) → aplicaron limpio (auto-merge).
- `a71072a8` reconciliado **solo** por el cambio de `SponsorEligibility` (aval activo); sus versiones de dependencias se descartaron a favor de las más nuevas (`zod ^4.6.7`, `puppeteer ^25.16.0`).
- DEFAULT preservado: `smtpAccount EmailSmtpAccount @default(DEFAULT)`.
- Migración aditiva incluida: `20261023000000_add_email_campaign_smtp_account`.

Commits del consolidado (sobre `5bbb30c`):
```
1a06033 fix(security): validar aval por asociado activo (SponsorEligibility)
f30150f fix(security): actualizar zod a 4.6.7 y puppeteer a 25.16.0 (GHSA-mrhx-c7xc-m3w5)
9d304c2 fix(security): actualizar Next.js a 16.4.3 y follow-redirects a 1.16.1
cf0508b feat(correos-masivos): seleccionar cuenta SMTP DEFAULT/PROV por campaña
```

**Archivos modificados (25, +834/−337 vs base):**
- `prisma/schema.prisma` (+6) · `prisma/migrations/20261023000000_add_email_campaign_smtp_account/migration.sql` (nuevo)
- `lib/config/env.ts` (+25) · `lib/config/env.test.ts`
- `modules/communications/Models/Campaign.ts`, `Repositories/CampaignRepository.ts`, `Services/{CampaignMailService,CampaignSendService,CampaignService}.ts` + tests, `Views/{CampaignForm,CampaignPreviewModal,CampaignWorkspace}.tsx`
- `modules/communications/Tests/CampaignSmtpAccount.test.ts` (nuevo, 177)
- `modules/afiliaciones/postulacion/Services/SponsorEligibility.ts` + test
- `app/intranet/correos-masivos/campanas/{[id],nueva}/page.tsx`
- `package.json` / `package-lock.json`

**Sin regresión:** `app/api/integrations/v1/associates/verify/route.ts` y `scripts/sie-historical-profile-enrichment.ts` siguen presentes; `Config/campaignSend.ts` (circuit-breaker de ventana temporal) intacto (sin diff vs base).

## FASE 03 — Configuración SMTP PROD

| Cuenta | Variables | Estado en SSM PROD |
|---|---|---|
| DEFAULT | `smtp-host`, `smtp-port`, `smtp-secure`, `smtp-from` (String), `smtp-user` (SecureString), `smtp-pass` (SecureString) | **PRESENTE** |
| PROV | `PROV_MAIL_HOST`, `PROV_MAIL_PORT`, `PROV_MAIL_SECURE`, `PROV_MAIL_FROM` (String), `PROV_MAIL_USERNAME`, `PROV_MAIL_PASSWORD` (SecureString) | **AUSENTES (6)** |

**Sincronización limitada preparada (NO ejecutada):** crear/actualizar solo los 6 `PROV_MAIL_*` en `/afiliaciones/prod`, verificando que el origen corresponda a la cuenta autorizada. **Bloqueado por: autorización específica (no crear/modificar secretos sin aprobación).**

## FASE 04 — Validaciones (todas PASS)

| Gate | Resultado |
|---|---|
| `security:runtime` | **PASS** (0 CRITICAL, 0 HIGH, 6 MODERATE no bloqueantes) |
| `security:secrets` | **PASS** (sin coincidencias de alta confianza) |
| `typecheck` | **PASS** (0 errores) |
| `lint` | **PASS** (0 errores) |
| `test` (vitest) | **PASS** — 210 archivos, 1876/1876 |
| `build` | **PASS** |
| `prisma validate` | **PASS** |
| Comparación funcional vs PROD | **SIN REGRESIÓN** (diff acotado a SMTP/seguridad/aval) |
| Migración | **Aditiva** (`CREATE TYPE` + `ADD COLUMN DEFAULT 'DEFAULT'`, sin DROP) |

## FASE 05 — Preparación del despliegue

- **Rama:** `release/smtp-multiprovider-prod` (`1a060331…`) — lista localmente, **sin push**.
- **Compatibilidad workflow productivo:** el release no toca `.github/workflows/` ni `infra/terraform/`, por lo que el merge a `master` es limpio (sin conflicto con los commits `ci(prod)` en curso).
- **RDS backup:** `afiliaciones-prod-rds` con `BackupRetentionPeriod=14`, `DeletionProtection=true`, snapshots automáticos diarios presentes (último verificado 2026-10-24).
- **Rollback registrado:**
  - Imagen anterior: `prod-5bbb30c…` digest `sha256:7c2c1c95…`
  - Rollback app = re-apuntar `app_image_tag` al tag anterior + instance refresh (sin DROP).
- **PR preparado (pendiente de push):**

> **Título:** `release: SMTP multiproveedor (DEFAULT/PROV) + parches de seguridad`
> **Cuerpo:** Consolida `56510f0` + `a71072a8` sobre `5bbb30c` sin regresión. Añade selector SMTP DEFAULT/PROV (default DEFAULT), migración aditiva `20261023000000_add_email_campaign_smtp_account`, next 16.4.3, follow-redirects 1.16.1, zod 4.6.7, puppeteer 25.16.0, y validación de aval por asociado activo. Validaciones: security:runtime PASS, typecheck/lint/test (1876)/build/prisma validate PASS. No incluye secretos ni cambios de infra. Bloquea despliegue hasta configurar `PROV_MAIL_*` en SSM PROD.

---

## ENTREGABLE

```text
PROD_BASE_VERIFIED       = YES
SMTP_RELEASE_CONSOLIDATED= YES
FUNCTIONAL_REGRESSION    = NONE
PROV_SSM_STATUS          = INCOMPLETE
SECURITY_GATES           = PASS
READY_FOR_PROD_DEPLOY    = NO
```

**Bloqueos pendientes:**
1. Push del branch + apertura/merge del PR (requiere go-ahead; repo público y operador activo).
2. Autorización para crear los 6 `PROV_MAIL_*` en SSM PROD (verificar cuenta autorizada).
3. Aplicar la migración aditiva vía procedimiento oficial (job autorizado).
4. Reconciliar `AUTHORIZED_COMMIT_SHA` del workflow productivo (o migrar a promoción por digest) con el commit `1a060331…`.
