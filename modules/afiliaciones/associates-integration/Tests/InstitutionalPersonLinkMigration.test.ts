import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const migrationPath = join(
  process.cwd(),
  "prisma",
  "migrations",
  "20261201005322_add_sie_person_link",
  "migration.sql",
);

describe("A02.4 migration (additive-only)", () => {
  const sql = readFileSync(migrationPath, "utf8");

  it("crea la tabla y las restricciones únicas de persona y EPeCod", () => {
    expect(sql).toContain('CREATE TABLE "sie_person_links"');
    expect(sql).toContain('CREATE UNIQUE INDEX "sie_person_links_person_id_key"');
    expect(sql).toContain('CREATE UNIQUE INDEX "sie_person_links_epe_cod_key"');
    expect(sql).toContain('FOREIGN KEY ("person_id") REFERENCES "persons"("id") ON DELETE RESTRICT');
    expect(sql).toContain('FOREIGN KEY ("linked_by_user_id") REFERENCES "auth_users"("id") ON DELETE SET NULL');
  });

  it("no contiene operaciones destructivas ni cambios ajenos al alcance", () => {
    const executable = sql.replace(/--.*$/gm, "");
    expect(executable).not.toMatch(/DROP\s+TABLE/i);
    expect(executable).not.toMatch(/DROP\s+CONSTRAINT/i);
    expect(executable).not.toMatch(/DROP\s+COLUMN/i);
    expect(executable).not.toMatch(/ALTER\s+INDEX/i);
    expect(executable).not.toContain("person_addresses");
  });
});
