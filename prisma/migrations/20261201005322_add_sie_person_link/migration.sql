-- Migración aditiva exclusiva para A02.4.
-- Se excluyeron cambios ajenos detectados en el diff (FK de person_addresses y rename de índice).

CREATE TABLE "sie_person_links" (
    "id" SERIAL NOT NULL,
    "person_id" INTEGER NOT NULL,
    "epe_cod" VARCHAR(20) NOT NULL,
    "linked_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_verified_at" TIMESTAMP(3),
    "source" VARCHAR(50) NOT NULL,
    "linked_by_user_id" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sie_person_links_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "sie_person_links_person_id_key" ON "sie_person_links"("person_id");
CREATE UNIQUE INDEX "sie_person_links_epe_cod_key" ON "sie_person_links"("epe_cod");
CREATE INDEX "sie_person_links_linked_by_user_id_idx" ON "sie_person_links"("linked_by_user_id");

ALTER TABLE "sie_person_links" ADD CONSTRAINT "sie_person_links_person_id_fkey"
    FOREIGN KEY ("person_id") REFERENCES "persons"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "sie_person_links" ADD CONSTRAINT "sie_person_links_linked_by_user_id_fkey"
    FOREIGN KEY ("linked_by_user_id") REFERENCES "auth_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
