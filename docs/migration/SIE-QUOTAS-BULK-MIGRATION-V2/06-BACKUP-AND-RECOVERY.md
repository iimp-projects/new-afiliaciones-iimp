# 06 — Backup y recuperación (FASE 08)

| Campo | Valor |
|---|---|
| Entorno | LOCAL `localhost:5432/local_bd_afiliaciones` |
| Herramienta | `C:\Program Files\PostgreSQL\17\bin\pg_dump.exe` (formato custom `-Fc`) |
| Archivo | `.tmp/sie-quotas-bulk-v2/backup/pre-apply.dump` (ignorado por Git) |
| Tamaño | 13.5 MB |
| SHA-256 | `0f88ba4337b05cdf…` (completo en `reports/sie-quotas-bulk-migration-v2/backup-manifest.json`) |
| Validación | `pg_restore --list` OK — 963 entradas |
| Manifiesto | `reports/sie-quotas-bulk-migration-v2/backup-manifest.json` |

## 1. Comando

```bash
npx tsx scripts/sie-quotas-bulk-v2-backup.ts
```

El script verifica que el destino sea LOCAL (`host ∈ localhost/127.0.0.1` y `db = local_bd_afiliaciones`),
genera el dump, calcula SHA-256, valida con `pg_restore --list` y escribe el manifiesto. El APPLY exige
`--backup-manifest` y revalida el SHA-256 y que `validation` empiece con `ok`.

## 2. Estado registrado antes del APPLY (BEFORE)

| Métrica | Valor |
|---|---:|
| Cuotas totales | 90,027 |
| Cuotas con identidad SIE | 81,871 |
| Pagos | 1,529 |
| Vouchers | 0 |
| Coberturas | 0 |

## 3. Recuperación

Ante cualquier anomalía:

```bash
# Restaurar el backup completo sobre la base LOCAL (detener la app primero)
& "C:\Program Files\PostgreSQL\17\bin\pg_restore.exe" --clean --if-exists \
  -h localhost -p 5432 -U postgres -d local_bd_afiliaciones \
  .tmp\sie-quotas-bulk-v2\backup\pre-apply.dump
```

Regla: restaurar **solo** el entorno LOCAL. No se ejecutó ninguna escritura en QA/PRODUCCIÓN.

## 4. Garantías

- El backup se tomó **antes** de cualquier escritura financiera.
- El dump contiene el esquema completo y datos (recuperable ante cualquier fallo del APPLY).
- El manifiesto sanitizado (sin PII) está en `reports/` para auditoría; el dump sensible permanece en `.tmp`.
