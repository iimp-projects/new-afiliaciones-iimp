-- SIE-ASOCIADOS-PAYMENT-HARDENING-03 (aditivo y no destructivo)
-- Reserva persistente de obligaciones financieras (pasarela ↔ voucher).

CREATE TYPE "FinancialReservationStatus" AS ENUM ('ACTIVE', 'CONFIRMED', 'RELEASED', 'EXPIRED', 'UNCERTAIN');

CREATE TABLE "financial_obligation_reservations" (
  "id" SERIAL NOT NULL,
  "obligation_key" VARCHAR(200) NOT NULL,
  "document_type" VARCHAR(20) NOT NULL,
  "document_number_hash" VARCHAR(64) NOT NULL,
  "person_id" INTEGER,
  "concept" VARCHAR(20) NOT NULL,
  "year" INTEGER NOT NULL,
  "currency" VARCHAR(8) NOT NULL,
  "kind" VARCHAR(30) NOT NULL,
  "status" "FinancialReservationStatus" NOT NULL DEFAULT 'ACTIVE',
  "owner_type" VARCHAR(30) NOT NULL,
  "owner_ref" VARCHAR(80) NOT NULL,
  "expires_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "financial_obligation_reservations_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "financial_obligation_reservations_obligation_key_key"
  ON "financial_obligation_reservations"("obligation_key");
CREATE INDEX "financial_obligation_reservations_status_idx"
  ON "financial_obligation_reservations"("status");
CREATE INDEX "financial_obligation_reservations_document_number_hash_idx"
  ON "financial_obligation_reservations"("document_number_hash");
CREATE INDEX "financial_obligation_reservations_person_id_idx"
  ON "financial_obligation_reservations"("person_id");
CREATE INDEX "financial_obligation_reservations_owner_type_owner_ref_idx"
  ON "financial_obligation_reservations"("owner_type", "owner_ref");
