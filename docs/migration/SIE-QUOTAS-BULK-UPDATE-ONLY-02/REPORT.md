# SIE-QUOTAS-BULK-UPDATE-ONLY-02 — Validación final por asociado

| Campo | Valor |
|---|---|
| Fecha | 2026-12-10 |
| Entorno | LOCAL `local_bd_afiliaciones` |
| Alcance | Solo cuotas `tipoLineaOriginal = C`; solo `associate_quotas` |
| Escrituras en esta fase | **0** (solo lectura / validación) |
| Dictamen | **`SIE-QUOTAS-BULK-UPDATE-ONLY-02-LOCAL-VALIDATED`** |

Evidencia machine-readable: `reports/sie-quotas-bulk-migration-v2/update-only-02-audit.json`
(detalle real), `update-only-02-report.json` (resumen), `per-associate-reconciliation.json`.

## 1. Conciliación exacta (consultas reales)

Universo y partición de las **88,216** cuotas tipo C:

| Bucket | Cantidad | Ecuación |
|---|---:|---|
| Vinculadas por `legacyKey` (fila local existe) | 87,866 | |
| Vinculadas por identidad natural (posibles duplicados) | 4 | |
| Sin asociado (cuarentena) | 339 | |
| Error de origen (año inválido) | 7 | |
| **Total** | **88,216** | 87,866 + 4 + 339 + 7 = 88,216 ✔ |

- **Sin cambios (`MATCH`) = 87,849**.
- **Vinculadas al SIE = 87,870** = 87,866 + 4.
- **Diferencia de 21** = 87,870 − 87,849 = **17 conflictos financieros + 4 posibles duplicados**.
  Es decir, `87,849 MATCH + 17 conflictos + 4 duplicados = 87,870` vinculadas al SIE.
- **Excepciones = 367** = 339 sin asociado + 7 año inválido + 17 conflictos + 4 duplicados.

### Local `associate_quotas` (CUOTA)

- **87,918** cuotas CUOTA locales.
- **87,866** filas locales vinculadas a una obligación de origen.
- **52** exclusivamente locales.

> **Corrección 48 → 52.** Restar `87,918 − 87,870 = 48` mezcla unidades: 87,870 son
> *obligaciones de origen* vinculadas, pero las 4 duplicadas comparten fila local con su obligación
> “dueña”. Por eso las 87,870 obligaciones corresponden a **87,866 filas locales**, y
> `87,918 − 87,866 = **52** exclusivamente locales` (equivalente a `87,870 − 4 + 52 = 87,918`).

### Operaciones acumuladas (tipo C)

| Acción | Cantidad |
|---|---:|
| Actualizaciones (`ENRICH`) | 76,484 |
| Inserciones (`INSERT`) | 3,327 |
| Atribuciones reparadas (`SAFE_REATTRIBUTION`) | 7,664 |
| **Aplicadas** | **87,475** |
| `MATCH` previo | 387 |
| **Total clasificado** | **88,216** (= 76,484 + 3,327 + 7,664 + 387 + 339 + 7 + 5 + 3) |

Transición verificada: `87,849 MATCH = 387 + 87,475 − 12 (nuevas alertas) − 1 (reatribución omitida)`.
Partición final: `87,849 + 17 + 4 + 339 + 7 = 88,216`. **Cada obligación de origen queda contabilizada exactamente una vez.**

## 2. Tratamiento de excepciones

| Excepción | Cant. | Estado |
|---|---:|---|
| Sin asociado | 339 (40 códigos) | **Cuarentena**. 0 resolubles con relaciones existentes (`codigoPersona→sie_person_links`, `associateCode`). No se creó persona/usuario/código. |
| Posibles duplicados | 4 | Ya representadas bajo otro código de la **misma** persona. No se insertó duplicado. |
| Año inválido | 7 | Años 0 / 202 en origen. Preservados; no se inventó año/periodo. |
| Conflictos financieros | 17 | **5 protegidos** (`financial_enriched_at=null`, local pagado intacto, no aplicados) + **12 aplicados con alerta**. |

Los **12 aplicados con alerta** tienen `accounting_status = FACTURADO` y calidad `BALANCE_INCONSISTENT`
(origen `PENDIENTE` con saldo pero también documento/fecha de pago). El Portal calcula pendientes por
`accounting_status`, por lo que **no** se presentan como deuda exigible; no hubo doble cobro ni
degradación de una cuota local pagada (`protectedLocalPaidDowngraded = 0`).

## 3. Validación funcional por asociado (24 casos)

Se seleccionaron 24 asociados cubriendo: multi‑código, históricos, cuotas 2026/2027, actualizados,
con y sin pendientes, mixtos PEN/USD y con pagos locales. Para cada uno se comparó:
**(1)** respuesta original del SIE (staging), **(2)** `associate_quotas`, **(3)** servicio real del API
interno (`PrismaQuotaAdminRepository.listHistory`), **(4)** Directorio (mismo servicio del API
`/api/afiliaciones/quotas/history`), **(5)** Portal (`getAssociateDetail`).

| Resultado | Valor |
|---|---:|
| Asociados validados | 24 |
| `adminAll = dbC` (todas las cuotas, todos los códigos) | 24/24 |
| `adminDefault = dbC` (sin ocultar históricas) | 24/24 |
| Cuotas C marcadas ausentes (`isPresent=false`) | **0** |
| Portal `getAssociateDetail` OK | 24/24 |
| Casos multi‑código | 3 (2 códigos cada uno; historial consolidado) |
| `sieC = dbC` en los casos sin excepciones | 24/24 |

Ejemplos (personId, códigos, cuotas SIE/DB, rango años, monedas):
`38` (2, 17/17, 2011‑2027, S/), `68` (2, 29/29, 1997‑2027, S/|US$), `85` (2, 19/19, 1996‑2026, S/|US$),
`5698` (1, 73/73, 1950‑2022, US$|S/), `19` (1, 24/24, 2004‑2027, US$|S/). Detalle completo en
`update-only-02-audit.json`.

### Consultas y visibilidad

- `/api/afiliaciones/quotas/history` filtra por `personId` (no por el código vigente) e incluye todos los
  códigos del asociado; el filtro por defecto `isPresentInLastSuccessfulSync=true` **no oculta nada**
  porque las 87,918 cuotas CUOTA tienen `isPresent=true`.
- `/api/afiliaciones/quotas/associates/[personId]` (Portal) carga `person.quotas` sin filtro de código ni
  de ausencia → historial completo.
- Las rutas de lectura **no consultan el SIE**; se alimentan de `associate_quotas`.
- La sincronización SIE existente es idempotente por `sourceKey`/`legacyKey` y preserva el enriquecimiento
  v2 (0 duplicados; segunda ejecución 0 escrituras).

> Nota de alcance: la validación “visual” se realizó sobre el modelo de datos exacto que renderizan
> Directorio/Portal (servicios/repositorios reales). No se capturó render de navegador ni se modificó la
> interfaz; no se activaron pagos, correos, carnet ni wallet.

## 4. Integridad económica (solo cuotas de membresía)

Se excluyen `INSCRIPCION` y otros tipos (`I`, `R`, `5`) de los totales de cuotas.

| Moneda | Cuotas | Pagado | Pendiente | `amount` (v1) |
|---|---:|---:|---:|---:|
| PEN (incl. `S/` sin normalizar) | 66,325 | 3,627,945.50 | 2,106,735.00 | 6,320,349.00 |
| USD | 21,593 | 776,475.18 | 238,640.00 | 1,015,115.18 |
| **Total CUOTA** | **87,918** | | | |

Las 52 cuotas exclusivamente locales permanecen intactas. No se alteraron pagos (1,529 / S/385,250.00),
vouchers, coberturas, vigencias, carnets ni códigos.

## 5. Preparación para QA

- Pipeline reutilizado y listo; el extractor admite `--base-url=<https://.../api>` para apuntar a QA de
  forma autorizada (además de `--api=prod|pruebas`).
- **No** se ejecutó PREVIEW en QA: no hay endpoint QA accesible en este entorno (`localhost:8080/8081`
  cerrados) ni URL/credenciales QA autorizadas configuradas.
- Comandos previstos (sin escrituras hasta aprobación):

```bash
# 1) QA extraction (solo lectura)
npx tsx scripts/sie-quotas-bulk-v2-extract.ts --base-url="https://<QA>/servicio-eventos/api" --out=".tmp/sie-quotas-qa-c"
# 2) QA PREVIEW C-only (solo lectura)
npx tsx scripts/sie-quotas-bulk-v2-plan.ts --out=".tmp/sie-quotas-qa-c" --types=C
```

Requisitos pendientes para QA/PROD: URL y credenciales ASO autorizadas de QA; totales institucionales
oficiales del SIE del mismo corte; aprobación de ejecución; backup y ventana operativa. **No** se
despliega ni se escribe en QA/PROD en esta fase.

## 6. Resultado consolidado

| Indicador | Resultado |
|---|---:|
| Cuotas C en el SIE | 88,216 |
| Cuotas sin cambios (`MATCH`) | 87,849 |
| Vinculadas al SIE | 87,870 |
| Locales CUOTA | 87,918 |
| Exclusivamente locales (real) | 52 |
| Excepciones | 367 |
| Diferencia 21 explicada | 17 conflictos + 4 duplicados |
| Actualizaciones / inserciones / atribuciones (acumulado C) | 76,484 / 3,327 / 7,664 |
| Asociados validados | 24 (24/24 consistentes) |
| Duplicados nuevos | 0 |
| Usuarios modificados | 0 |
| Personas creadas | 0 |
| Códigos institucionales modificados | 0 |
| Pagos locales alterados | 0 |
| Escrituras en QA/PRODUCCIÓN | 0 |

## 7. Dictamen

**`SIE-QUOTAS-BULK-UPDATE-ONLY-02-LOCAL-VALIDATED`**

Cada asociado existente tiene sus cuotas C completas, actualizadas y visibles en Directorio y Portal
(todos sus códigos), con conciliación exacta y sin duplicados ni alteraciones de otros módulos. **No** se
declara conciliación institucional definitiva mientras no se disponga de los totales oficiales del SIE del
mismo corte. No se realizaron escrituras en QA ni PRODUCCIÓN.
