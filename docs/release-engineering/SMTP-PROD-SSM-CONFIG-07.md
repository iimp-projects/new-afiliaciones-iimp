# SMTP-PROD-SSM-CONFIG-07 — Provisionamiento SMTP PROV en PROD

- **Fecha:** 2026-10-24 · **AWS:** 564914947461 / us-east-2
- **Resultado:** 6 parámetros PROV provisionados en `/afiliaciones/prod/` copiando desde QA. Sin secretos expuestos.

---

## Autorización registrada

El responsable del proyecto **comunica** que cuenta con autorización institucional para usar `lesly.alvarado@iimp.org.pe` como remitente SMTP en producción. Esta confirmación se registra como **autorización comunicada por el responsable del proyecto** (no como aprobación documental verificada).

## FASE 01 — Verificación

| Ítem | Resultado |
|---|---|
| Identidad AWS / región | **VERIFIED** — `564914947461` / `us-east-2` (`sara-aws-cli`) |
| 6 PROV en QA | Presentes (`prov-mail-host/port/secure/from/username/password`) |
| PROV en PROD (previo) | Ausentes |
| Destino | Exclusivamente `/afiliaciones/prod/` |
| Clave KMS productiva | `alias/aws/ssm` (misma que los SecureString existentes: `smtp-pass`, `database-url`, etc.) |
| Credenciales | No mostradas |

## FASE 02 — Provisionamiento (ejecutado)

Creados 6 parámetros (sin sobrescribir, sin `--overwrite`):

| # | Parámetro | Tipo |
|---|---|---|
| 1 | `/afiliaciones/prod/prov-mail-host` | String |
| 2 | `/afiliaciones/prod/prov-mail-port` | String |
| 3 | `/afiliaciones/prod/prov-mail-secure` | String |
| 4 | `/afiliaciones/prod/prov-mail-from` | String |
| 5 | `/afiliaciones/prod/prov-mail-username` | String |
| 6 | `/afiliaciones/prod/prov-mail-password` | **SecureString** (`alias/aws/ssm`) |

Valores copiados de QA vía `get-parameter` (con `--with-decryption` solo para la contraseña) → `put-parameter`, sin imprimir ni registrar valores. No se copió `.env`, no se crearon los extras `-mailer`/`-encryption`, no se tocó SMTP DEFAULT.

## FASE 03 — Validación

| Ítem | Resultado |
|---|---|
| 6 parámetros en PROD | **Presentes** |
| Nombres vs bootstrap | Coinciden (`prov-mail-host` → `PROV_MAIL_HOST`, etc., vía `basename` + `tr '[:lower:]-' '[:upper:]_'`) |
| Tipos | 5× String + 1× SecureString (`KeyId=alias/aws/ssm`) |
| Cuenta | **`lesly.alvarado@iimp.org.pe`** |
| Rol productivo lee/descifra | **SÍ** — `afiliaciones-prod-ec2-role` tiene `ssm:GetParametersByPath` sobre `afiliaciones/prod*`; ya descifra SecureStrings con `alias/aws/ssm` (misma ruta/clave que `smtp-pass`) |
| DEFAULT | **Intacto** (`smtp-*` presente, sin cambios) |

---

## INFORME FINAL

```text
AWS_IDENTITY               = VERIFIED
PROV_ACCOUNT_AUTHORIZATION = VERIFIED   (comunicada por el responsable del proyecto)
PROD_PROV_SSM              = READY
DEFAULT_UNCHANGED          = YES
SECRETS_EXPOSED            = NO
PROD_APPLICATION_DEPLOYED  = NO
```

**Cambios realizados:** creados 6 parámetros `prov-mail-*` en `/afiliaciones/prod/` (5 String + 1 SecureString). Sin secretos revelados; sin reinicios, sin envíos, sin migraciones, sin Terraform, sin despliegue de aplicación.
