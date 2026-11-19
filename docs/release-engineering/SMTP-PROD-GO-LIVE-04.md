# SMTP-PROD-GO-LIVE-04 — Informe de preparación para go-live

- **Fecha:** 2026-10-24 · **AWS:** 564914947461 / us-east-2 · **PR:** https://github.com/iimp-projects/new-afiliaciones-iimp/pull/26
- **Modalidad:** preparación y revalidación. **No se ejecutó ninguna acción productiva** (sin snapshot, sin migración, sin deploy, sin creación de secretos, sin merge).

---

## FASE 01 — Revalidación (verificado)

| Ítem | Resultado |
|---|---|
| PROD ejecuta `a71072a8` | **SÍ** — `IMAGE=…afiliaciones-prod-app:prod-a71072a8a5963806f93baa2e5c8622b68188cdf0` |
| Digest PROD actual | `sha256:b6bc9ea689ab800b4b37b8c54ffc2ee281037005d4889e7dd1698d13b31a8508` |
| Deploy PROD activo | **Ninguno** (todos `completed`) |
| PR #26 preserva `a71072a8` | **SÍ** — `SponsorEligibility` idéntico (0 líneas de diff); el release solo añade SMTP + bump zod/puppeteer |
| PR #26 preserva versión anterior (5bbb30c) | **SÍ** — API asociados, SIE, fix AMI intactos |
| Checks obligatorios | `verify` PASS + `docker-artifact` PASS |

## FASE 02 — Integración (realizado)

| Ítem | Resultado |
|---|---|
| master cambió | **No** (sigue `759a712`; base del PR coincide) |
| Conflictos | **Ninguno** (`mergeStateStatus=CLEAN`, `mergeable=MERGEABLE`) |
| Gates de seguridad | **PASS** (`security:runtime` 0 CRIT/HIGH dentro de `verify`) |
| PR listo para revisión | **SÍ** (`isDraft=false`, `state=OPEN`) |
| Fusión | **No realizada** (a la espera de la aprobación exigida) |

## FASE 03 — Configuración SMTP (inspeccionado)

| Cuenta | Estado en SSM PROD |
|---|---|
| DEFAULT (`smtp-host/port/secure/from`, `smtp-user`+`smtp-pass` SecureString) | **PRESENTE** (no se modificó) |
| PROV (`PROV_MAIL_HOST/PORT/SECURE/FROM`, `PROV_MAIL_USERNAME/PASSWORD`) | **AUSENTES (6)** |

- Valores PROV **no preparados**: no existe fuente autorizada disponible en esta sesión ni autorización para crear secretos.
- Identidad/permisos del remitente PROV **no confirmados** (requiere las credenciales de la cuenta autorizada; no se imprimen secretos).
- **DEFAULT no fue modificado.**

## FASE 04 — Migración y despliegue (preparado, NO ejecutado)

| Paso | Estado |
|---|---|
| Snapshot previo de RDS | **Preparado, no ejecutado** (`afiliaciones-prod-rds`, retención 14 d, snapshots automáticos diarios) |
| Migraciones pendientes | **1**: `20261023000000_add_email_campaign_smtp_account` (aditiva, `CREATE TYPE` + `ADD COLUMN DEFAULT 'DEFAULT'`, sin DROP) |
| Migración SMTP | **No aplicada** |
| Imagen productiva del consolidado | commit `1a060331…` (por construir/publicar como `prod-<sha>` al autorizar) |
| Pipeline oficial | usa `AUTHORIZED_COMMIT_SHA`; debe apuntarse a `1a060331…` tras aprobar |
| Despliegue + health checks + rollback | **Preparado, no ejecutado** (rollback = re-apuntar `app_image_tag` a `prod-a71072a8…` + refresh) |

**Detección de discrepancias:** ninguna nueva; los bloqueos previos persisten (PROV_SSM + migración + aprobación de merge).

---

## INFORME FINAL

```text
PR_STATUS      = PENDING      (listo para revisión; sin aprobación/merge)
PROD_RELEASE   = BLOCKED      (gated: PROV_SSM + migración + aprobación)
PROV_SSM       = INCOMPLETE   (faltan los 6 PROV_MAIL_*)
MIGRATION      = NOT_APPLIED  (aditiva y validada, pendiente de autorización)
```

*(El bloque de flags de la solicitud quedó truncado en "M"; se incluyó `MIGRATION` como flag inferido.)*

**Bloqueos para go-live (requieren autorización):**
1. Aprobación + merge del PR #26.
2. Provisión autorizada de los 6 `PROV_MAIL_*` en SSM PROD (verificando cuenta/remitente).
3. Aplicar la migración aditiva por el procedimiento oficial.
4. Apuntar el pipeline oficial (`AUTHORIZED_COMMIT_SHA`) al commit `1a060331…` y desplegar.
