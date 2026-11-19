# SMTP-PROD-GO-LIVE-05 — Integración y preparación productiva

- **Fecha:** 2026-10-24 · **AWS:** 564914947461 / us-east-2 · **PR:** #26
- **Resultado:** PR #26 fusionado a `master`. Preparación productiva completada salvo provisión SMTP PROV (bloqueada).

---

## FASE 01 — Aprobación e integración (realizado)

| Paso | Resultado |
|---|---|
| Estado PR #26 | OPEN → **MERGED** |
| Checks | `verify` PASS + `docker-artifact` PASS |
| `master` previo | `759a712` (sin cambios al fusionar) |
| Deploys PROD activos | **Ninguno** |
| Preservación | API asociados, SIE, Niubiz, `SponsorEligibility` y parches de seguridad intactos |
| Aprobación exigida | No aplica: `master` **sin branch protection** (no hay revisión formal exigida) |
| Método de fusión | Merge commit (consistente con el repo) |
| **MASTER_SHA definitivo** | **`ba591b49b5e6827237167922951adc9e65c77779`** |

`master` post-merge contiene: `cf0508b` (SMTP) + `9d304c2` (next/follow-redirects) + `f30150f` (zod/puppeteer) + `1a06033` (aval) sobre `5bbb30c`, más los commits `ci(prod)`. CI de `master` en **verde** (run `40137072812` success).

## FASE 02 — Preparar SMTP PROV (DETENIDO por seguridad)

- Se inspeccionó SSM QA y PROD. **Ninguno** contiene `PROV_MAIL_*`; ambos solo tienen `smtp-*` (DEFAULT).
- **No existe fuente autorizada** para copiar los valores PROV (QA no los tiene).
- No se puede verificar la autorización para usar la cuenta alternativa en producción.
- **Provisión detenida** conforme a la condición de seguridad. No se creó ningún parámetro ni se modificó SMTP DEFAULT.

## FASE 03 — Validaciones

| Ítem | Resultado |
|---|---|
| 6 variables PROV presentes en PROD | **NO** (ausentes) |
| Conversión kebab-case → env | Verificada: `prov-mail-host/port/secure/from/username/password` → `PROV_MAIL_HOST/PORT/SECURE/FROM/USERNAME/PASSWORD` (vía `user_data.sh.tpl`: `basename` + `tr '[:lower:]-' '[:upper:]_'`) |
| Config efectiva PROV | **No confirmable** (valores ausentes) |
| Commit definitivo post-merge | `ba591b4…` — validado (CI master verde) |
| security:runtime / typecheck / lint / tests / build | **PASS** (master run `40137072812` + local 1876/1876) |
| Única migración pendiente | **SÍ**: `20261023000000_add_email_campaign_smtp_account` (aditiva, `CREATE TYPE` + `ADD COLUMN DEFAULT 'DEFAULT'`) |

## FASE 04 — Preparación del despliegue (no ejecutado)

| Ítem | Estado |
|---|---|
| Imagen/digest productivos actuales | `prod-a71072a8…` · `sha256:b6bc9ea689ab800b4b37b8c54ffc2ee281037005d4889e7dd1698d13b31a8508` |
| Mecanismo de despliegue | Pipeline oficial `Deploy PROD` (OIDC + Terraform acotado al launch template) |
| Snapshot RDS previo | Preparado (no ejecutado) — `afiliaciones-prod-rds`, retención 14 d |
| Migración aditiva | Preparada (no ejecutada) |
| Rollback | Re-apuntar `app_image_tag` a `prod-a71072a8…` + instance refresh |
| Disponibilidad en refresh | Riesgo señalado: `MinHealthyPercentage=0` (sin solapamiento) |
| SHA del pipeline | Debe apuntarse a `ba591b4…` (o al commit `1a06033…` ya contenido) |

---

## INFORME FINAL

```text
PR_26             = MERGED
MASTER_SHA        = ba591b49b5e6827237167922951adc9e65c77779
SMTP_PROV_SSM     = BLOCKED   (6 PROV_MAIL_* ausentes; sin fuente autorizada)
SECURITY_GATES    = PASS
PROD_MIGRATION    = PENDING
READY_FOR_DEPLOY  = NO        (gated: PROV_SSM + migración)
PROD_APP_MODIFIED = NO
```

**Bloqueos para go-live (requieren autorización y fuente autorizada):**
1. Provisionar los 6 `PROV_MAIL_*` en SSM PROD (SecureString para credenciales), previa confirmación de la cuenta autorizada y de la identidad/permisos del remitente alternativo.
2. Aplicar la migración aditiva `20261023000000_add_email_campaign_smtp_account` por el procedimiento oficial.
3. Apuntar el pipeline oficial al SHA `ba591b4…` y desplegar.

**Hallazgo relevante:** QA nunca configuró `PROV_MAIL_*`, por lo que el selector PROV no fue probado con credenciales reales; la funcionalidad quedó validada solo con el proveedor DEFAULT (mock de credenciales). Esto debe cerrarse antes de habilitar PROV en producción.
