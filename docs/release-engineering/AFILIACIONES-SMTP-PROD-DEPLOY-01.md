# AFILIACIONES-SMTP-PROD-DEPLOY-01 — Informe de despliegue SMTP Multiproveedor a PROD

- **Fecha:** 2026-10-24 · **AWS:** 564914947461 / us-east-2 · **Release candidato:** `feature/smtp-security-patch-qa` @ `56510f0`
- **Resultado:** **BLOCKED** — no se modificó PRODUCCIÓN (ni imagen, ni migración, ni SSM, ni Terraform).

> Se respetó la condición de seguridad: ante gates fallidos no se toca producción y se reporta la causa exacta sin soluciones improvisadas.

---

## Veredicto ejecutivo

El despliegue **no puede proceder** por tres bloqueos independientes, todos verificados:

1. **Regresión funcional.** El release `56510f0` está basado en `origin/qa/stable` (`869a117`), **no** en `master`. Le faltan 7 commits ya presentes en `master` y en la imagen que hoy corre en PROD (`prod-5bbb30c`). Desplegarlo **eliminaría** la API institucional de verificación de asociados, el enriquecimiento histórico SIE y el fix de AMI.
2. **PROV no configurado en PROD.** El namespace SSM `/afiliaciones/prod` no contiene `PROV_MAIL_*`. El selector PROV no puede funcionar, y la tarea prohíbe copiar/crear secretos.
3. **Release fuera del pipeline autorizado.** El pipeline productivo usa `AUTHORIZED_COMMIT_SHA = a71072a8` (parches de seguridad + aval), un commit distinto a `56510f0`; el release no está fusionado a `master`.

---

## FASE 01 — Gates funcionales QA

| Gate | Estado | Evidencia |
|---|---|---|
| Selector DEFAULT/PROV | **NO VERIFICADO por mí** | requiere sesión administrativa; QA reportado "desplegado correctamente" por el operador |
| Borradores con ambos proveedores | NO VERIFICADO | requiere navegador/sesión |
| Persistencia y vista previa | NO VERIFICADO | idem |
| Envío mínimo a internos (1 por proveedor) | **NO EJECUTADO** | requiere autorización de destinatarios; no se envió nada |
| Entrega/remitente/duplicados | NO EJECUTADO | idem |
| Campañas masivas | No iniciadas | — |

Nota: el deploy QA de `56510f0` (run `40025112228`) fue **success**, lo que confirma que el candidato pasa `security:runtime`, typecheck, lint, tests y build en QA. Los gates funcionales de envío real quedan pendientes de sesión autorizada.

## FASE 02 — Preflight PROD (verificado)

| # | Ítem | Resultado | Evidencia |
|---|---|---|---|
| 1 | Cuenta/región/imagen PROD | **OK** | `prod-5bbb30c0f2cb21e57ed30615a1728e63cd0d25dd` (launch template LT v51) |
| 2 | Release solo SMTP+seguridad | **FAIL** | `git log 56510f0..origin/master` = 7 commits faltantes (regresión, ver §Bloqueo 1) |
| 3 | SMTP QA vs PROD | **FAIL parcial** | QA tiene PROV; PROD no |
| 4 | DEFAULT y PROV en SSM PROD | **FAIL (PROV)** | SSM `/afiliaciones/prod` solo `smtp-*`; sin `PROV_MAIL_*` |
| 5 | Remitentes/permisos de ambas cuentas | **FAIL (PROV)** | sin `PROV_MAIL_*` no hay cuenta alternativa |
| 6 | Migraciones Prisma PROD | **OK (aditiva)** | pendiente única `20261023000000_add_email_campaign_smtp_account` (`CREATE TYPE` + `ADD COLUMN ... DEFAULT 'DEFAULT'`) |
| 7 | Migraciones ajenas pendientes | **No verificable sin BD** | no se conectó a RDS (no se usan credenciales) |
| 8 | security:runtime/typecheck/lint/test/build | **PASS (candidato)** | QA run `40025112228` success incluye gate blocking |
| 9 | Respaldo recuperable BD | **Config OK / no verificado** | RDS `backup_retention_period=14`, `deletion_protection=true` (Terraform); snapshot real no consultado |
| 10 | Rollback de app | **OK** | LT por imagen inmutable + instance refresh (mecanismo existente) |

## FASE 03 — Preservación PROD

No ejecutada (deploy bloqueado). El respaldo previsto (imagen `prod-5bbb30c`, campañas históricas, reintentos/workers) queda intacto. **No se aplicó DROP COLUMN/DROP TYPE ni se ejecutó rollback automático.**

## FASE 04 — Migración PROD

**No aplicada (BLOCKED).** La migración candidata es aditiva y no destructiva:
```sql
CREATE TYPE "EmailSmtpAccount" AS ENUM ('DEFAULT', 'PROV');
ALTER TABLE "email_campaigns" ADD COLUMN "smtp_account" "EmailSmtpAccount" NOT NULL DEFAULT 'DEFAULT';
```
Es correcta por sí misma (default `DEFAULT`, sin `DROP`), pero aplicarla a PROD antes de resolver el bloqueo 1 (regresión) carecería de sentido y la tarea exige detener el proceso ante inconsistencias.

## FASE 05 — Despliegue PROD

**No ejecutado.** No se publicó imagen, no se actualizó la app, no se tocó Niubiz/RDS/IAM/SSM/Terraform. Nota de estado: el run `40131061360` (hotfix/aval-prod-minimal) **publicó** `prod-a71072a8` (build+publish success) pero el job "Deploy to PROD" quedó en 0s (skipped); PROD sigue corriendo `prod-5bbb30c`.

## FASE 06 — Validación productiva

No ejecutada (deploy bloqueado).

---

## Bloqueos (causa exacta)

### Bloqueo 1 — El release revierte funcionalidad de producción
`merge-base(origin/master, 56510f0) = 869a117` (qa/stable). Commits en `master` ausentes del release:
```
7256de7 ci(prod): agregar workflow de despliegue productivo
5bbb30c feat(afiliaciones): implement institutional associates verification API
c9dccbe Merge PR #25 (hotfix/fijar-ami-prod)
3d2eda2 fix(infra): fijar AMI ... evitar reemplazos
1d66f78 Merge PR #24 (prod consolidation)
662983a merge(prod): consolidate QA and preserve production features
6aad2e3 feat(asociados): enriquecer perfiles históricos SIE
```
`git diff --stat origin/master 56510f0` = **2053 inserciones menos** (elimina API de asociados, enriquecimiento SIE, fijación de AMI). Desplegar `56510f0` produciría una regresión frente a `prod-5bbb30c`.

### Bloqueo 2 — PROV no configurado en PROD
`lib/config/env.ts` (release) resuelve PROV desde `PROV_MAIL_HOST/PORT/SECURE/USERNAME/PASSWORD/FROM`. En SSM `/afiliaciones/prod` **no existen** parámetros `PROV_MAIL_*` (solo `smtp-*`). El selector PROV quedaría sin cuenta. La tarea prohíbe crear/copiar secretos.

### Bloqueo 3 — Release fuera del pipeline autorizado
El pipeline productivo (`master:.github/workflows/prod-deploy.yml`) fija `AUTHORIZED_COMMIT_SHA = a71072a8a596...` (parches de seguridad + aval), distinto de `56510f0`. `56510f0` no está fusionado a `master`. Desplegarlo exigiría alterar el workflow o bypassar el pipeline, en contra de FASE 05.

---

## Resultado obligatorio

```text
PROD_DEPLOY_STATUS      = BLOCKED
PROD_SECURITY_RUNTIME   = PASS        (candidato 56510f0 pasa gate blocking en QA)
PROD_SMTP_DEFAULT       = READY       (SSM /afiliaciones/prod/smtp-* presente)
PROD_SMTP_PROV          = FAIL        (sin PROV_MAIL_* en SSM prod)
PROD_MIGRATION          = BLOCKED     (aditiva y segura, pero no aplicada por bloqueo)
PROD_SMTP_SELECTOR      = FAIL        (PROV no configurado en prod)
PROD_WORKER             = FAIL        (no verificado en prod; deploy no realizado)
```

**Datos clave:**
- Commit candidato: `56510f0a8eb8b882963ef0c5b5a241a8654712df`
- Imagen PROD actual: `prod-5bbb30c0f2cb21e57ed30615a1728e63cd0d25dd` (sha256 `7c2c1c95536cd2beaba8d936aa9a0ecb3432576ac54c8a6c8302303bd556d475`)
- Imagen QA candidato: `qa-56510f0...-40025112228-1` (sha256 `3fcb21b293881a8e5d46fbecc0c1535840ca8acc9a300bd1cca1a19ede3afb6e`)
- Workflow productivo: `Deploy PROD` (run `40131061360` build+publish success, deploy skipped)
- Migración pendiente: `20261023000000_add_email_campaign_smtp_account` (aditiva)
- Respaldo: no ejecutado · Health checks: no ejecutados · Pruebas de envío: no ejecutadas

---

## Camino para desbloquear (NO ejecutado)

1. **Rebasar/fusionar `56510f0` sobre `master` actual** (que ya contiene la API de asociados, SIE enrichment y el fix de AMI), resolviendo conflictos por archivo y conservando las 3 correcciones de seguridad + el selector SMTP. Así el release queda como superconjunto de producción.
2. **Reconciliar con `a71072a8`**: unificar los fixes de seguridad (ambos tocan `next`/`follow-redirects`/`zod`/`puppeteer`) en una sola rama; decidir puppeteer 25.13.0 vs 25.16.0.
3. **Configurar `PROV_MAIL_*` en SSM PROD** (autorizado, fuera de esta tarea) y verificar remitente/permisos de la cuenta alternativa.
4. **Actualizar `AUTHORIZED_COMMIT_SHA` al commit consolidado** (o migrar a promoción por digest, RELEASE-ARCH-02 FASE 03).
5. Re-ejecutar FASE 02–06 con el release consolidado.

**Pendientes:** aprobación para tocar `master` (merge), aprobación para crear secretos `PROV_MAIL_*` en PROD, y coordinación con el operador del pipeline PROD (run `40131061360`).
