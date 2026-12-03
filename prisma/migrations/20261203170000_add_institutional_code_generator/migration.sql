-- Additive migration: institutional code sequence and generated-code metadata.
-- It does not modify or delete existing institutional codes.

CREATE TYPE "InstitutionalCodeOrigin" AS ENUM ('SIE_MIGRATED', 'AFILIACIONES_GENERATED');

ALTER TABLE "sie_associate_records"
  ADD COLUMN "origin" "InstitutionalCodeOrigin" NOT NULL DEFAULT 'SIE_MIGRATED',
  ADD COLUMN "incorporation_key" VARCHAR(120),
  ADD COLUMN "organization_code" VARCHAR(10),
  ADD COLUMN "assigned_at" TIMESTAMP(3),
  ADD COLUMN "assigned_by" INTEGER,
  ADD COLUMN "sequence_id" INTEGER;

CREATE TABLE "institutional_code_sequences" (
  "id" SERIAL NOT NULL,
  "sequence_type" VARCHAR(30) NOT NULL,
  "organization_code" VARCHAR(10) NOT NULL,
  "last_value" INTEGER NOT NULL DEFAULT 0,
  "padding_length" INTEGER NOT NULL DEFAULT 5,
  "enabled" BOOLEAN NOT NULL DEFAULT false,
  "initialized_at" TIMESTAMP(3),
  "initialized_by" INTEGER,
  "source" VARCHAR(50) NOT NULL DEFAULT 'NOT_INITIALIZED',
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "institutional_code_sequences_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "institutional_code_sequences_padding_check" CHECK ("padding_length" BETWEEN 1 AND 10),
  CONSTRAINT "institutional_code_sequences_last_value_check" CHECK ("last_value" >= 0)
);

CREATE UNIQUE INDEX "institutional_code_sequences_sequence_type_organization_code_key"
  ON "institutional_code_sequences"("sequence_type", "organization_code");

CREATE UNIQUE INDEX "sie_associate_records_external_code_key"
  ON "sie_associate_records"("external_code");

CREATE UNIQUE INDEX "sie_associate_records_incorporation_key_key"
  ON "sie_associate_records"("incorporation_key");

CREATE INDEX "sie_associate_records_sequence_id_idx"
  ON "sie_associate_records"("sequence_id");

ALTER TABLE "sie_associate_records"
  ADD CONSTRAINT "sie_associate_records_sequence_id_fkey"
  FOREIGN KEY ("sequence_id") REFERENCES "institutional_code_sequences"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
