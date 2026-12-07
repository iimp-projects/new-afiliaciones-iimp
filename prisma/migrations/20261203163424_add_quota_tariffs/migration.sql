-- CreateEnum
CREATE TYPE "QuotaTariffCategory" AS ENUM ('ACTIVO', 'ESTUDIANTE', 'EG', 'OTHER');

-- CreateEnum
CREATE TYPE "QuotaTariffVariant" AS ENUM ('STANDARD', 'COLLABORATOR', 'STUDENT', 'OTHER');

-- CreateEnum
CREATE TYPE "QuotaTariffSource" AS ENUM ('SIE_ABTSO10', 'MANUAL', 'IMPORT');

-- CreateEnum
CREATE TYPE "QuotaTariffStatus" AS ENUM ('ACTIVE', 'RETIRED', 'INERT');

-- CreateEnum
CREATE TYPE "QuotaTariffImportStatus" AS ENUM ('PENDING', 'RUNNING', 'SUCCEEDED', 'PARTIAL', 'FAILED');

-- CreateEnum
CREATE TYPE "QuotaTariffIssueSeverity" AS ENUM ('INFO', 'WARNING', 'ERROR');

-- CreateTable
CREATE TABLE "quota_tariffs" (
    "id" SERIAL NOT NULL,
    "year" INTEGER NOT NULL,
    "membership_category" "QuotaTariffCategory" NOT NULL,
    "variant" "QuotaTariffVariant" NOT NULL,
    "amount" DECIMAL(12,4) NOT NULL,
    "currency" VARCHAR(8) NOT NULL,
    "source" "QuotaTariffSource" NOT NULL DEFAULT 'SIE_ABTSO10',
    "status" "QuotaTariffStatus" NOT NULL DEFAULT 'ACTIVE',
    "legacy_table" VARCHAR(30),
    "legacy_year" INTEGER,
    "legacy_column" VARCHAR(30),
    "legacy_currency" VARCHAR(8),
    "legacy_imported_at" TIMESTAMP(3),
    "created_by_user_id" INTEGER,
    "updated_by_user_id" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "quota_tariffs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "quota_tariff_revisions" (
    "id" SERIAL NOT NULL,
    "tariff_id" INTEGER NOT NULL,
    "previous_amount" DECIMAL(12,4),
    "new_amount" DECIMAL(12,4) NOT NULL,
    "previous_currency" VARCHAR(8),
    "new_currency" VARCHAR(8) NOT NULL,
    "previous_status" "QuotaTariffStatus",
    "new_status" "QuotaTariffStatus" NOT NULL,
    "reason" VARCHAR(250),
    "source" "QuotaTariffSource" NOT NULL,
    "changed_by_user_id" INTEGER,
    "correlation_id" VARCHAR(100),
    "payload_hash" VARCHAR(64),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "quota_tariff_revisions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "quota_tariff_import_runs" (
    "id" SERIAL NOT NULL,
    "source" "QuotaTariffSource" NOT NULL,
    "status" "QuotaTariffImportStatus" NOT NULL DEFAULT 'PENDING',
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMP(3),
    "rows_read" INTEGER NOT NULL DEFAULT 0,
    "rows_expected" INTEGER NOT NULL DEFAULT 0,
    "rows_inserted" INTEGER NOT NULL DEFAULT 0,
    "rows_updated" INTEGER NOT NULL DEFAULT 0,
    "rows_unchanged" INTEGER NOT NULL DEFAULT 0,
    "rows_skipped" INTEGER NOT NULL DEFAULT 0,
    "rows_failed" INTEGER NOT NULL DEFAULT 0,
    "summary" JSONB,
    "correlation_id" VARCHAR(100),
    "requested_by_user_id" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "quota_tariff_import_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "quota_tariff_import_issues" (
    "id" SERIAL NOT NULL,
    "run_id" INTEGER NOT NULL,
    "code" VARCHAR(60) NOT NULL,
    "severity" "QuotaTariffIssueSeverity" NOT NULL,
    "legacy_year" INTEGER,
    "legacy_column" VARCHAR(30),
    "message" VARCHAR(500) NOT NULL,
    "payload" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "quota_tariff_import_issues_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "quota_tariffs_year_idx" ON "quota_tariffs"("year");

-- CreateIndex
CREATE INDEX "quota_tariffs_membership_category_variant_idx" ON "quota_tariffs"("membership_category", "variant");

-- CreateIndex
CREATE INDEX "quota_tariffs_status_idx" ON "quota_tariffs"("status");

-- CreateIndex
CREATE INDEX "quota_tariffs_currency_idx" ON "quota_tariffs"("currency");

-- CreateIndex
CREATE UNIQUE INDEX "quota_tariffs_year_membership_category_variant_currency_key" ON "quota_tariffs"("year", "membership_category", "variant", "currency");

-- CreateIndex
CREATE INDEX "quota_tariff_revisions_tariff_id_created_at_idx" ON "quota_tariff_revisions"("tariff_id", "created_at");

-- CreateIndex
CREATE INDEX "quota_tariff_revisions_changed_by_user_id_idx" ON "quota_tariff_revisions"("changed_by_user_id");

-- CreateIndex
CREATE INDEX "quota_tariff_import_runs_status_idx" ON "quota_tariff_import_runs"("status");

-- CreateIndex
CREATE INDEX "quota_tariff_import_runs_started_at_idx" ON "quota_tariff_import_runs"("started_at");

-- CreateIndex
CREATE INDEX "quota_tariff_import_issues_run_id_code_idx" ON "quota_tariff_import_issues"("run_id", "code");

-- CreateIndex
CREATE INDEX "quota_tariff_import_issues_severity_idx" ON "quota_tariff_import_issues"("severity");

-- AddForeignKey
ALTER TABLE "quota_tariffs" ADD CONSTRAINT "quota_tariffs_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "auth_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quota_tariffs" ADD CONSTRAINT "quota_tariffs_updated_by_user_id_fkey" FOREIGN KEY ("updated_by_user_id") REFERENCES "auth_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quota_tariff_revisions" ADD CONSTRAINT "quota_tariff_revisions_tariff_id_fkey" FOREIGN KEY ("tariff_id") REFERENCES "quota_tariffs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quota_tariff_revisions" ADD CONSTRAINT "quota_tariff_revisions_changed_by_user_id_fkey" FOREIGN KEY ("changed_by_user_id") REFERENCES "auth_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quota_tariff_import_runs" ADD CONSTRAINT "quota_tariff_import_runs_requested_by_user_id_fkey" FOREIGN KEY ("requested_by_user_id") REFERENCES "auth_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quota_tariff_import_issues" ADD CONSTRAINT "quota_tariff_import_issues_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "quota_tariff_import_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;


