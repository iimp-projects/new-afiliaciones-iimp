# 00 — Auditoría técnica (FASE 00)

| Campo | Valor |
|---|---|
| Fecha | 2026-12-10 |
| Entorno destino | LOCAL PostgreSQL `localhost:5432/local_bd_afiliaciones` |
| Alcance | Inventario de modelos, servicios, scripts, consumidores e infraestructura de migración existente |
| Resultado | Reutilización de `associate_quotas` y servicios existentes; no se requirieron cambios estructurales |

## 1. Modelo de datos verificado (no inventado)

DB LOCAL confirmada por `DATABASE_URL`: `postgresql://localhost:5432/local_bd_afiliaciones`.

| Dominio | Modelo Prisma | Tabla | Notas |
|---|---|---|---|
| Personas | `Person` | `persons` | PK `id`; `@@unique(documentType, documentNumber)`; `associateCode` único |
| Códigos institucionales SIE | `SieAssociateRecord` | `sie_associate_records` | `externalCode` (SocCod, preserva ceros), `organizationCode`, `personId`, `linkStatus`, `vigente`, `origin` |
| Vínculo persona SIE | `SiePersonLink` | `sie_person_links` | `personId` único, `epeCod` único |
| Espejo de cuotas | `AssociateQuota` | `associate_quotas` | PK `id`; `sourceKey` único; `legacyKey` único; campos financieros v2 |
| Pagos | `Payment` | `payments` | 1,529 filas; sin FK a cuotas |
| Vouchers | `AssociateVoucherRequest` | `associate_voucher_requests` | 0 filas |
| Cobertura | `ManualPaymentCoverage` | `manual_payment_coverage` | 0 filas |
| Reservas | `FinancialObligationReservation` | `financial_obligation_reservations` | |
| Auditoría | `AuditLog` | `sys_audit_logs` | |
| Tarifas | `QuotaTariff*` | `quota_tariffs*` | |

`associate_quotas` (45 columnas físicas en snake_case) ya incluye exactamente los campos necesarios
para el contrato V2: `org_code`, `soc_cod`, `soc_pag_ite`, `quota_type`, `original_amount`,
`original_currency`, `currency_normalized`, `paid_amount`, `balance_amount`, `financial_status`,
`document_type_code`, `document_date`, `legacy_key`, `contract_version`, `service_references`,
`financial_data_quality`, `financial_enriched_at`.

Montos: `amount DECIMAL(12,2)`; `original_amount/paid_amount/balance_amount DECIMAL(12,4)` (4 decimales).
Estados: `QuotaFinancialState` = `PAGADA|PARCIAL|PENDIENTE|EXONERADA|ANULADA|DESCONOCIDA`.

## 2. Estado de migraciones

`_prisma_migrations` confirma aplicadas, entre otras: `20261203170000_add_quota_financial_v2`,
`20261207150000_add_manual_voucher_requests`, `20261209100000_add_sie_vigente_and_document_types`.
**No se requirió aplicar ninguna migración estructural para esta fase.**

## 3. Identidad institucional

- Clave primaria real de obligación: `(OrgCod, SocCod, SocPagIte)`.
- Identidad técnica de origen usada: `SIE|orgCod|socCod|socPagIte` (= `legacyKey` existente).
- `SieAssociateRecord.externalCode` conserva ceros (texto) y permite múltiples códigos por persona.
- Línea base LOCAL: 90,027 cuotas; 81,871 con identidad SIE; 353 personas multi-código; 6 registros SIE sin persona.

## 4. Servicios y scripts reutilizables

| Componente | Uso en esta migración |
|---|---|
| `QuotaIdentityResolver` | `sha256` de documento y formato `legacyKey`/`sourceKey` |
| `AssociateQuota` / `PrismaQuotaRepository.applyFinancialPlan` | Semántica de enriquecimiento e idempotencia (referencia) |
| `PostgresQuotaSyncLock` | Lock distribuido (`pg_try_advisory_lock`) usado en APPLY |
| `assertExecutionTarget` / guardas inline | Verificación de destino LOCAL |
| `scripts/sie-associate-full-migration-v2-04-backup.ts` | Convención de manifiesto de backup |
| Convención `reports/<slug>/` | Evidencia y manifiestos |

## 5. Brecha encontrada (staging)

No existe una tabla de staging dedicada. Se reutilizó la convención persistente del proyecto:
artefactos JSONL/JSON bajo `.tmp/sie-quotas-bulk-v2/` (directorio **ignorado por Git**), preservando la
respuesta original completa. Evidencia agregada sanitizada en `reports/sie-quotas-bulk-migration-v2/`.

## 6. Consumidores de información financiera identificados

Directorio de asociados, Portal del asociado, Pagos (Niubiz/manual), Coberturas, Carnet virtual,
Google/Apple Wallet y reportes administrativos leen `associate_quotas` vía repositorios/servicios.
No se modificó ninguno de estos consumidores. Ver `09-FUNCTIONAL-VALIDATION.md`.

## 7. Conclusión de FASE 00

El modelo y la infraestructura existentes soportan el contrato V2 sin cambios destructivos. La migración
se implementó como pipeline nuevo (`scripts/sie-quotas-bulk-v2-*`) reutilizando identidad, lock y guardas.
