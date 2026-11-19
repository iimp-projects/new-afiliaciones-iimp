# AFILIACIONES-RDS-CREDS-INCIDENT-01 — Caída de login por reset de credenciales de RDS

- **Fecha:** 2026-11-06 · **AWS:** 564914947461 / us-east-2
- **Severidad:** P1 (login caído para todos los usuarios)
- **Estado:** **RESUELTO** · **Reincidencia:** 2026-11-12 (ver §Reincidencia)

---

## Resumen

Todos los usuarios dejaron de poder iniciar sesión. El servidor seguía vivo
(`/api/health/live` = 200), pero `/api/health/ready` devolvía 503 porque la app
no podía autenticarse contra la base de datos.

## Causa raíz

A las **2026-11-06 09:11 UTC** se ejecutó **"Reset master credentials"** sobre el
RDS `afiliaciones-prod-rds`. Esta instancia tiene habilitada la gestión de
credenciales por **AWS Secrets Manager** (`ManageMasterUserPassword`), por lo que
el reset generó una contraseña nueva aleatoria almacenada en un secreto de
Secrets Manager.

La app se conecta a RDS usando el usuario master `afiliaciones_admin` con la
URL completa guardada en el parámetro SSM `/afiliaciones/prod/database-url`.
Ese parámetro **no se actualizó** tras el reset (última modificación
2026-10-30), por lo que quedó con la contraseña antigua.

Resultado: autenticación fallida → `prisma.$queryRaw SELECT 1` falla →
`/api/health/ready` 503 → **ningún login funciona**.

## Evidencias

| Comprobación | Resultado |
|---|---|
| `api/health/live` | 200 OK |
| `api/health/ready` | **503 not_ready** (antes del fix) |
| Métrica RDS `DatabaseConnections` | 0 conexiones |
| RDS `afiliaciones-prod-rds` | `available` |
| Evento RDS | `Reset master credentials` @ 2026-11-06 09:11 UTC |
| SSM `database-url` | última modificación 2026-10-30 (contraseña vieja) |
| Prueba Prisma `SELECT 1` | `Authentication failed ... credentials for afiliaciones_admin are not valid` |

## Resolución

1. Recuperar la contraseña vigente del secreto de Secrets Manager
   (`arn:aws:secretsmanager:...:secret:rds!db-84c5f855-...`, usuario
   `afiliaciones_admin`).
2. Actualizar `/afiliaciones/prod/database-url` en SSM con la contraseña
   vigente (correctamente URL-encoded).
3. Regenerar `DATABASE_URL` en `/opt/afiliaciones-prod/app.env` y recrear el
   contenedor `afiliaciones-prod-app` en `i-0123fc27ea3565cd1`.
4. Verificar.

## Verificación post-fix

| Comprobación | Antes | Después |
|---|---|---|
| `api/health/live` | 200 | 200 |
| `api/health/ready` | 503 | **200 `{"status":"ready"}`** |
| Prisma `SELECT 1` (en contenedor) | auth fallida | **PRISMA_OK** |

## Recomendaciones

1. **Sincronizar `database-url` con Secrets Manager** al rotar credenciales, o
   documentar explícitamente que un "Reset master credentials" exige actualizar
   SSM y reiniciar la app.
2. Evaluar **desactivar `ManageMasterUserPassword`** si la clave se gestiona
   manualmente, o migrar a `rds-rotate-master-password` + actualización
   automatizada del parámetro SSM.
3. Evitar que la app use el **usuario master** para el runtime; crear un usuario
   de aplicación con permisos acotados. Así un reset del master no afecta a la
   app.
4. Considerar un health check de readiness que, al fallar, deje **evidencia de
   log** con el error de conexión (hoy el route captura y responde 503 en
   silencio, sin registrar el motivo).

---

## Reincidencia 2026-11-12

- **Evento:** `Reset master credentials` sobre `afiliaciones-prod-rds` a las
  **2026-11-13 02:14 UTC** (2026-11-12 21:14 -05), generado por la rotación
  automática del secreto RDS (`AutomaticallyAfterDays = 7`).
- **Causa:** idéntica. El secreto `rds!db-84c5f855-...` quedó en la contraseña
  nueva; `/afiliaciones/prod/database-url` (SSM versión 8, del 2026-11-06) seguía
  con la anterior.
- **Evidencia:** `api/health/ready` local en la instancia devolvía **503**;
  la contraseña del secreto autenticaba contra RDS y la de SSM fallaba con
  `28P01 password authentication failed`. El endpoint público devolvió 200
  durante la ventana (respuesta cacheada), por lo que no sustituye la
  verificación local del contenedor.
- **Resolución:** SSM `database-url` actualizado a **versión 9** con la
  contraseña vigente (URL-encoded), backup de `app.env`, reemplazo de
  `DATABASE_URL` y recreación de `afiliaciones-prod-app` con la misma imagen.
  `READY_OK http=200` a los 6 s.
- **Prevención aplicada (decisión del responsable):** se desactivó la rotación
  automática del secreto con `secretsmanager cancel-rotate-secret`
  (`RotationEnabled=false`, 2026-11-12 21:52 -05). La contraseña vigente no
  cambió: secreto y SSM quedaron alineados y la app volvió a `ready`.
- **Tradeoff:** al no rotar automáticamente, la credencial maestra queda estable
  hasta que se rote manualmente. Cualquier rotación manual futura debe repetir el
  procedimiento: obtener la nueva contraseña, actualizar
  `/afiliaciones/prod/database-url` (URL-encoded), regenerar `DATABASE_URL` en
  `/opt/afiliaciones-prod/app.env` y recrear `afiliaciones-prod-app`.
- **Reactivación:** si se decide volver a rotar, usar
  `aws secretsmanager rotate-secret` sobre el mismo ARN y validar
  `api/health/ready` desde la instancia (no solo el endpoint público).
