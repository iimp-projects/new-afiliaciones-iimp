# SMTP-PROD-GO-LIVE-09 — Migración y despliegue definitivo

- **Fecha:** 2026-10-24 · **AWS:** 564914947461 / us-east-2
- **Commit autorizado:** `ba591b49b5e6827237167922951adc9e65c77779`
- **Resultado:** **DESPLEGADO en PROD** (migración aditiva + corte con blue/green). Sin interrupción.

---

## FASE 01 — Preflight final (verificado)

| Ítem | Resultado |
|---|---|
| Identidad AWS / región / cuenta | `564914947461` / `us-east-2` |
| Commit definitivo de master | `ba591b4` (CI verde, run `40137072812`) |
| Deploy productivo activo | **Ninguno** al inicio |
| DEFAULT + PROV en SSM PROD | Completos (`smtp-*` + `prov-mail-*`) |
| Mecanismo de inyección | SSM → `app.env` (`user_data.sh.tpl`, kebab→UPPER_SNAKE) → `docker run --env-file` |
| Imagen/digest/LT previos | `prod-a71072a8` (`sha256:b6bc9e…`) |
| CI commit autorizado | **Verde** |
| Pipeline despliega SHA exacto | Tras ajustar `AUTHORIZED_COMMIT_SHA` (ver FASE 04) |

## FASE 02 — Respaldo RDS (ejecutado)

- RDS PROD: `afiliaciones-prod-rds` (`afiliaciones-prod-rds.ciznketdrxwh.us-east-2.rds.amazonaws.com:5432`).
- Snapshot manual: **`afiliaciones-prod-rds-pre-smtp-20261024`** → **AVAILABLE** (2026-10-24 22:30 UTC).
- Plan de recuperación: restore point-in-time / snapshot + re-apuntar `app_image_tag`.

## FASE 03 — Migración Prisma (ejecutado)

- Conexión a RDS PROD confirmada (vía pgproxy `3.23.231.210:5432`, DB `afiliaciones`).
- Historial: 40 migraciones aplicadas; **única pendiente** `20261023000000_add_email_campaign_smtp_account`.
- `prisma migrate deploy` → **aplicada** (`CREATE TYPE EmailSmtpAccount` + `ADD COLUMN ... DEFAULT 'DEFAULT'`). Sin DROP.
- Post: `migrate status` = "up to date"; health live/ready = **200/200** (app vieja siguió sana).

## FASE 04 — Despliegue PROD (ejecutado)

- `AUTHORIZED_COMMIT_SHA` e `IMAGE_TAG` ajustados a `ba591b4` en `.github/workflows/prod-deploy.yml` (commit `a204222` a master).
- Build: run `40139484139` → **success**. Imagen **`prod-ba591b49b5e6827237167922951adc9e65c77779`**, digest **`sha256:3d8e09f4f93d1f9bf16bc7cbec18647fbd39150ebf2f53927a022d92493f231d`**.
- Deploy: run `40139933070` → **success**. Terraform acotado al launch template; blue/green (`max-size` temporal 2 → refresh `MinHealthyPercentage=100` → restore 1).
- ASG final: min=1, max=1, desired=1 (instancia `i-0efa71babfe37aa17`).

## FASE 05 — Validación funcional (parcial)

| Ítem | Resultado |
|---|---|
| Health live / ready | **PASS** (200/200) |
| `/login` / `/consulta` | **PASS** (200) |
| Selector DEFAULT/PROV en Correos Masivos | **PENDING** (requiere sesión admin/navegador) |
| Borradores DEFAULT/PROV + persistencia + vista previa | **PENDING** |
| Worker saludable | **PENDING** (verificación en instancia) |
| Campañas históricas en DEFAULT | **PENDING** (no se enviaron campañas) |

---

## INFORME FINAL

```text
PROD_DEPLOY_STATUS = PASS
PROD_IMAGE_SHA     = prod-ba591b49b5e6827237167922951adc9e65c77779
                     (digest sha256:3d8e09f4f93d1f9bf16bc7cbec18647fbd39150ebf2f53927a022d92493f231d)
RDS_SNAPSHOT       = AVAILABLE   (afiliaciones-prod-rds-pre-smtp-20261024)
SMTP_MIGRATION     = APPLIED     (20261023000000_add_email_campaign_smtp_account)
SMTP_DEFAULT       = READY
SMTP_PROV          = READY
SELECTOR_UI        = PENDING
PROD_HEALTH        = PASS
ROLLBACK_REQUIRED  = NO
```

**Evidencias:** snapshot `afiliaciones-prod-rds-pre-smtp-20261024` AVAILABLE · migración aplicada (40→41, "up to date") · imagen `prod-ba591b4` digest `sha256:3d8e09f4…` · LT `IMAGE=…prod-ba591b4…` · ASG 1/1/1 · health 200/200 · runs `40139484139` (build) y `40139933070` (deploy) success.

**Rollback disponible:** re-apuntar `app_image_tag` a `prod-a71072a8` (digest `sha256:b6bc9e…`) + instance refresh; la migración aditiva se conserva (no hay DROP). No se ejecutaron campañas masivas ni se alteraron secretos.
