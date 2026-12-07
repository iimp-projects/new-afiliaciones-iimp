# Conciliación SIE (SQL Server) ↔ Afiliaciones (PostgreSQL)

| | |
|---|---|
| Fase | Diseño (no ejecutado contra producción) |
| Objetivo | Comparar cuotas por claves legacy y clasificar diferencias sin corregirlas |
| Restricción | Solo lectura; no corregir datos automáticamente |
| Regla | No sumar monedas distintas; no comparar fotos distintas como si fueran la misma |

## 1. Claves de comparación

### Clave primaria de conciliación (objetivo)

`(OrgCod, SocCod, SocPagIte)` — es la clave real de `AMSOC30`.

> **Precisión:** `SocPagTip` **no** forma parte de la PK real de `AMSOC30`; es un atributo que se compara (`I/C/R/5`). La clave de conciliación debe ser `(OrgCod, SocCod, SocPagIte)`. Incluir `SocPagTip` en la clave de comparación solo si se usa como atributo adicional, nunca como sustituto de `SocPagIte`.

> **Bloqueante actual:** Afiliaciones **no almacena** `SocCod` ni `SocPagIte` en `associate_quotas`. Guarda `institutionalCode`, `quotaNumber` (correlativo funcional C), `year`, `concept`, `sourceKey`. Por eso la conciliación exacta por `SocPagIte` **no se puede ejecutar todavía**; requiere la ampliación del contrato/modelo (`FINANCIAL-CONTRACT-PROPOSAL.md`).

### Clave provisional (estado actual)

`(provider, personIdentityHash, concept, year, quotaNumber)` = `sourceKey`, con `personIdentityHash = sha256(tipoDocumento|numeroDocumento)`.

> Limitación: no distingue reincorporaciones (dos `SocCod` de la misma persona) ni cuotas `R`/`5` (que el endpoint mapea a `INSCRIPCION`).

## 2. Campos a comparar

| Campo | SQL Server | PostgreSQL (objetivo) | Tolerancia |
|---|---|---|---|
| Organización | `OrgCod` | `org_code` | Exacta |
| Socio | `SocCod` | `soc_cod` | Exacta (trim) |
| Ítem | `SocPagIte` | `soc_pag_ite` | Exacta |
| Tipo de línea | `SocPagTip` | `quota_type` | Exacta (`I/C/R/5`) |
| Año | `SocPagAni` | `year` | Exacta |
| Período inicio | `SocPagFIMem` | `period_start` | Exacta (fecha; 1753 = null) |
| Período fin | `SocPagFFMem` | `period_end` | Exacta (fecha; 1753 = null) |
| Moneda | `MonCod` | `currency` | Exacta (`S/`/`US$`) |
| Importe original | `SocPagICu` | `original_amount` | 0,00 |
| Abonado | `SocPagACt` | `paid_amount` | 0,00 |
| Saldo | `SocPagSdo` | `balance_amount` | 0,00 |
| Documento tipo | `SocPagDTi` | `document_type_code` | Exacta |
| Documento serie | `SocPagDPv` | `document_serie` | Exacta |
| Documento número | `SocPagDNu` | `document_number` | Exacta |
| Documento fecha | `SocPagDFc` | `document_date` | Exacta |
| Estado contable | `SocPagDNu>0` / `ParRStaFac` | `accounting_status` | Derivada documentada |

**No comparar** sumas globales entre monedas. Comparar por `(moneda, año, estado)` y, si se suma, hacerlo por moneda.

## 3. Consultas de extracción (solo lectura)

### 3.1 SQL Server (SIE)

```sql
-- Foto de cuotas para conciliar. Solo lectura.
SELECT
  s.OrgCod, s.SocCod, q.SocPagIte, q.SocPagTip,
  q.SocPagAni, q.SocPagFIMem, q.SocPagFFMem,
  q.MonCod, q.SocPagICu, q.SocPagACt, q.SocPagSdo,
  q.SocPagDTi, q.SocPagDPv, q.SocPagDNu, q.SocPagDFc,
  s.SocEpeCod, s.SocStatus
FROM dbo.AMSOC10 s
JOIN dbo.AMSOC30 q ON q.OrgCod = s.OrgCod AND q.SocCod = s.SocCod
WHERE s.OrgCod = '001'
ORDER BY s.SocCod, q.SocPagIte;
```

### 3.2 PostgreSQL (Afiliaciones, estado actual)

```sql
-- Estado actual del espejo. Solo lectura.
SELECT
  aq.id, aq.source_key, aq.institutional_code, aq.person_id,
  aq.concept, aq.quota_number, aq.year, aq.currency,
  aq.amount, aq.accounting_status, aq.membership_type,
  aq.period_start, aq.period_end,
  aq.receipt_serie, aq.receipt_number, aq.paid_at,
  aq.is_present_in_last_successful_sync, aq.last_seen_at
FROM associate_quotas aq
ORDER BY aq.institutional_code, aq.year, aq.quota_number;
```

### 3.3 PostgreSQL (objetivo, cuando existan `soc_cod`/`soc_pag_ite`)

```sql
SELECT org_code, soc_cod, soc_pag_ite, quota_type,
       year, period_start, period_end, currency,
       original_amount, paid_amount, balance_amount,
       document_type_code, document_serie, document_number, document_date,
       accounting_status, financial_status
FROM associate_quotas
ORDER BY soc_cod, soc_pag_ite;
```

## 4. Regla de snapshot

Antes de comparar, registrar para cada fuente:

| Metadato | SQL Server | PostgreSQL |
|---|---|---|
| Fecha/hora de extracción | `SYSDATETIME()` en la consulta | `now()` en la consulta |
| Conteo total | `COUNT(*)` | `COUNT(*)` |
| Máximo de auditoría | `MAX(SocPagFIns)`, `MAX(SocPagFUpd)` | `MAX(updated_at)`, `MAX(last_seen_at)` |
| Última sync | — | `MAX(quota_sync_runs.finished_at)` |

**Regla:** si las fechas de corte difieren más de la ventana acordada (p. ej. 24 h) o si hay actividad entre extracciones, la diferencia se clasifica como `SNAPSHOT_DIFFERENCE` y **no** como pérdida/duplicación. Repetir con una foto estable (ventana sin escrituras o respaldo puntual).

## 5. Clasificación de diferencias

| Código | Definición | Acción |
|---|---|---|
| `MISSING_IN_SOURCE` | Existe en Afiliaciones y no en la foto SIE | Revisar snapshot; si persiste, posible cuota eliminada/legado. **No borrar.** |
| `MISSING_IN_TARGET` | Existe en SIE y no en Afiliaciones | Revisar sync/identidad; planificar backfill. **No crear cuota.** |
| `AMOUNT_MISMATCH` | `SocPagICu ≠ original_amount` | Reportar; no corregir. |
| `BALANCE_MISMATCH` | `SocPagSdo ≠ balance_amount` (o `ACt`) | Reportar; no corregir. |
| `PERIOD_MISMATCH` | `FIMem/FFMem` distintos (incluye nulos por endpoint que oculta pendientes) | Reportar; priorizar ampliación de contrato. |
| `DOCUMENT_MISMATCH` | Tipo/serie/número/fecha distintos | Reportar; no reemitir. |
| `IDENTITY_CONFLICT` | Misma persona con múltiples `SocCod`, o `sourceKey` colisiona | Revisar vínculo; decisión de código vigente. |
| `INVALID_LEGACY_DATA` | Moneda inválida, año fuera de rango, período inválido, saldo negativo | Reportar; no normalizar en silencio. |
| `SNAPSHOT_DIFFERENCE` | Diferencias explicadas por corte/actividad distinta | Repetir con foto estable. |

> **Regla de snapshot (no es comodín):** `SNAPSHOT_DIFFERENCE` solo se usa cuando la evidencia lo demuestra: `asOf` distinto, ventana de actividad, conteos/máximos de auditoría incompatibles o sync en curso. Si no hay evidencia, la diferencia debe clasificarse con su código específico (`MISSING_*`, `AMOUNT_MISMATCH`, `BALANCE_MISMATCH`, etc.). No usar `SNAPSHOT_DIFFERENCE` para explicar automáticamente toda discrepancia.

## 6. Reglas de identidad y reincorporación

1. Comparar primero por `OrgCod+SocCod+SocPagIte`.
2. Si un `SocCod` no existe en Afiliaciones, buscar por persona/documento y reportar `IDENTITY_CONFLICT`/`MISSING_IN_TARGET` según corresponda.
3. Para personas con varios `SocCod`, conciliar **cada código**; no colapsar en uno.
4. El `sourceKey` actual no incluye `SocCod`; si dos códigos comparten `concept+year+quotaNumber`, el espejo puede colisionar o perder uno. Reportar como `IDENTITY_CONFLICT` hasta corregir la clave.

## 7. Reporte de conciliación (estructura propuesta)

```json
{
  "generatedAt": "2026-12-03T00:00:00Z",
  "source": { "system": "SIE", "asOf": "...", "count": 0 },
  "target": { "system": "Afiliaciones", "asOf": "...", "count": 0 },
  "snapshotWindowHours": 24,
  "totals": {
    "matched": 0,
    "missingInSource": 0,
    "missingInTarget": 0,
    "amountMismatch": 0,
    "balanceMismatch": 0,
    "periodMismatch": 0,
    "documentMismatch": 0,
    "identityConflict": 0,
    "invalidLegacyData": 0,
    "snapshotDifference": 0
  },
  "byCurrency": [
    { "currency": "S/", "sourceAmount": "0.00", "targetAmount": "0.00", "diff": "0.00" },
    { "currency": "US$", "sourceAmount": "0.00", "targetAmount": "0.00", "diff": "0.00" }
  ],
  "samples": [
    { "code": "BALANCE_MISMATCH", "orgCod": "001", "socCod": "*****", "socPagIte": 0 }
  ]
}
```

- Enmascarar documento/código en muestras si se comparte fuera del equipo.
- No incluir PII innecesaria.

## 8. Reglas de no corrección

- La conciliación **reporta**, no corrige.
- No borrar cuotas “sobrantes”.
- No crear cuotas “faltantes”.
- No recalcular saldos.
- No reemitir documentos.
- Cualquier corrección requiere decisión de negocio, respaldo y autorización.

## 9. Criterios de aceptación

1. La foto declara `asOf` y conteos de ambas fuentes.
2. Las diferencias se clasifican con los códigos de §5.
3. No se suman monedas distintas.
4. Los reincorporados se concilian por cada `SocCod`.
5. Las diferencias por snapshot se separan de las reales.
6. El reporte es reproducible y de solo lectura.
7. No se modifica ningún registro.
