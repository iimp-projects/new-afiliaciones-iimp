-- SIE-ASOCIADOS-FINAL-VALIDATION-14 (aditivo)
-- Tarea durable de efectos locales posteriores a la confirmación de PAGO_MANUAL.
CREATE TABLE "manual_post_voucher_tasks" (
  "id" SERIAL NOT NULL,
  "application_id" INTEGER NOT NULL,
  "integration_id" INTEGER,
  "status" VARCHAR(20) NOT NULL DEFAULT 'PENDING',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "last_error" VARCHAR(500),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "manual_post_voucher_tasks_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "manual_post_voucher_tasks_application_id_key" ON "manual_post_voucher_tasks"("application_id");
CREATE INDEX "manual_post_voucher_tasks_status_idx" ON "manual_post_voucher_tasks"("status");
