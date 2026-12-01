import { describe, expect, it } from "vitest";

import { assertAuthExclusion, buildAuthInventory, classifyNonTestUser } from "./users";
import type { AuthInventory } from "./users";

function inventory(overrides: Partial<AuthInventory> = {}): AuthInventory {
  return {
    targetUsersBefore: 91,
    targetRolesBefore: 20,
    targetPermissionsBefore: 63,
    targetRolePermissionsBefore: 101,
    testUsersIdentified: 80,
    testUsersPreserved: 80,
    legacyUsersFound: 21,
    legacyUsersSelectedForMigration: 0,
    legacyUsersExcluded: 21,
    userCollisionsByEmail: 7,
    userCollisionsByDocument: 5,
    authPasswordsImported: 0,
    authUsersCreated: 0,
    authUsersUpdated: 0,
    authUsersDeleted: 0,
    ...overrides,
  };
}

describe("buildAuthInventory", () => {
  it("excluye todos los usuarios legacy y no importa contraseñas", async () => {
    const result = await buildAuthInventory(
      { users: 91, roles: 20, permissions: 63, rolePermissions: 101, testUsersIdentified: 80 },
      { found: 21, emails: ["a@x"], documentNumbers: ["1"] },
      { byEmail: 7, byDocument: 5 },
    );
    expect(result.legacyUsersSelectedForMigration).toBe(0);
    expect(result.legacyUsersExcluded).toBe(21);
    expect(result.authPasswordsImported).toBe(0);
    expect(result.testUsersPreserved).toBe(80);
  });
});

describe("assertAuthExclusion", () => {
  it("pasa cuando no hay migración de usuarios ni importación de contraseñas", () => {
    expect(() => assertAuthExclusion(inventory())).not.toThrow();
  });

  it("PRECHECK FAIL si se selecciona un usuario legacy para migrar", () => {
    expect(() => assertAuthExclusion(inventory({ legacyUsersSelectedForMigration: 1 }))).toThrow(/LEGACY_USERS_SELECTED_FOR_MIGRATION/);
  });

  it("PRECHECK FAIL si se importan contraseñas", () => {
    expect(() => assertAuthExclusion(inventory({ authPasswordsImported: 1 }))).toThrow(/AUTH_PASSWORDS_IMPORTED/);
  });

  it("PRECHECK FAIL si se crea/actualiza/elimina un usuario del target", () => {
    expect(() => assertAuthExclusion(inventory({ authUsersCreated: 1 }))).toThrow(/no permitida/);
    expect(() => assertAuthExclusion(inventory({ authUsersUpdated: 1 }))).toThrow(/no permitida/);
    expect(() => assertAuthExclusion(inventory({ authUsersDeleted: 1 }))).toThrow(/no permitida/);
  });
});

describe("classifyNonTestUser", () => {
  it("LEGACY_MATCH si coincide por email o documento", () => {
    expect(classifyNonTestUser({ matchesLegacyEmail: true, matchesLegacyDocument: false, hasRole: true, hasCreatedAt: true })).toBe("LEGACY_MATCH");
    expect(classifyNonTestUser({ matchesLegacyEmail: false, matchesLegacyDocument: true, hasRole: true, hasCreatedAt: true })).toBe("LEGACY_MATCH");
  });

  it("NEW_SYSTEM si no coincide pero tiene rol y fecha", () => {
    expect(classifyNonTestUser({ matchesLegacyEmail: false, matchesLegacyDocument: false, hasRole: true, hasCreatedAt: true })).toBe("NEW_SYSTEM");
  });

  it("UNKNOWN si no hay evidencia suficiente", () => {
    expect(classifyNonTestUser({ matchesLegacyEmail: false, matchesLegacyDocument: false, hasRole: false, hasCreatedAt: false })).toBe("UNKNOWN");
  });
});
