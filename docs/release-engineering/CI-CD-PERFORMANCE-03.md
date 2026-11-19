# AFILIACIONES IIMP — CI-CD-PERFORMANCE-03

**Referencia:** `DEV-WORKFLOW-OPT-01.md` §8
**Fecha:** 2026-10-26
**Rama:** `perf/ci-cd-registry-cache` (NO-GO)
**Resultado:** la caché por registry con tag fijo **falla** por inmutabilidad de tags de ECR.

---

## 1. Contexto

CI-CD-PERFORMANCE-02 declaró **NO-GO** para el PR #30 (`type=gha,mode=max`): caché por-ref + exportación fría de ~2.5 GB (572 s) = regresión. Esta tarea evaluó la alternativa `type=registry` (caché en ECR), que teóricamente evita el aislamiento por-rama.

## 2. Verificación de prerrequisitos (paso 4) — realizada con AWS

| Verificación | Resultado |
|---|---|
| Repos ECR | `afiliaciones-qa-app` y `afiliaciones-prod-app` (registry `564914947461.dkr.ecr.us-east-2.amazonaws.com`) |
| Permisos IAM de CI | `afiliaciones-qa-github-actions-deploy` y `afiliaciones-prod-github-actions-publish` ya tienen `ecr:PutImage`/`BatchGetImage`/`UploadLayerPart` sobre su repo (sin restricción de tag) → **la caché por registry es viable sin cambios de IAM** |
| Lifecycle ECR | Existen políticas (expiran untagged; retienen últimas 10) → la caché se auto-limpia |
| **Tag mutability** | **`imageTagMutability = IMMUTABLE`** en ambos repos → **bloquea el tag fijo de caché** |

## 3. Medición real (implementado en `perf/ci-cd-registry-cache`, commit `88eac1c`)

Se sustituyó `type=gha,scope=qa-web-image` por `type=registry,ref=.../afiliaciones-qa-app:buildcache` en `qa-deploy.yml` (y análogo en `prod-deploy.yml`).

| Ejecución | Build Docker | Resultado |
|---|---|---|
| Línea base (gha, CI docker-artifact) | 150 s | — |
| Línea base (gha, QA cold) | 264 s | — |
| **Registry cold (QA, run 40385851856)** | **237 s** | success (escribe `buildcache`) |
| **Registry warm (QA, run 40387758046)** | **246 s** | **FAIL**: `The image tag 'buildcache' already exists ... cannot be overwritten because the tag is immutable` |

## 4. Hallazgos

1. **La caché por registry con tag fijo falla por inmutabilidad de tags.** La 1ª ejecución exporta `buildcache`; la 2ª no puede sobreescribir el tag y el build falla. El error es determinista y reproducible.

2. **Sin ganancia en caliente.** Incluso en la 2ª ejecución (que importó el manifiesto de caché), el build duró 246 s ≈ cold 237 s. La importación de `mode=max` no reutilizó las capas costosas (`npm ci` + Chromium + `next build`) de forma efectiva.

3. **La inmutabilidad de tags es correcta como control de seguridad** (imágenes inmutables por SHA). Deshabilitarla para permitir la caché sería un downgrade de seguridad → **no aceptable**.

## 5. Comparativa final de estrategias

| Estrategia | Cold | Warm | Bloqueo | Veredicto |
|---|---|---|---|---|
| Sin caché (baseline) | 115–150 s | 115–150 s | — | referencia |
| `type=gha,mode=max` (PR #30) | 572 s | 25 s (solo mismo ref) | por-ref + export 2.5 GB | **NO-GO** |
| `type=registry,mode=max` (tag fijo) | 237 s | 246 s + **FAIL** | tag immutable ECR | **NO-GO** |

## 6. Recomendación GO/NO-GO

**NO-GO** para `type=registry` con tag fijo (y se mantiene el NO-GO del PR #30).

### Camino recomendado (único compatible con tags inmutables)
**Imagen base de dependencias versionada por hash del lockfile:**
1. Publicar una imagen `deps-<sha256(package-lock.json)>` en ECR (tag único → compatible con `IMMUTABLE`).
2. En el Dockerfile, `FROM .../deps-<hash>` en la etapa `deps` en lugar de `RUN npm ci` (o `--mount`/`ARG` para seleccionar la base).
3. Reconstruir la imagen base **solo cuando cambie `package-lock.json`** (por hash); el build habitual se salta `npm ci` + descarga de Chromium (~el coste real de 115–264 s).

Ventajas: sin exportación fría de 2.5 GB, sin regresión en cold, sin tocar inmutabilidad de tags, reutilizable entre ramas.
Requisito pendiente: crear la imagen base y su pipeline (aprobación de infraestructura/CI).

## 7. Tiempos (separación humano/técnico)
- Técnico: registry cold 237 s / warm 246 s (fallo). Baseline sin caché 115–150 s.
- Aprobaciones humanas `environment: prod`: **excluidas** (no forman parte del tiempo técnico).

## 8. Estado / limpieza
- PR #30 (`perf/ci-cd-build-cache`): **sin merge** (NO-GO).
- Rama `perf/ci-cd-registry-cache`: **NO-GO**; no se integró.
- QA **no afectada**: el run fallido abortó antes del paso SSM (QA sigue en 200 y con la imagen anterior).
- Artefacto de prueba: tag ECR `afiliaciones-qa-app:buildcache` (~2.5 GB) quedó creado por la 1ª ejecución; recomiendo su borrado (`aws ecr batch-delete-image`). No lo eliminé por prudencia (mutación de infraestructura sin autorización explícita).

```text
CI_CD_PERF_03_STATUS        = NO-GO (registry cache)
ROOT_CAUSE                  = ECR imageTagMutability=IMMUTABLE + sin ganancia warm
IAM_VERIFIED                = YES (sin cambios requeridos)
LIFECYCLE_VERIFIED          = YES
RECOMMENDED_NEXT            = imagen base deps-<lockfile-hash> (aprobación requerida)
PROD_MODIFIED               = NO
```
