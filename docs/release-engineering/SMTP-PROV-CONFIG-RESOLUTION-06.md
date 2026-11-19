# SMTP-PROV-CONFIG-RESOLUTION-06 — Diagnóstico de configuración PROV QA/PROD

- **Fecha:** 2026-10-24 · **AWS:** 564914947461 / us-east-2
- **Modalidad:** solo lectura. **No se modificó nada** (ni SSM, ni despliegues, ni migraciones, ni producción).

---

## Corrección de hallazgos previos

Los informes SMTP-PROD-GO-LIVE-04/05 afirmaron erróneamente que *"QA tampoco tiene `PROV_MAIL_*`"*. Eso fue **incorrecto**: la enumeración completa de SSM demuestra que **QA sí tiene los parámetros PROV** (en kebab-case `prov-mail-*`). La discrepancia real es solo de **presencia en PROD**, no de valores ni de identidad de cuenta.

## FASE 01 — Verificación AWS (CONFIRMADO)

| Parámetro | QA (`/afiliaciones/qa/`) | PROD (`/afiliaciones/prod/`) |
|---|---|---|
| `prov-mail-host` | String **presente** | **ausente** |
| `prov-mail-port` | String **presente** | **ausente** |
| `prov-mail-secure` | String **presente** | **ausente** |
| `prov-mail-from` | String **presente** | **ausente** |
| `prov-mail-username` | String **presente** | **ausente** |
| `prov-mail-password` | SecureString **presente** | **ausente** |
| `prov-mail-mailer` | String (extra, compat) | ausente |
| `prov-mail-encryption` | String (extra, compat) | ausente |

**Mecanismo de carga (confirmado):**
- **PROD:** SSM Parameter Store → bootstrap `user_data.sh.tpl` → `/opt/afiliaciones-prod/app.env` → `docker run --env-file`. Conversión de nombre: `basename` + `tr '[:lower:]-' '[:upper:]_'` → `prov-mail-host` → `PROV_MAIL_HOST`.
- **QA:** Docker Compose (en EC2 `/opt/afiliaciones-qa/docker-compose.yml`) + SSM. El `docker-compose.yml` reside en la instancia, no en el repo.

## FASE 02 — Configuración autorizada (CONFIRMADO)

- `prov-mail-username` en QA SSM = **`lesly.alvarado@iimp.org.pe`**.
- `.env` locales (`afiliaciones-desarrollo`, `afiliaciones-iimp`) coinciden:
  - `PROV_MAIL_USERNAME=lesly.alvarado@iimp.org.pe`
  - `PROV_MAIL_FROM=lesly.alvarado@iimp.org.pe`
  - `PROV_MAIL_HOST=smtp.gmail.com`, `PROV_MAIL_PORT=587`, `PROV_MAIL_SECURE=false` (STARTTLS)
  - `PROV_MAIL_PASSWORD` presente (no impreso).
  - Extras de compatibilidad: `PROV_MAIL_MAILER=resend`, `PROV_MAIL_ENCRYPTION=tls` (no usados por `getSmtpConfig`).

La cuenta PROV corresponde a **`lesly.alvarado@iimp.org.pe`** vía `smtp.gmail.com:587` (STARTTLS). QA y el origen local **coinciden**; no hay conflicto de valores.

## FASE 03 — Diagnóstico final

```text
QA_PROV_PRESENT              = YES
PROD_PROV_PRESENT            = NO
LOCAL_PROV_PRESENT           = YES
PROV_ACCOUNT_AUTHORIZED      = YES        (lesly.alvarado@iimp.org.pe)
CONFIGURATION_MISMATCH_CAUSE = PROD no tiene los parámetros prov-mail-* (solo QA y .env local los tienen).
                               No hay discrepancia de valores ni de identidad de cuenta; solo ausencia en PROD.
```

### Parámetros a crear en PROD (`/afiliaciones/prod/`)

| # | Nombre SSM | Tipo | Valor (fuente: QA/local autorizada) |
|---|---|---|---|
| 1 | `prov-mail-host` | String | `smtp.gmail.com` |
| 2 | `prov-mail-port` | String | `587` |
| 3 | `prov-mail-secure` | String | `false` |
| 4 | `prov-mail-from` | String | `lesly.alvarado@iimp.org.pe` |
| 5 | `prov-mail-username` | String | `lesly.alvarado@iimp.org.pe` |
| 6 | `prov-mail-password` | **SecureString** | valor autorizado (no impreso) |

No es necesario crear `prov-mail-mailer` ni `prov-mail-encryption` (extras de compatibilidad no consumidos por la aplicación).

**Notas de seguridad:**
- La contraseña `prov-mail-password` debe cargarse como **SecureString** desde la fuente autorizada; no copiar el `.env` completo.
- No se modificó SMTP DEFAULT (`smtp-*`) en ningún entorno.
- La autorización para usar `lesly.alvarado@iimp.org.pe` en producción es una confirmación de negocio que corresponde confirmar de forma explícita antes de provisionar (la identidad ya está verificada).
