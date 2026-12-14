# 12 — Dictamen final (SIE-QUOTAS-BULK-MIGRATION-V2)

| Campo | Valor |
|---|---|
| Fecha | 2026-12-10 |
| Entorno ejecutado | LOCAL `local_bd_afiliaciones` (PostgreSQL) |
| Fuente | API institucional V2 de PRODUCCIÓN (solo lectura) |
| Extracción | `0c6819b6-45c5-4424-b4dd-07ede4a4defd` |
| Dictamen | **`SIE-QUOTAS-BULK-V2-LOCAL-VALIDATED`** |

## 1. Informe obligatorio (valores reales)

| Indicador | Resultado |
|---|---|
| Total de páginas extraídas | 94 por extracción (2 extracciones completas) |
| Total de obligaciones SIE | **93,844** |
| Claves únicas | **93,844** (0 duplicadas) |
| Códigos institucionales | **11,610** |
| Personas vinculadas | **11,275** |
| Obligaciones existentes antes | **90,027** |
| Coincidencias | **93,254** (`MATCH` post-APPLY) |
| Nuevas obligaciones insertadas | **3,398** |
| Obligaciones actualizadas | **81,377** |
| Identidades enriquecidas | **81,377** (filas pasaron a `contract_version='v2'`; +92,864) |
| Atribuciones reparadas | **8,104** |
| Identificadores reutilizados | **102** (preservados, no sobrescritos) |
| Obligaciones sin asociado | **358** |
| Conflictos financieros | **17** (5 protegidos sin aplicar + 12 aplicados con alerta `BALANCE_INCONSISTENT`) |
| Excepciones preservadas | **578 sin aplicar** (+12 aplicadas marcadas = 590 en revisión) |
| Obligaciones existentes después | **93,425** |
| Duplicados nuevos | **0** |
| Diferencias económicas inexplicadas | **0** |
| Escrituras en segundo APPLY | **0** |
| Pagos locales alterados indebidamente | **0** |

## 2. Totales económicos BEFORE / AFTER por moneda

| Moneda | BEFORE (`amount` v1) | AFTER (`amount` v1) |
|---|---:|---:|
| PEN | 6,681,981.50 | 6,887,939.00 |
| USD | 952,956.36 | 1,043,116.36 |

Campos financieros v2 (4 decimales) AFTER:

| Moneda | Original | Abonado | Saldo |
|---|---:|---:|---:|
| PEN | 6,857,744.0000 | 4,076,610.5000 | 2,106,935.0000 |
| USD | 1,043,116.3600 | 804,276.3600 | 238,840.0000 |

Por tipo de obligación (AFTER, `original_amount`): `C` S/6,311,799.00 (66,268) + US$1,015,115.18 (21,593);
`I` S/545,945.00 (4,629) + US$27,461.18 (561); `5` S/0.00 (212); `R` US$540.00 (3).

Conciliación: origen = aplicado + excepciones, exacta en PEN y USD. Diferencia no explicada = 0.

## 3. Justificación del dictamen

Se cumplió y evidenció:

- Extracción del universo completo (94 páginas, `hayMas=false`, cursor null), sin duplicados ni pérdida.
- Contrato V2 validado contra la API viva y los DTO del SIE.
- Identidad de origen preservada (`SIE|org|socCod|socPagIte`), multi-código respetado; 0 personas duplicadas;
  códigos vigentes intactos.
- 100% de los 93,844 registros contabilizados como aplicado, coincidente o excepción preservada.
- Importes con 4 decimales, PEN y USD separados, NULL preservado, centinelas 1753 a null funcional.
- 0 borrados; pagos (1,529 / S/385,250.00), vouchers y coberturas intactos.
- Conciliación económica interna exacta (0 diferencias inexplicadas).
- Idempotencia probada con segunda ejecución real: **0 escrituras**.
- Typecheck (exit 0), lint (0 errores) y **244/244** pruebas de cuotas.

Se emite `LOCAL-VALIDATED` (validación local completa e idempotente). **No se emite `READY-FOR-QA`.**

## 4. Bloqueos declarados (impiden READY-FOR-QA)

1. **Conciliación institucional:** no se dispone de los totales oficiales del SIE para el mismo corte. La
   conciliación es interna y exacta, pero falta la validación institucional externa.
2. **Excepciones pendientes de decisión de negocio:** 358 sin asociado, 102 claves reutilizadas, 106 posibles
   duplicados multi-código, 7 registros con año inválido y 17 alertas financieras (ver `10-EXCEPTIONS-REPORT.md`).
3. **Contrato formal ausente:** el archivo `API-CUOTAS-MASIVA-INTEGRACION.md` no estaba disponible; el contrato
   se reconstruyó desde la API viva + DTOs y se validó campo a campo.
4. **Ventana de consulta:** 1 de 93,844 registros cambió (`referenciasServiciosContables`) entre extracciones;
   repetir extracción en el cutover institucional.

## 5. Siguiente acción requerida

1. Obtener y aprobar los totales institucionales del SIE del corte y las decisiones de las excepciones.
2. Repetir extracción + PREVIEW al momento del cutover y conciliar contra los totales oficiales.
3. Con esas aprobaciones, preparar el ensayo QA (runbook `11-QA-PROD-RUNBOOK.md`) y solicitar autorización de
   escritura en QA. **No** ejecutar escrituras en QA/PROD ni desactivar integraciones previas del SIE sin
   autorización explícita.

## 6. Anexo de seguridad

Se detectó una credencial en texto plano en `/.env.prod` (archivo ignorado por Git mediante `.env*`). Se
recomienda rotarla y moverla a un gestor de secretos. No se imprimieron secretos ni tokens en esta ejecución.
