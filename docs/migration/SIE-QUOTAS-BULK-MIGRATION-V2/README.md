# SIE-QUOTAS-BULK-MIGRATION-V2 — Índice de entregables

Migración integral de cuotas y obligaciones históricas del SIE hacia Afiliaciones IIMP, usando el endpoint
masivo V2 por cursor contra la API institucional de PRODUCCIÓN (solo lectura) y APPLY validado en LOCAL.

| # | Documento |
|---|---|
| 00 | [Auditoría técnica](00-TECHNICAL-AUDIT.md) |
| 01 | [Validación del contrato V2](01-API-CONTRACT-VALIDATION.md) |
| 02 | [Reporte de extracción](02-EXTRACTION-REPORT.md) |
| 03 | [Conciliación de identidad](03-IDENTITY-RECONCILIATION.md) |
| 04 | [Reporte de PREVIEW](04-PREVIEW-REPORT.md) |
| 05 | [Integridad financiera](05-FINANCIAL-INTEGRITY.md) |
| 06 | [Backup y recuperación](06-BACKUP-AND-RECOVERY.md) |
| 07 | [Reporte de APPLY LOCAL](07-LOCAL-APPLY-REPORT.md) |
| 08 | [VERIFY e idempotencia](08-VERIFY-IDEMPOTENCY.md) |
| 09 | [Validación funcional](09-FUNCTIONAL-VALIDATION.md) |
| 10 | [Reporte de excepciones](10-EXCEPTIONS-REPORT.md) |
| 11 | [Runbook QA/PROD](11-QA-PROD-RUNBOOK.md) |
| 12 | [Dictamen final](12-FINAL-DICTAMEN.md) |

## Scripts operativos

- `scripts/sie-quotas-bulk-v2-extract.ts` — extracción masiva por cursor (solo lectura).
- `scripts/sie-quotas-bulk-v2-plan.ts` — identidad, normalización y PREVIEW/clasificación.
- `scripts/sie-quotas-bulk-v2-backup.ts` — backup recuperable LOCAL (`pg_dump`) + manifiesto.
- `scripts/sie-quotas-bulk-v2-apply.ts` — APPLY por lotes, lock, checkpoint y auditoría.
- `scripts/sie-quotas-bulk-v2-verify.ts` — verificación de integridad e idempotencia.
- `scripts/sie-quotas-bulk-v2-reconcile.ts` — consolidación de reconciliación agregada (sin PII).

## Evidencia

- `reports/sie-quotas-bulk-migration-v2/reconciliation.json` — agregados origen/destino y por categoría.
- `reports/sie-quotas-bulk-migration-v2/verify.json` — verificación AFTER e idempotencia.
- `reports/sie-quotas-bulk-migration-v2/backup-manifest.json` — manifiesto de backup.
- `reports/sie-quotas-bulk-migration-v2/{typecheck,lint,tests-quotas}.txt` — validaciones.

Datos sensibles (raw pages, staging, dump) permanecen en `.tmp/sie-quotas-bulk-v2/`, ignorado por Git.

## Actualización acotada a cuotas tipo C

Ver [SIE-QUOTAS-BULK-UPDATE-ONLY/REPORT.md](../SIE-QUOTAS-BULK-UPDATE-ONLY/REPORT.md): ejecución exclusiva de
cuotas `C` sobre `associate_quotas`, reutilizando este pipeline, con conciliación por asociado e idempotencia.

## Dictamen

**`SIE-QUOTAS-BULK-V2-LOCAL-VALIDATED`** — Local ejecutado, verificado e idempotente. No `READY-FOR-QA`
hasta obtener totales institucionales y resolver las excepciones.
