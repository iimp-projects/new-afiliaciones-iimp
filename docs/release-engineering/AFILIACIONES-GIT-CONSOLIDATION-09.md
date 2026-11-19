# AFILIACIONES IIMP — GIT-CONSOLIDATION-09

**Fecha:** 2026-10-26
**Objetivo:** reducir ramas remotas de 19 → 2 (`master`, `qa`) con respaldo verificable.

## 1. Inventario antes de la limpieza (19 ramas)

| Rama | SHA |
|---|---|
| archive/qa-stable-20261026 | `869a117f89e956e4d40645a1d334f2e290bb5bc4` |
| backup/local-master-e799400 | `e799400e45f607bb193fcb14cf1bbe104bbeba14` |
| consolidation/afiliaciones-consolidacion-03 | `184dfb50dd4fe6a08d4e69aa69dfdcc6498903e2` |
| development | `184dfb50dd4fe6a08d4e69aa69dfdcc6498903e2` |
| docs/afiliaciones-release-audit-01 | `e5019218d653cb10db04f1d5e6df470e52496eb3` |
| docs/git-governance-05 | `6e775fdbdf5b95caa91c49b89bb429c697efef70` |
| feature/actualizar-contenido | `134372e4058e4c017fc341891424c7acefe3fedd` |
| feature/actualizar-postulacion | `455a08f2fb4aa9c28bfde394f1090cd6d1100358` |
| feature/carnet-virtual-mvp | `613ff4d9942f62d21f4740a9b97b0fab20ba9191` |
| fix/afiliaciones-legacy-specialty-compatibility | `c57921612de248bbff998f33af9aa8b7a9877cdd` |
| hotfix/aval-fix-01 | `0157765feb177ff921f689d747fae289c9bdd70d` |
| hotfix/aval-prod-minimal | `d04302ccdaa29db5d98aec568ab94cb59e10b9b5` |
| hotfix/containment-subsanacion | `6da2bfc2540e5e8577b5e9f00d564f71f21b5a4b` |
| integration/niubiz-cert-02-qa | `5937cdbff99ed62ad80c95a6db1ea3c22b487811` |
| integration/recuperar-api-asociados | `d6f284546087857f2b8cc66dcd29793421b7924e` |
| recovery10-subsanacion-integration | `d0a0aba82aa09bffe38503348705f2451b555e3f` |
| release/aval-next-16.4.3 | `a0621a6f0ea5731821a800117572f6e77f22dd87` |

## 2. Respaldo

- **Bundle:** `C:\Users\maxic\AppData\Local\Temp\opencode\git-backups\afiliaciones-17-branches-20261026.bundle` (45.9 MB, 17 refs, `git bundle verify` = "is okay", "records a complete history").
- **Verificación:** `git bundle list-heads` → 17 refs con los SHAs originales (recuperables).

> **Recomendación:** mover el bundle a almacenamiento permanente (no en `Temp`) para evitar limpieza automática.

### Restauración de una rama
```bash
# 1. Verificar el bundle
git bundle verify afiliaciones-17-branches-20261026.bundle

# 2. Clonar/fetch la rama desde el bundle
git fetch afiliaciones-17-branches-20261026.bundle refs/remotes/origin/<rama>:refs/heads/<rama>

# 3. Crear una rama temporal para continuar
git checkout -b feature/<continuacion> <rama>
#    y (si procede) publicar: git push -u origin <rama>
```

## 3. PRs resueltas

| PR | Rama | Resolución |
|---|---|---|
| #32 | docs/git-governance-05 | **MERGE** (documentación, CI verde) → master `dd39764f` |
| #27 | docs/afiliaciones-release-audit-01 | **CERRADO** (conflicto con gobernanza #31 en los mismos docs; respaldada) |
| #19 | feature/actualizar-contenido | **CERRADO** (funcional, no documentación; respaldada) |

## 4. Estado final

- Ramas remotas: **19 → 2** (`origin/master`, `origin/qa`).
- `master` = `dd39764f4d5c9ed425302577ff4fc8bee8e06bcd` (avanzó por merge #32, solo docs).
- `qa` = `27e8e0eb171ea7afb74d0357f8e63058c37d346c` (sin cambios).
- WIP Niubiz/pagos: **64 archivos intactos** en el worktree principal.

## 5. Trabajo pendiente conservado (recuperable desde el bundle)

- `development` / `consolidation/afiliaciones-consolidacion-03`: pagos (8 commits).
- `integration/niubiz-cert-02-qa`: Niubiz CERT-02 + pagos (8 commits) — **worktree principal activo con 64 WIP**.
- `integration/recuperar-api-asociados`: recuperación API asociados.
- `feature/carnet-virtual-mvp`, `feature/actualizar-contenido`, `feature/actualizar-postulacion`.
- `fix/afiliaciones-legacy-specialty-compatibility`, `hotfix/*`, `recovery10-*`, `release/aval-next-16.4.3`.

## 6. Riesgos

- El bundle está en `Temp\opencode\git-backups\` → **mover a ubicación permanente**.
- Las ramas con trabajo Niubiz/pagos pendiente deben restaurarse desde el bundle para continuar; su continuidad depende de conservar el bundle y el WIP local.
