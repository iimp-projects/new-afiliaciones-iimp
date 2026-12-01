import { describe, expect, it, vi } from "vitest";
import type { NormalizedQuota } from "../Models/QuotaModels";
import {
  isNonVigenteCategoryCode,
  resolveActiveMembershipCategory,
  syncQuotaMembershipCategory,
  type MembershipCategorySyncClient,
} from "../Services/QuotaMembershipCategorySync";

const NOW = new Date("2026-11-30T12:00:00.000Z");

type CategoryQuota = Pick<NormalizedQuota, "concept" | "membershipType" | "paidAt" | "periodStart" | "periodEnd">;

function quota(overrides: Partial<CategoryQuota> = {}): CategoryQuota {
  return {
    concept: "CUOTA",
    membershipType: "Activo",
    paidAt: "2026-11-06",
    periodStart: "2026-11-05",
    periodEnd: "2027-11-04",
    ...overrides,
  };
}

function fakeClient(
  record: { id: number; sourceType: string | null; category: { code: string } | null } | null,
  category: { id: number } | null = { id: 1 },
) {
  const findFirst = vi.fn().mockResolvedValue(record);
  const update = vi.fn().mockResolvedValue({});
  const categoryFindFirst = vi.fn().mockResolvedValue(category);
  const client = {
    sieAssociateRecord: { findFirst, update },
    membershipCategory: { findFirst: categoryFindFirst },
  } as unknown as MembershipCategorySyncClient;
  return { client, findFirst, update, categoryFindFirst };
}

describe("resolveActiveMembershipCategory", () => {
  it("devuelve Activo para una cuota pagada y vigente", () => {
    expect(resolveActiveMembershipCategory([quota()], NOW)).toEqual({ code: "A", name: "Activo" });
  });

  it("devuelve Estudiante para el tipo Estudiante", () => {
    expect(resolveActiveMembershipCategory([quota({ membershipType: "Estudiante" })], NOW)).toEqual({ code: "E", name: "Estudiante" });
  });

  it("ignora inscripciones, cuotas impagas y periodos no vigentes", () => {
    const quotas: CategoryQuota[] = [
      quota({ concept: "INSCRIPCION" }),
      quota({ paidAt: null }),
      quota({ periodStart: "2024-01-01", periodEnd: "2024-12-31" }),
      quota({ periodStart: "2027-01-01", periodEnd: "2028-01-01" }),
    ];
    expect(resolveActiveMembershipCategory(quotas, NOW)).toBeNull();
  });

  it("no resuelve si hay tipos vigentes distintos", () => {
    expect(resolveActiveMembershipCategory([quota(), quota({ membershipType: "Estudiante" })], NOW)).toBeNull();
  });

  it("no resuelve tipos no soportados", () => {
    expect(resolveActiveMembershipCategory([quota({ membershipType: "Separado" })], NOW)).toBeNull();
  });
});

describe("isNonVigenteCategoryCode", () => {
  it.each(["X", "R", "U", "F"])("reconoce %s como no vigente", (code) => {
    expect(isNonVigenteCategoryCode(code)).toBe(true);
  });

  it.each(["A", "E", "V", "H", "T", null])("no trata %s como no vigente", (code) => {
    expect(isNonVigenteCategoryCode(code)).toBe(false);
  });
});

describe("syncQuotaMembershipCategory", () => {
  it("promueve un registro X a Activo cuando hay cuota vigente", async () => {
    const { client, update, categoryFindFirst } = fakeClient({ id: 2633, sourceType: "X", category: { code: "X" } });

    const changed = await syncQuotaMembershipCategory(client, { personId: 8197, quotas: [quota()], syncedAt: NOW });

    expect(changed).toBe(true);
    expect(categoryFindFirst).toHaveBeenCalledWith({ where: { code: "A" }, select: { id: true } });
    expect(update).toHaveBeenCalledWith({
      where: { id: 2633 },
      data: { sourceType: "A", sourceDescription: "Activo", categoryId: 1, lastSyncedAt: NOW },
    });
  });

  it("no modifica un registro ya vigente", async () => {
    const { client, update } = fakeClient({ id: 1, sourceType: "A", category: { code: "A" } });
    const changed = await syncQuotaMembershipCategory(client, { personId: 1, quotas: [quota()], syncedAt: NOW });
    expect(changed).toBe(false);
    expect(update).not.toHaveBeenCalled();
  });

  it("no escribe si no hay cuota que evidencie reincorporación", async () => {
    const { client, update } = fakeClient({ id: 1, sourceType: "X", category: { code: "X" } });
    const changed = await syncQuotaMembershipCategory(client, { personId: 1, quotas: [quota({ paidAt: null })], syncedAt: NOW });
    expect(changed).toBe(false);
    expect(update).not.toHaveBeenCalled();
  });

  it("no escribe si el registro SIE no existe o no tiene persona", async () => {
    const missing = fakeClient(null);
    expect(await syncQuotaMembershipCategory(missing.client, { personId: 1, quotas: [quota()], syncedAt: NOW })).toBe(false);
    const noPerson = fakeClient({ id: 1, sourceType: "X", category: { code: "X" } });
    expect(await syncQuotaMembershipCategory(noPerson.client, { personId: null, quotas: [quota()], syncedAt: NOW })).toBe(false);
    expect(missing.update).not.toHaveBeenCalled();
    expect(noPerson.update).not.toHaveBeenCalled();
  });

  it("no escribe si la categoría destino no existe en el catálogo", async () => {
    const { client, update } = fakeClient({ id: 1, sourceType: "X", category: { code: "X" } }, null);
    const changed = await syncQuotaMembershipCategory(client, { personId: 1, quotas: [quota()], syncedAt: NOW });
    expect(changed).toBe(false);
    expect(update).not.toHaveBeenCalled();
  });
});
