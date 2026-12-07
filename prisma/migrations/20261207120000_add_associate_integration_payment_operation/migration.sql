-- SIE-ASOCIADOS-PAYMENT-INTEGRATION-01: contrato de pagos (aditivo)
-- No elimina columnas, registros ni tablas existentes.
ALTER TABLE "associate_integrations"
  ADD COLUMN "operation" VARCHAR(20),
  ADD COLUMN "ingreso" VARCHAR(20),
  ADD COLUMN "external_codigo_anterior" INTEGER,
  ADD COLUMN "external_voucher" INTEGER,
  ADD COLUMN "external_cuotas" JSONB;
