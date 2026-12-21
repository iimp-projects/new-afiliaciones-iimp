-- Add multi-role support for accounts that perform more than one function
-- (for example: active associate + committee evaluator) with a single email.
-- Keeps auth_users.role_id as the primary/legacy role during migration.

CREATE TABLE "auth_user_roles" (
  "id" SERIAL NOT NULL,
  "user_id" INTEGER NOT NULL,
  "role_id" INTEGER NOT NULL,
  "is_primary" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "auth_user_roles_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "auth_user_roles_user_id_role_id_key" ON "auth_user_roles"("user_id", "role_id");
CREATE INDEX "auth_user_roles_user_id_idx" ON "auth_user_roles"("user_id");
CREATE INDEX "auth_user_roles_role_id_idx" ON "auth_user_roles"("role_id");

ALTER TABLE "auth_user_roles"
  ADD CONSTRAINT "auth_user_roles_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "auth_users"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "auth_user_roles"
  ADD CONSTRAINT "auth_user_roles_role_id_fkey"
  FOREIGN KEY ("role_id") REFERENCES "auth_roles"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

-- Backfill: every existing user keeps its current role in the new relation.
INSERT INTO "auth_user_roles" ("user_id", "role_id", "is_primary")
SELECT "id", "role_id", true
FROM "auth_users"
WHERE "role_id" IS NOT NULL
ON CONFLICT ("user_id", "role_id") DO NOTHING;

ALTER TABLE "auth_user_sessions"
  ADD COLUMN "active_role_id" INTEGER;

CREATE INDEX "auth_user_sessions_active_role_id_idx" ON "auth_user_sessions"("active_role_id");

ALTER TABLE "auth_user_sessions"
  ADD CONSTRAINT "auth_user_sessions_active_role_id_fkey"
  FOREIGN KEY ("active_role_id") REFERENCES "auth_roles"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
