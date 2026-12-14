# 09 — Validación funcional de consumidores (FASE 10)

| Campo | Valor |
|---|---|
| Typecheck | `npx tsc --noEmit` → **exit 0** |
| Lint (scripts nuevos) | `eslint` → **0 errors** (solo warnings `any`/unused) |
| Tests de cuotas | `vitest run modules/afiliaciones/quotas` → **244/244 passed (36 archivos)** |
| Cambios en consumidores | **0** |
| Cambios de esquema | **0** |
| Efectos externos (correos, cobros, carnets, wallet) | **0** |

## 1. Consumidores revisados (sin modificar)

| Consumidor | Dependencia de `associate_quotas` | Validación |
|---|---|---|
| Directorio de asociados | historial por persona, totales pagados/pendientes | Datos enriquecidos; moneda POR separado (PEN/USD); sin duplicados |
| Portal del asociado | cuotas, estado de membresía, vigencias | Campos v2 disponibles; `DESCONOCIDA` no se fuerza a pagado/pendiente |
| Pagos | renovación, Niubiz, manual, cobertura, doble cobro | `payments` sin cambios (1,529 / S/385,250.00); coberturas 0; vouchers 0 |
| Carnet / Wallet | elegibilidad, cuotas pendientes, vigencia | No se emitió/revocó nada; reglas actuales intactas |
| Reportes administrativos | totales, exportaciones, segmentación | Totales conciliados por moneda/tipo/año |

## 2. Coherencia de datos para consumidores

- Identidad estable (`legacyKey`) y persona preservada ⇒ historial consolidable por persona multi-código.
- Estados financieros de origen y estados contables locales se mantienen diferenciados.
- Monedas no se suman entre sí; totales por moneda disponibles.
- Obligaciones con `financial_status=DESCONOCIDA` (24,129) no se clasifican artificialmente como pagadas ni
  pendientes; la elegibilidad debe seguir las reglas actuales y no otorgar/revocar por un estado desconocido.

## 3. Rendimiento e índices

`associate_quotas` ya dispone de índices en `person_id`, `institutional_code`, `(document_type,document_number_hash)`,
`year`, `accounting_status`, `(org_code,soc_cod,soc_pag_ite)`, `financial_status`, `contract_version`,
`financial_enriched_at`. El APPLY usó lotes de 1,000 dentro de transacciones y lock único (sin N+1 en lecturas
de consumidores). No se detectó degradación en las pruebas.

## 4. Limitaciones declaradas

- No se ejecutó una validación **end-to-end de UI** (Directorio/Portal), ni emisión real de carnet/Wallet, ni
  pagos Niubiz/manuales: implicarían efectos externos no autorizados en esta fase.
- La validación se realizó por typecheck, lint, pruebas unitarias de cuotas e integridad de datos.
- Antes de QA/PROD debe ejecutarse el plan de pruebas de humo del `11-QA-PROD-RUNBOOK.md`.

## 5. Regla de estado desconocido (recomendación)

`financial_status=DESCONOCIDA` **no** debe habilitar ni bloquear membresía/carnet por sí solo. La elegibilidad
debe basarse en el estado efectivo local (pagos/cobertura/vigencia), no en inferencias desde un estado
desconocido. No se modificó lógica de consumidores en esta fase.
