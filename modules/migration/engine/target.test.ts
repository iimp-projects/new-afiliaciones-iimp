import { describe, expect, it } from "vitest";

import { validateTarget } from "./target";

function mockPrisma(overrides: Partial<{
  migrations: number;
  per: number;
  departments: number;
  provinces: number;
  districts: number;
  universities: number;
  specialties: number;
  addressTypes: number;
  membershipDepartments: number;
  validadorRole: number;
}> = {}) {
  const o = {
    migrations: 34,
    per: 1,
    departments: 1,
    provinces: 1,
    districts: 1,
    universities: 1,
    specialties: 1,
    addressTypes: 1,
    membershipDepartments: 1,
    validadorRole: 1,
    ...overrides,
  };
  const mock = {
    $queryRawUnsafe: async () => [{ n: o.migrations }],
    country: { count: async () => o.per },
    department: { count: async () => o.departments },
    province: { count: async () => o.provinces },
    district: { count: async () => o.districts },
    university: { count: async () => o.universities },
    specialty: { count: async () => o.specialties },
    addressType: { count: async () => o.addressTypes },
    membershipDepartment: { count: async () => o.membershipDepartments },
    role: { count: async () => o.validadorRole },
  };
  return mock as never;
}

const url = "postgresql://u:p@localhost:5432/bd_afiliaciones_dev";

describe("validateTarget", () => {
  it("ok cuando schema y catálogos están presentes", async () => {
    const result = await validateTarget(mockPrisma(), url);
    expect(result.schemaCompatible).toBe(true);
    expect(result.ok).toBe(true);
    expect(result.database).toBe("bd_afiliaciones_dev");
  });

  it("PRECHECK FAIL si el schema difiere (migraciones != 34)", async () => {
    const result = await validateTarget(mockPrisma({ migrations: 26 }), url);
    expect(result.schemaCompatible).toBe(false);
    expect(result.ok).toBe(false);
  });

  it("PRECHECK FAIL si falta un catálogo obligatorio", async () => {
    const result = await validateTarget(mockPrisma({ universities: 0 }), url);
    expect(result.ok).toBe(false);
    expect(result.requiredCatalogs.find((c) => c.catalog === "universities")?.present).toBe(false);
  });

  it("PRECHECK FAIL si falta el rol VALIDADOR", async () => {
    const result = await validateTarget(mockPrisma({ validadorRole: 0 }), url);
    expect(result.ok).toBe(false);
    expect(result.requiredCatalogs.find((c) => c.catalog === "roles(VALIDADOR)")?.present).toBe(false);
  });
});
