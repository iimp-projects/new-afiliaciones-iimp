-- SIE-MANUAL-FINANCIAL-COVERAGE-FINAL-12 (aditivo)
-- Vincula la cobertura con la identidad exacta de la obligación local.
ALTER TABLE "manual_payment_coverage"
  ADD COLUMN "source_key" VARCHAR(160),
  ADD COLUMN "quota_number" INTEGER;
