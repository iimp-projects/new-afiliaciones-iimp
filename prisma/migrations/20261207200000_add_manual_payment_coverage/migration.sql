-- SIE-MANUAL-FINANCIAL-COVERAGE-11 (aditivo y no destructivo)
-- Cobertura financiera local de obligaciones respaldadas por un pago manual
-- validado + voucher institucional confirmado. Independiente del estado contable.

CREATE TABLE "manual_payment_coverage" (
  "id" SERIAL NOT NULL,
  "coverage_key" VARCHAR(200) NOT NULL,
  "person_id" INTEGER,
  "payment_id" INTEGER NOT NULL,
  "voucher" INTEGER,
  "concept" VARCHAR(20) NOT NULL,
  "year" INTEGER NOT NULL,
  "currency" VARCHAR(8) NOT NULL,
  "amount" DECIMAL(12,2) NOT NULL,
  "membership_type" VARCHAR(40) NOT NULL,
  "period_start" DATE,
  "period_end" DATE,
  "status" VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
  "covered_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "manual_payment_coverage_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "manual_payment_coverage_coverage_key_key" ON "manual_payment_coverage"("coverage_key");
CREATE INDEX "manual_payment_coverage_person_id_idx" ON "manual_payment_coverage"("person_id");
CREATE INDEX "manual_payment_coverage_payment_id_idx" ON "manual_payment_coverage"("payment_id");
