# Plan de Simulación de Migración (bdafiliacion → bd_afiliaciones_dev)

Estado: **preparado, NO ejecutado**. Este documento describe cómo se ejecutará la
simulación completa local cuando se autorice la etapa FULL LOCAL SIMULATION.

## 1. Principio de reproducibilidad

```
mismo snapshot de bdafiliacion
+ mismo commit del migration runner
+ mismo schema de bd_afiliaciones_dev
+ misma configuración (env)
= mismo resultado de migración
```

Prohibido en el runner: `Date.now()`, `Math.random()`, orden accidental de
`SELECT`, IDs asumidos, estado residual de ejecuciones previas, valores
hardcodeados de máquina. Toda lectura legacy usa `ORDER BY fichnro ASC`.

## 2. Flujo de trabajo

```
bdafiliacion (SOURCE, READ-ONLY)
      │ transformación / normalización en memoria
      ▼
migration runner (precheck → dry-run → execute)
      ▼
bd_afiliaciones_dev (TARGET)
      │ validación y reconciliación
      ▼
GO / NO-GO
```

La BD legacy `bdafiliacion` se mantiene READ-ONLY. Toda normalización ocurre en
memoria, por funciones de transformación puras o durante la escritura controlada
al target. No se modifica el origen.

## 3. Guardas de seguridad (siempre activas)

| Guarda | Efecto |
|---|---|
| `SOURCE_DB == TARGET_DB` | aborta (nunca escribe en el origen) |
| target no local sin `MIGRATION_ALLOW_NON_LOCAL_TARGET=true` | aborta (bloquea QA/PROD) |
| source en `SET TRANSACTION READ ONLY` | imposible escribir en el origen |
| `BASELINE_DRIFT` en precheck | aborta y reporta la diferencia |

`QA_WRITES = 0`, `PROD_WRITES = 0`, `LEGACY_WRITES = 0` por construcción durante
el desarrollo.

## 4. Modos de ejecución

```bash
npx tsx modules/migration/run.ts precheck   # lee, transforma, valida, NO escribe
npx tsx modules/migration/run.ts dry-run    # ídem + plan completo, DB_WRITES=0, S3_WRITES=0
npx tsx modules/migration/run.ts execute    # escritura idempotente (sin TRUNCATE)
```

Configuración (env):

```
MIGRATION_SOURCE_DATABASE_URL  (o LEGACY_DATABASE_URL)
MIGRATION_TARGET_DATABASE_URL  (o DATABASE_URL)
MIGRATION_S3_BASE_URL          (URL base real de documentos legacy)
MIGRATION_S3_BUCKET
MIGRATION_S3_PREFIX            (default: afiliaciones/legacy/documents/)
MIGRATION_MODE                 (precheck | dry-run | execute)
MIGRATION_BATCH_SIZE           (default 250)
MIGRATION_RUN_ID
MIGRATION_ALLOW_NON_LOCAL_TARGET  (sólo "true" habilita target remoto)
```

## 5. Reconciliación (invariante por entidad)

```
SOURCE_TOTAL = MIGRATED + ALREADY_PRESENT + VALID_SKIPPED + MANUAL_REVIEW + FAILED
UNACCOUNTED  == 0  (obligatorio)
FAILED       → 0   (objetivo)
```

Para "expedientes" el `SOURCE_TOTAL` es el conjunto **deduplicado** (5313 claves
`(nrodoc, modalidad)` con `MAX(fichnro)`). Los 448 vacíos (sin documento) y los
duplicados colapsados se reportan como **forma del source** en el precheck, no
se contabilizan dos veces.

Reconciliación documental (agregación por grupo, sin pérdida histórica):

```
DOCUMENT_REFERENCES = ATTACHABLE + MISSING + INVALID + MANUAL_REVIEW + VALID_SKIPPED
```

- `ATTACHABLE`: referencias válidas + presentes en S3 + de cualquier ficha del grupo.
- `MISSING`: válidas pero ausentes en S3.
- `INVALID`: referencias genéricas/malformadas (p. ej. `index.php`, `sinfoto.jpg`, `01`, `03`).
- `MANUAL_REVIEW` / `VALID_SKIPPED`: reservadas para excepciones controladas.

## 6. Baseline de control (solo para detectar drift)

Valores del snapshot conocido (NO son reglas de transformación; el runner los
recalcula en cada precheck):

| Métrica | Valor |
|---|---|
| `app_ficha` | 7962 |
| claves deduplicadas | 5313 |
| filas vacías | 448 |
| objetos S3 | 16552 |
| bytes S3 | 7460103093 |

Si el precheck detecta diferencia → `BASELINE_DRIFT=YES` y **no continúa**.

## 7. Idempotencia y determinismo implementados

- `Person`: upsert por `(documentType, documentNumber)`.
- `MembershipApplication`: upsert por `trackingCode` (`LEGACY-<fichnro>`, determinista y único).
- Colecciones hijas (contactos): `deleteMany` por clave natural + `create`.
- `trackingCode`/`applicationCode` derivados de `fichnro`, sin `Date.now()`.
- Sin `TRUNCATE` en ningún punto (eliminada la dependencia destructiva de fase3).

## 8. Qué falta para ejecutar (segunda etapa)

1. Resolver el acceso S3 del runner (diagnosticado): `@prisma/client` carga `.env`
   e inyecta credenciales AWS de la app (sin `s3:ListBucket` sobre el bucket
   prod-docs). Usar un perfil/credencial S3 dedicado.
2. Corregir el READ ONLY del source (diagnosticado): reemplazar el handler
   `pool.on("connect", query("SET ..."))` por `options: "-c default_transaction_read_only=on"`.
3. Confirmar la regla de estado canónica (fase3 vs parche) — divergencia documentada
   (ver sección "Regla canónica de estado").
4. Regenerar/validar el plan académico (los scripts `scripts/*academic*` tienen
   conteos hardcodeados obsoletos).

## 9. Exclusión de usuarios/roles (CAMBIO 4)

La migración **NO importa usuarios ni contraseñas legacy**. El sistema nuevo
administra sus propios usuarios, roles, permisos y `role_permissions`.

- `LEGACY_USER_MIGRATION_EXCLUDED = YES` (la lógica histórica de `migracion-fase1.ts`
  — crear usuarios, importar `vusu_cla`/hashes — NO se traslada al motor nuevo).
- Preservar usuarios de prueba/QA existentes del target (no crear/actualizar/eliminar).
- `persona/postulante/asociado != cuenta de acceso`: no vincular automáticamente.
- Colisiones email/DNI entre legacy y target se reportan para reconciliación humana.

Precheck adicional: `TARGET_USERS_BEFORE`, `TARGET_ROLES_BEFORE`,
`TARGET_PERMISSIONS_BEFORE`, `TARGET_ROLE_PERMISSIONS_BEFORE`, `TEST_USERS_*`,
`LEGACY_USERS_FOUND`, `LEGACY_USERS_SELECTED_FOR_MIGRATION = 0`, `LEGACY_USERS_EXCLUDED`,
`USER_COLLISIONS_BY_EMAIL`, `USER_COLLISIONS_BY_DOCUMENT`, `AUTH_PASSWORDS_IMPORTED = 0`,
`AUTH_USERS_CREATED/UPDATED/DELETED = 0`.

Si `LEGACY_USERS_SELECTED_FOR_MIGRATION > 0` o `AUTH_PASSWORDS_IMPORTED > 0` →
`PRECHECK = FAIL`.

## 10. Gate para autorizar FULL_LOCAL_SIMULATION

```
PRECHECK            = PASS  (sin BASELINE_DRIFT)
DRY_RUN             = PASS  (UNACCOUNTED = 0, FAILED = 0)
TESTS               = PASS  (vitest + typecheck)
IDEMPOTENCIA        = PASS  (re-ejecutar no duplica)
DETERMINISMO        = PASS  (misma entrada → misma salida)
```
