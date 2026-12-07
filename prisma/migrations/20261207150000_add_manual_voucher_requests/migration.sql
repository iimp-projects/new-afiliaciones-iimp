-- SIE-ASOCIADOS-MANUAL-VOUCHER-02 (aditivo y no destructivo)
-- No elimina columnas, registros ni tablas existentes.

-- 1) Nuevo estado contable local para cuotas reservadas por un voucher.
ALTER TYPE "QuotaAccountingStatus" ADD VALUE IF NOT EXISTS 'EN_VOUCHER';

-- 2) Estado interno de la solicitud de voucher (distinto del estado contable SIE).
CREATE TYPE "AssociateVoucherRequestStatus" AS ENUM (
  'PENDING',
  'PROCESSING',
  'GENERATED',
  'RETRYABLE',
  'UNCERTAIN',
  'FAILED',
  'RECONCILED',
  'CANCELLED'
);

-- 3) Vínculo de la cuota con la solicitud de voucher (solo auditoría/estado).
ALTER TABLE "associate_quotas"
  ADD COLUMN "voucher_number" INTEGER,
  ADD COLUMN "voucher_request_id" INTEGER,
  ADD COLUMN "voucher_generated_at" TIMESTAMP(3);

-- 4) Solicitud de voucher manual (PAGO_MANUAL). No es un pago.
CREATE TABLE "associate_voucher_requests" (
  "id" SERIAL NOT NULL,
  "person_id" INTEGER,
  "application_id" INTEGER,
  "status" "AssociateVoucherRequestStatus" NOT NULL DEFAULT 'PENDING',
  "operation_number" VARCHAR(40) NOT NULL,
  "payload_hash" VARCHAR(64) NOT NULL,
  "request_payload" JSONB NOT NULL,
  "tipo_pago" INTEGER NOT NULL,
  "total_amount" DECIMAL(12,2) NOT NULL,
  "currency" VARCHAR(8) NOT NULL,
  "services" JSONB NOT NULL,
  "external_associate_code" INTEGER,
  "ingreso" VARCHAR(20),
  "voucher" INTEGER,
  "contable" JSONB,
  "cuotas" JSONB,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "last_attempt_at" TIMESTAMP(3),
  "last_error_http_status" INTEGER,
  "last_error_code" VARCHAR(100),
  "last_error_message" TEXT,
  "last_error_identifier" VARCHAR(255),
  "requested_by_user_id" INTEGER,
  "generated_at" TIMESTAMP(3),
  "reconciled_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "associate_voucher_requests_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "associate_voucher_requests_operation_number_key"
  ON "associate_voucher_requests"("operation_number");
CREATE INDEX "associate_voucher_requests_person_id_idx"
  ON "associate_voucher_requests"("person_id");
CREATE INDEX "associate_voucher_requests_application_id_idx"
  ON "associate_voucher_requests"("application_id");
CREATE INDEX "associate_voucher_requests_status_idx"
  ON "associate_voucher_requests"("status");
