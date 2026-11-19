# AFILIACIONES-TESTIMONIOS-RELEASE-02 — Preparación QA → PROD (testimonios)

- **Sistema:** Afiliaciones IIMP
- **Cambio:** 12 testimonios oficiales en `/postulacion` (`app/postulacion/page.tsx` + 11 fotografías).
- **Repositorio:** `iimp-projects/new-afiliaciones-iimp` (GitHub, **público**).
- **Fecha:** 2026-10-26
- **Estado:** Preparación LOCAL. **No** se ejecuta push, PR, merge ni despliegue hasta resolver la privacidad.

---

## 1. Ramas y commits preparados (LOCAL, sin push)

| Rama | Base | Commit | Contenido |
|---|---|---|---|
| `feat/postulacion-testimonios-asociados` | `origin/master` (`a204222`) | `0bec7b5` | `page.tsx` + 11 fotos |
| `feat/postulacion-testimonios-qa` | `origin/qa/stable` (`869a117`) | `f80a95d` | cherry-pick de `0bec7b5` (mismo contenido) |

- `f80a95d` es el resultado del cherry-pick de `0bec7b5` sobre `origin/qa/stable`.
- Diff verificado (`git diff origin/qa/stable..f80a95d`): **solo** `app/postulacion/page.tsx` y las 11 fotografías en `public/images/testimonios/`.
- Sin cambios ajenos: el worktree principal conserva los ~32 archivos modificados de Niubiz/pagos/infra/auth, intactos.

---

## 2. Privacidad (BLOQUEANTE)

- El repositorio es **público**. Las 11 fotografías y los 12 nombres son datos personales reales.
- **Auditoría de aprobación institucional:** NO se encontró documentación de consentimiento/autorización para el uso y distribución de las fotografías en el repositorio público. Única referencia legal pendiente en docs: `LEGAL_APPROVAL_STATUS = PENDING` (relacionada con Niubiz, no con testimonios).
- **Acción:** mantener bloqueado el push. No modificar la visibilidad del repositorio (requiere rol admin; el token actual no puede). Esperar aprobación institucional antes de publicar.

---

## 3. Procedimiento de publicación QA

1. **PR:** `feat/postulacion-testimonios-qa` → `origin/qa/stable` (1 commit, sin arrastrar los 17 commits de master).
2. **CI en PR:** `security.yml` corre en todo PR (`verify` + `docker-artifact`).
3. **Despliegue QA:** `qa-deploy.yml` es `workflow_dispatch` (input `confirm_deploy`), sin `ref` fijo (checkout del ref seleccionado). Compatible con `feat/postulacion-testimonios-qa` o con `qa/stable` tras el merge.
   - Comando: `gh workflow run qa-deploy.yml -f confirm_deploy=true --ref <ref>`
   - URL QA: `https://afiliaciones-qa.iimp.org.pe/postulacion`
4. **Validación QA:** 12 comentarios, 11 fotos, avatar provisional de Nicole, carrusel navegable, etiquetas ACTIVO/ESTUDIANTE, móvil+escritorio, sin 404 ni errores de consola.

---

## 4. Procedimiento de publicación PROD (mecanismo real confirmado)

`prod-deploy.yml` existe **solo en `master`** (no en ramas de integración). Es `workflow_dispatch` con dos inputs booleanos: `build_publish` y `deploy`.

### 4.1 Flujo real

1. Mergear el cambio a `master` (PR, por ejemplo `feat/postulacion-testimonios-qa` → `master`, merge de 3 vías limpio; o la rama master-based `feat/postulacion-testimonios-asociados` → `master`).
2. Actualizar en `master` el `AUTHORIZED_COMMIT_SHA` (y el `IMAGE_TAG` del job `deploy-prod`) al nuevo SHA de `master` que contiene testimonios, mediante un commit `ci(prod): autorizar despliegue del commit <sha>`.
   - `env.AUTHORIZED_COMMIT_SHA` (nivel workflow) y `env.AUTHORIZED_COMMIT_SHA` + `env.IMAGE_TAG` (job `deploy-prod`).
3. **Publicación ECR:** disparar `prod-deploy.yml` con `build_publish=true` → construye `prod-<sha>` y lo publica en ECR `afiliaciones-prod-app` (verifica digest).
4. **Aprobación entorno PROD:** `environment: prod` con required reviewers.
5. **Despliegue:** disparar `prod-deploy.yml` con `deploy=true` → verifica imagen publicada → `terraform plan` acotado a `app_image_tag` (rechaza destroy/replace) → `terraform apply` → blue/green (ASG `max→2`, `MinHealthyPercentage:100`) → health `live`+`ready`.
   - URL PROD: `https://afiliaciones.iimp.org.pe`
6. **Rollback:** re-apuntar `app_image_tag` al tag anterior + `start-instance-refresh` (idempotente).

### 4.2 Sin cambios de infraestructura

- El cambio de testimonios **no** requiere migraciones ni toca `schema.prisma`/terraform.
- No modificar `prod-deploy.yml` ni la visibilidad del repo hasta que se autorice.

---

## 5. Limpieza posterior (POSTERGADA)

Ejecutar **solo** después de completar merges y verificar ambos despliegues:

- Eliminar remoto: `git push origin --delete feat/postulacion-testimonios-asociados feat/postulacion-testimonios-qa`
- Eliminar local: `git branch -D feat/postulacion-testimonios-asociados feat/postulacion-testimonios-qa` (y remover los worktrees).
- `git fetch --prune`.
- Conservar siempre `master`, `qa/stable` y ramas permanentes. No usar `push --force` ni `reset --hard`.

---

## 6. Validaciones locales ejecutadas

- `npx tsc --noEmit` → sin errores.
- `npx eslint app/postulacion/page.tsx --quiet` → sin errores.
- `npm run build` → exitoso (`/postulacion` prerenderizado).
- 12 testimonios presentes; 11 rutas de foto resuelven a archivos existentes; Nicole usa avatar provisional.
