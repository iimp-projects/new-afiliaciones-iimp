# AFILIACIONES IIMP — CI-CD-PERFORMANCE-01

**Referencia:** `DEV-WORKFLOW-OPT-01.md` §8 (optimización de CI/CD como tarea separada)
**Fecha:** 2026-10-26
**Rama:** `perf/ci-cd-build-cache` (PR #30 → master, sin mergear)
**Estado:** diagnóstico + optimización de caché implementada y medida. PROD no desplegado.

---

## 1. FASE 01 — Medición antes de modificar

### 1.1 Tiempos reales por etapa (ejecuciones representativas)

| Etapa | QA deploy `40368506002` | PROD build `40370457507` | PROD deploy `40375029744` | CI `40368500263` |
|---|---|---|---|---|
| `npm ci` (host) | 21 s | 15 s | — | 15 s |
| Prisma generate | 2 s | — | — | — |
| Typecheck + lint + test | 71 s | 49 s | — | 51 s |
| Next.js build (host) | 46 s | 32 s | — | 32 s |
| **Docker build/push (BuildKit)** | **264 s** | **115 s** | — | **150 s** |
| Push ECR / verificar digest | 5 s | 5 s | — | — |
| SSM deploy (QA) | 48 s | — | — | — |
| Terraform plan/apply (PROD) | — | — | ~28 s | — |
| **Instance refresh blue/green (PROD)** | — | — | **352 s** | — |
| Health checks | — | — | — | 5 s |

Tiempo total de pipeline (técnico, sin aprobaciones humanas):
- QA deploy: ~8m44s (dominado por Docker build 264s).
- PROD build+publish: ~3m30s de ejecución (más el tiempo de espera de aprobación `environment: prod`, que es humano y no técnico).
- PROD deploy: ~6m39s (dominado por instance refresh 352s).
- CI (PR): verify ~2m44s + docker-artifact ~3m (build 150s).

> Las aprobaciones humanas del entorno `prod` se midieron por separado y **no** forman parte del tiempo técnico (la espera de aprobación añadió ~30 min al run 40370457507, pero es un control de seguridad, no un coste de ejecución).

### 1.2 Tres cuellos de botella principales (con evidencia)

1. **Build de imagen Docker (BuildKit): 115–264 s por pipeline.** Es el coste técnico dominante y se repite en cada flujo (CI, QA, PROD). Evidencia: 264s en QA, 150s en CI docker-artifact, 115s en PROD. Causa raíz: `npm ci` + descarga de Chromium (Puppeteer) + `next build` se ejecutan dentro de la imagen sin caché efectiva (prod-deploy.yml y security.yml no declaraban `cache-from/to`).

2. **Instance refresh blue/green de PROD: 352 s.** Reemplazo rodante del ASG (`min healthy 100%` + warmup 60s + provisión EC2 + health). Es coste de infraestructura AWS, no de CI; reducirlo tocaría configuración de infra PROD (fuera de alcance de esta optimización).

3. **Builds redundantes del mismo artefacto.** El build de Next.js se ejecuta dos veces por pipeline: una vez en el host (gates: `npm run build`) y otra dentro del Dockerfile (`next build`), y además se repite entre jobs (verify/docker-artifact/qa/prod) sin reutilizar artefactos. Evidencia: 32–46s en host + 115–264s en Docker por cada flujo.

---

## 2. FASE 02 — Optimización inmediata implementada

### 2.1 Lo que ya estaba bien (sin cambios)
- **Dockerfile multistage** (`deps → builder → runner`, con `output: standalone`) — ya correcto.
- **`.dockerignore`** exhaustivo (excluye `node_modules`, `.next`, `docs`, `infra`, `.env`, etc.) — ya correcto.
- **Caché npm en host** (`actions/setup-node` con `cache: npm` en los tres workflows) — ya presente.
- **Caché BuildKit en QA** (`qa-deploy.yml` ya tenía `cache-from/to: type=gha,scope=qa-web-image`).

### 2.2 Cambios aplicados (rama `perf/ci-cd-build-cache`, commit `060dace`)

| Archivo | Cambio |
|---|---|
| `.github/workflows/prod-deploy.yml` | Añadir `cache-from/to: type=gha,scope=prod-web-image` al build Docker (antes sin caché). |
| `.github/workflows/security.yml` | `docker-artifact`: sustituir `docker build` por `docker/build-push-action@v6` + `setup-buildx` (`driver: docker`) + `cache-from/to: type=gha,scope=ci-web-image`. |

No se redujo ningún gate de seguridad ni se omitió ninguna prueba.

---

## 3. FASE 04 — Medición antes/después

| Métrica (docker-artifact, security.yml) | Antes | Después (1ª ejecución, caché frío) | Después (2ª ejecución, caché caliente) |
|---|---|---|---|
| `Build production image` | **150 s** | 572 s | **25 s** |

**Interpretación:**
- El **build en caliente pasa de 150s a 25s (−83%)**, reutilizando las capas `npm ci` + Chromium + `apt-get`.
- La **primera ejecución con caché frío (572s) es más lenta** que sin caché: `cache-to: type=gha,mode=max` exporta todas las capas intermedias (incluye Chromium ~300MB y node_modules), con un sobrecoste de exportación de ~400s.
- Conclusión: la caché compensa a partir de la **segunda ejecución**; en un repositorio con despliegues frecuentes el ahorro acumulado es grande (150s → 25s por run).

### Verificación de que nada se rompió
- CI de PR #30 (`security.yml`): `verify` PASS (2m44s) y `docker-artifact` PASS.
- El smoke del contenedor (`fail-fast`, `/api/health/live`, HEALTHCHECK) siguió pasando con la imagen construida por `build-push-action` + `load: true`.
- `SECURITY_RUNTIME_GATE` no se alteró (sigue bloqueante y sin cambios).

### Riesgo del cambio
- `load: true` exige el driver `docker` de Buildx (por eso se fijó `driver: docker` en `setup-buildx`); usar el driver `docker-container` habría roto el smoke test local.
- El sobrecoste de exportación con `mode=max` es el precio de poder cachear la capa de dependencias/Chromium. Si se quisiera evitar, habría que evaluar `mode=min` (no cachea `deps`/`builder`) o una imagen base con Chromium preinstalada.

---

## 4. FASE 03 — Optimización arquitectónica (propuesta, NO implementada)

### Problema
Fotografías, testimonios y contenido dinámico están **versionados en el repo** (`public/images/testimonios/*.jpeg`) y, por tanto, **horneados en la imagen Docker**. Cada cambio de contenido exige recompilar y redesplegar la aplicación completa (build de imagen + instance refresh), pese a ser un cambio de contenido, no de código.

### Propuesta (requiere aprobación específica; no ejecutada)
1. **Almacenamiento institucional (S3 + CloudFront/CDN):** servir las fotografías y assets de contenido desde un bucket S3 con distribución CDN, referenciados por URL pública (`https://cdn.iimp.org.pe/testimonios/...jpeg`).
2. **Fuente de datos administrable:** un manifiesto de testimonios (JSON) en S3 o en una tabla de base de datos, consumido en runtime por `/postulacion`, de modo que añadir/editar un testimonio o su foto no requiera recompilar.
3. **Caché y validación:** cabeceras de caché (`Cache-Control`), nombres inmutables (hash/digest), y carga con fallback a avatar institucional si la URL no responde.

### Ventajas
- Cambios de contenido sin build ni despliegue (se publican en S3).
- Imagen Docker más ligera (sin las fotos embebidas) → build más rápido y menor tamaño de artefacto.
- Separa la autorización de publicación web (S3/CDN) de la de GitHub (se deja de versionar PII en repo público).

### Bloqueos
- Requiere crear bucket/CloudFront/IAM y definir la fuente de datos → **necesita aprobación de infraestructura** (fuera del alcance de esta tarea, según restricciones).

---

## 5. Riesgos y mejoras pendientes

| Riesgo | Nota |
|---|---|
| Sobrecoste exportación caché (1ª run) | Esperado; compensa en runs subsiguientes. |
| `driver: docker` obligatorio para `load` | Documentado; no usar `docker-container` en docker-artifact. |
| Instance refresh 352s (PROD) | Infraestructura; no optimizable sin autorización de PROD. |
| Builds redundantes host+Docker | Mejora pendiente: reutilizar el `.next/standalone` del host en el Dockerfile (evitar doble `next build`) o promocionar la imagen QA→PROD por digest (ya propuesto en `RELEASE-ARCH-03` §3.2). |

### Mejoras pendientes (no aplicadas aquí)
1. Promoción QA→PROD por digest (no reconstruir en PROD).
2. Reutilizar artefacto `.next` entre jobs (evitar doble build).
3. Reducir/eliminar sobrecoste `mode=max` (imagen base con Chromium precacheada).
4. FASE 03 (S3/CDN) una vez aprobada la infraestructura.

---

## Resultado

```text
CI_CD_PERF_01_STATUS        = PASS (diagnóstico y cambios aplicados)
MEASURED                    = YES
DOCKER_CACHE_ADDED          = prod-deploy.yml + security.yml
BEFORE_DOCKER_BUILD         = 150s
AFTER_DOCKER_BUILD_WARM     = 25s  (-83%, mismo ref)
SECURITY_GATE_PRESERVED     = YES
QA_DEPLOY_UNCHANGED         = YES (ya tenía caché)
PROD_DEPLOYED               = NO (fuera de alcance; requiere autorización)
BRANCH                      = perf/ci-cd-build-cache (PR #30)
```

---

## 6. Veredicto final (CI-CD-PERFORMANCE-02) — GO/NO-GO

### Hallazgos de la revisión profunda

1. **PR #30 solo modifica los 2 workflows previstos** (verificado vía API: `prod-deploy.yml` + `security.yml`, 15 insertions / 1 deletion). `mergeStateStatus = CLEAN`.

2. **Sobrecoste de exportación `mode=max`:** la primera ejecución (caché fría) exporta **~2.5 GB de capas** a la caché de GitHub. Evidencia (claves `buildkit-blob-1-sha256:*`, ref `refs/pull/30/merge`):
   - 916 MB (capa de `node_modules` + Chromium), 305 MB, 300 MB, 278 MB, 60 MB, 52 MB, 49 MB, 44 MB, 43 MB…
   - Esto explica los **572 s** de la 1ª ejecución (≈150 s de build + ≈400 s de exportación).

3. **La caché `type=gha` es por-ref (por rama), no compartida entre ramas.** Confirmado en la API de cachés: `ci-web-image` → `refs/pull/30/merge`; `qa-web-image` → `refs/heads/feat/postulacion-testimonios-master`. Por tanto, cada rama/PR paga su propio coste frío.

4. **El build en caliente (25 s) solo es reutilizable en el mismo ref** (misma rama) dentro de la ventana de retención (7 días sin acceso). No se transfiere a `master` tras el merge.

### Consecuencia por flujo

| Flujo | Antes | Después (típico) | Veredicto |
|---|---|---|---|
| `security.yml` docker-artifact (PR, refs únicos por PR) | 150 s | **572 s** (1 push) → 25 s solo con varios pushes al mismo PR | **REGRESIÓN** (la mayoría de PRs son 1–2 pushes) |
| `prod-deploy.yml` build (master, infrecuente) | 115 s | 572 s frío (si >7 días entre releases) → 25 s solo si <7 días | **REGRESIÓN** en uso real (releases espaciados) |

### Recomendación: **NO-GO** para mergear PR #30 tal cual

Motivo: el `type=gha,mode=max` produce una **regresión neta** en el caso de uso real de este repositorio:
- Caché por-ref → no hay reutilización entre ramas.
- Exportación fría de ~2.5 GB → 572 s (vs 150 s/115 s sin caché).
- Consume ~2.5 GB del límite de 10 GB de caché de GitHub **por ref**.

### Dirección recomendada (mejora pendiente, requiere aprobación)

1. **Caché por registry (`type=registry`)** apuntando a una imagen de caché en ECR: compartida entre ramas y runs, sin consumir el límite de GitHub Cache.
2. **Imagen base de dependencias** (publicar una imagen `deps-<hash-lockfile>` en ECR con `npm ci` + Chromium ya instalados) y `FROM` en el Dockerfile: elimina el `npm ci`/descarga de Chromium en cada build, el mayor coste real.
3. Evitar `mode=max` con capas >900 MB en caché de GitHub; reservar esa caché para capas pequeñas.

Acción inmediata sobre PR #30: **no mergear**; cerrar o mantener abierto como referencia y sustituir por la alternativa de caché por registry/imagen base.

### Nota de tiempos (separación humano/técnico)
- Tiempo técnico medido: build Docker 150 s → 25 s (warm) / 572 s (cold export).
- Aprobaciones humanas del entorno `prod`: **no** forman parte del tiempo técnico (añadieron ~30 min de espera al run 40370457507, control de seguridad).
