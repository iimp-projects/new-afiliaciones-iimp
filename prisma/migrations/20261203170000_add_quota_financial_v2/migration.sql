-- SIE-QUOTAS-FINANCIAL-02: contrato financiero v2 (aditivo)
-- No elimina columnas, registros ni tablas existentes.

CREATE TYPE "QuotaFinancialState" AS ENUM ('PAGADA', 'PARCIAL', 'PENDIENTE', 'EXONERADA', 'ANULADA', 'DESCONOCIDA');

ALTER TABLE "associate_quotas" ADD COLUMN     "balance_amount" DECIMAL(12,4),
ADD COLUMN     "contract_version" VARCHAR(10),
ADD COLUMN     "currency_normalized" VARCHAR(8),
ADD COLUMN     "document_date" DATE,
ADD COLUMN     "document_type_code" VARCHAR(2),
ADD COLUMN     "financial_data_quality" JSONB,
ADD COLUMN     "financial_enriched_at" TIMESTAMP(3),
ADD COLUMN     "financial_status" "QuotaFinancialState",
ADD COLUMN     "legacy_key" VARCHAR(160),
ADD COLUMN     "org_code" VARCHAR(7),
ADD COLUMN     "original_amount" DECIMAL(12,4),
ADD COLUMN     "original_currency" VARCHAR(8),
ADD COLUMN     "paid_amount" DECIMAL(12,4),
ADD COLUMN     "quota_type" VARCHAR(2),
ADD COLUMN     "service_references" JSONB,
ADD COLUMN     "soc_cod" VARCHAR(10),
ADD COLUMN     "soc_pag_ite" INTEGER;

CREATE TABLE "quota_financial_backfill_runs" (
    "id" SERIAL NOT NULL,
    "mode" VARCHAR(20) NOT NULL,
    "status" VARCHAR(20) NOT NULL DEFAULT 'RUNNING',
    "checkpoint" JSONB,
    "requested_by_user_id" INTEGER,
    "correlation_id" VARCHAR(100),
    "total_codes" INTEGER NOT NULL DEFAULT 0,
    "processed_codes" INTEGER NOT NULL DEFAULT 0,
    "quotas_found" INTEGER NOT NULL DEFAULT 0,
    "quotas_matched" INTEGER NOT NULL DEFAULT 0,
    "quotas_enriched" INTEGER NOT NULL DEFAULT 0,
    "quotas_inserted" INTEGER NOT NULL DEFAULT 0,
    "quotas_ambiguous" INTEGER NOT NULL DEFAULT 0,
    "quotas_missing_in_target" INTEGER NOT NULL DEFAULT 0,
    "quotas_missing_in_source" INTEGER NOT NULL DEFAULT 0,
    "issues" JSONB,
    "summary" JSONB,
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "quota_financial_backfill_runs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "quota_financial_backfill_runs_status_idx" ON "quota_financial_backfill_runs"("status");
CREATE INDEX "quota_financial_backfill_runs_started_at_idx" ON "quota_financial_backfill_runs"("started_at");
CREATE INDEX "quota_financial_backfill_runs_requested_by_user_id_idx" ON "quota_financial_backfill_runs"("requested_by_user_id");

CREATE UNIQUE INDEX "associate_quotas_legacy_key_key" ON "associate_quotas"("legacy_key");
CREATE INDEX "associate_quotas_org_code_soc_cod_soc_pag_ite_idx" ON "associate_quotas"("org_code", "soc_cod", "soc_pag_ite");
CREATE INDEX "associate_quotas_financial_status_idx" ON "associate_quotas"("financial_status");
CREATE INDEX "associate_quotas_contract_version_idx" ON "associate_quotas"("contract_version");
CREATE INDEX "associate_quotas_financial_enriched_at_idx" ON "associate_quotas"("financial_enriched_at");

ALTER TABLE "quota_financial_backfill_runs" ADD CONSTRAINT "quota_financial_backfill_runs_requested_by_user_id_fkey" FOREIGN KEY ("requested_by_user_id") REFERENCES "auth_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
