# 11 — Runbook QA / PRODUCCIÓN (FASE 11)

> **No ejecutar escrituras, migraciones estructurales ni despliegues en QA/PRODUCCIÓN sin autorización
> explícita.** No modificar infraestructura AWS ni workflows. No desactivar aún las integraciones previas del SIE.

## 1. Prerrequisitos

- Variables presentes: `ASSOCIATES_API_BASE_URL`, `ASSOCIATES_API_USER`, `ASSOCIATES_API_PASSWORD`
  (cuenta técnica con sistema **ASO**, no SOC). No registrar credenciales/tokens en logs.
- Confirmar cuenta/región/ambiente antes de cualquier operación de escritura.
- `pg_dump`/`pg_restore` disponibles (v17 en LOCAL).
- Revisar y aprobar las decisiones de excepciones de `10-EXCEPTIONS-REPORT.md`.

## 2. Pipeline (scripts)

```bash
# 1) Extracción masiva (solo lectura). Default prod; usar --api=pruebas para ensayo.
npx tsx scripts/sie-quotas-bulk-v2-extract.ts --api=prod

# 2) PREVIEW / identidad / clasificación (solo lectura)
npx tsx scripts/sie-quotas-bulk-v2-plan.ts

# 3) Backup recuperable (obligatorio antes de aplicar). Local guard.
npx tsx scripts/sie-quotas-bulk-v2-backup.ts

# 4) APPLY por lotes con lock + checkpoint + auditoría (LOCAL)
npx tsx scripts/sie-quotas-bulk-v2-apply.ts --mode=apply \
  --backup-manifest=reports/sie-quotas-bulk-migration-v2/backup-manifest.json

# 5) VERIFY + idempotencia
npx tsx scripts/sie-quotas-bulk-v2-verify.ts

# 6) Re-PREVIEW y segundo APPLY para demostrar 0 escrituras
npx tsx scripts/sie-quotas-bulk-v2-plan.ts
npx tsx scripts/sie-quotas-bulk-v2-apply.ts --mode=apply \
  --backup-manifest=reports/sie-quotas-bulk-migration-v2/backup-manifest.json

# 7) Consolidar reconciliación agregada
npx tsx scripts/sie-quotas-bulk-v2-reconcile.ts
```

Artefactos sensibles (raw pages, staging, dumps) permanecen en `.tmp/sie-quotas-bulk-v2/` (Git ignorado).
Evidencia agregada sanitizada en `reports/sie-quotas-bulk-migration-v2/`.

## 3. Criterios de aprobación por ambiente

| Ambiente | Requisitos |
|---|---|
| LOCAL | Extracción completa, backup validado, APPLY sin errores, VERIFY OK, 2.º APPLY = 0, typecheck/lint/tests OK |
| QA | Aprobación de excepciones, totales institucionales SIE del corte, backup QA, ensayo completo, pruebas de humo |
| PROD | Aprobación formal, ventana fuera de horario pico, backup PROD, totales institucionales conciliados, rollback listo |

## 4. Conciliación a exigir en QA/PROD

- Obtener totales institucionales SIE del mismo corte (por organización, año, moneda, tipo de línea).
- Comparar origen vs. destino por moneda/tipo; diferencia no explicada debe ser 0 o justificada por excepciones.
- No declarar conciliación definitiva solo porque dos extracciones coincidan.

## 5. Pruebas de humo posteriores

- Directorio: historial por persona multi-código, totales por moneda, sin duplicados.
- Portal: cuotas, membresía, vigencias, pendientes.
- Pagos: renovación, Niubiz (sin cobro real), manual, cobertura, anti doble cobro.
- Carnet/Wallet: elegibilidad y pendientes (sin emitir/revocar masivamente).
- Reportes: exportaciones y segmentación por año/moneda/estado.

## 6. Rollback

Restaurar `pre-apply.dump` (ver `06-BACKUP-AND-RECOVERY.md`). El APPLY es idempotente; reanudable por
checkpoint si se interrumpe.

## 7. Seguridad

`/.env.prod` contiene una credencial en texto plano (JSON). Se recomienda rotarla y migrarla a un gestor de
secretos; no debe versionarse (`.env*` está en `.gitignore`). No se imprimieron secretos en esta ejecución.
