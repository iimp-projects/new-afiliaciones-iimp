-- SIE-ASSOCIATE-FULL-MIGRATION-V2-02 (aditivo, para revisión; NO aplicado).
--
-- 1) Amplía el enum DocumentType para soportar los tipos documentales del
--    contrato institucional sin convertirlos silenciosamente a OTHER.
-- 2) Agrega la vigencia de origen (`vigente`) reportada por el SIE.
-- 3) Índice para la selección del código principal por persona.

ALTER TYPE "DocumentType" ADD VALUE IF NOT EXISTS 'RUC';
ALTER TYPE "DocumentType" ADD VALUE IF NOT EXISTS 'DIPLOMATIC';
ALTER TYPE "DocumentType" ADD VALUE IF NOT EXISTS 'NO_DOMICILIADO';

ALTER TABLE "sie_associate_records" ADD COLUMN IF NOT EXISTS "vigente" BOOLEAN;

CREATE INDEX IF NOT EXISTS "sie_associate_records_person_id_vigente_idx" ON "sie_associate_records"("person_id", "vigente");
