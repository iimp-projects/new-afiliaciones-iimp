-- ADVANCE-QUOTAS-IMPLEMENTATION-02 (aditivo, LOCAL)
-- Permite pagos consolidados de cuotas de asociados existentes sin postulación
-- artificial y conserva el detalle individual por obligación.

ALTER TABLE "payments" ALTER COLUMN "application_id" DROP NOT NULL;
ALTER TABLE "payments"
  ADD COLUMN "person_id" INTEGER,
  ADD COLUMN "idempotency_key" VARCHAR(120);

CREATE UNIQUE INDEX "payments_idempotency_key_key" ON "payments"("idempotency_key");
CREATE INDEX "payments_person_id_idx" ON "payments"("person_id");

ALTER TABLE "payments"
  ADD CONSTRAINT "payments_person_id_fkey"
  FOREIGN KEY ("person_id") REFERENCES "persons"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "payment_quota_details" (
  "id" SERIAL NOT NULL,
  "payment_id" INTEGER NOT NULL,
  "quota_id" INTEGER,
  "source_key" VARCHAR(160) NOT NULL,
  "concept" "QuotaConcept" NOT NULL,
  "quota_number" INTEGER,
  "year" INTEGER NOT NULL,
  "currency" VARCHAR(8) NOT NULL,
  "amount" DECIMAL(12,2) NOT NULL,
  "membership_type" VARCHAR(40) NOT NULL,
  "period_start" DATE,
  "period_end" DATE,
  "status" VARCHAR(20) NOT NULL DEFAULT 'PENDING',
  "voucher" INTEGER,
  "covered_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "payment_quota_details_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "payment_quota_details_payment_id_source_key_key"
  ON "payment_quota_details"("payment_id", "source_key");
CREATE INDEX "payment_quota_details_payment_id_idx" ON "payment_quota_details"("payment_id");
CREATE INDEX "payment_quota_details_quota_id_idx" ON "payment_quota_details"("quota_id");
CREATE INDEX "payment_quota_details_source_key_idx" ON "payment_quota_details"("source_key");

ALTER TABLE "payment_quota_details"
  ADD CONSTRAINT "payment_quota_details_payment_id_fkey"
  FOREIGN KEY ("payment_id") REFERENCES "payments"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
