import { describe, expect, it } from "vitest";
import {
  resolveFirstMembershipDate,
  resolveInstitutionalCodeView,
  resolveInternalCode,
  resolveMembershipEnd,
  resolvePendingQuotaSummary,
} from "../Services/associateInstitutionalSummary";

const NOW = new Date("2026-06-01T00:00:00.000Z");

describe("associateInstitutionalSummary — identificación", () => {
  it("marca CONFIRMED cuando la lógica global ya resolvió el código institucional", () => {
    expect(resolveInstitutionalCodeView({ institutionalCode: "06268", person: {} })).toEqual({
      code: "06268",
      status: "CONFIRMED",
    });
  });

  it("marca PENDING cuando hay postulación completada sin código", () => {
    expect(
      resolveInstitutionalCodeView({
        institutionalCode: null,
        person: { applications: [{ status: "COMPLETED" }] },
      }),
    ).toEqual({ code: null, status: "PENDING" });
  });

  it("marca NOT_AVAILABLE cuando no hay postulación ni código", () => {
    expect(resolveInstitutionalCodeView({ institutionalCode: null, person: { applications: [] } })).toEqual({
      code: null,
      status: "NOT_AVAILABLE",
    });
  });

  it("distingue el código interno almacenado del institucional", () => {
    const user = { institutionalCode: "06268", person: { associateCode: "A-00041" } };
    expect(resolveInternalCode(user)).toBe("A-00041");
    expect(resolveInstitutionalCodeView(user).code).toBe("06268");
  });

  it("no inventa un código interno cuando no está almacenado", () => {
    expect(resolveInternalCode({ person: { id: 41, associateCode: null } })).toBeNull();
  });
});

describe("associateInstitutionalSummary — snapshot financiero", () => {
  it("cuenta solo cuotas PENDIENTE exigibles y no interpreta FACTURADO como pagado", () => {
    const quotas = [
      { concept: "CUOTA", accountingStatus: "PENDIENTE", year: 2025, lastSeenAt: new Date("2026-01-01T00:00:00.000Z"), isPresentInLastSuccessfulSync: true },
      { concept: "CUOTA", accountingStatus: "PENDIENTE", year: 2026, lastSeenAt: new Date("2026-02-01T00:00:00.000Z"), isPresentInLastSuccessfulSync: true },
      { concept: "CUOTA", accountingStatus: "PENDIENTE", year: 2027, lastSeenAt: new Date("2026-03-01T00:00:00.000Z"), isPresentInLastSuccessfulSync: true },
      { concept: "CUOTA", accountingStatus: "FACTURADO", year: 2024, lastSeenAt: new Date("2026-04-01T00:00:00.000Z"), isPresentInLastSuccessfulSync: true },
      { concept: "CUOTA", accountingStatus: "PENDIENTE", year: 2026, isPresentInLastSuccessfulSync: false },
      { concept: "INSCRIPCION", accountingStatus: "PENDIENTE", year: 2026, lastSeenAt: new Date("2026-05-01T00:00:00.000Z"), isPresentInLastSuccessfulSync: true },
    ];

    expect(resolvePendingQuotaSummary(quotas, NOW)).toEqual({
      count: 2,
      snapshotAt: new Date("2026-05-01T00:00:00.000Z"),
    });
  });

  it("devuelve null cuando no hay snapshot", () => {
    expect(resolvePendingQuotaSummary([], NOW)).toBeNull();
    expect(resolvePendingQuotaSummary(undefined, NOW)).toBeNull();
  });

  it("toma el fin de membresía más reciente y la primera cuota", () => {
    const quotas = [
      { concept: "CUOTA", periodStart: new Date("2024-01-01T00:00:00.000Z"), periodEnd: new Date("2024-12-31T00:00:00.000Z"), paidAt: new Date("2024-01-15T00:00:00.000Z") },
      { concept: "CUOTA", periodStart: new Date("2025-01-01T00:00:00.000Z"), periodEnd: new Date("2025-12-31T00:00:00.000Z"), paidAt: new Date("2025-01-15T00:00:00.000Z") },
      { concept: "CUOTA", periodStart: new Date("2026-01-01T00:00:00.000Z"), periodEnd: new Date("2026-12-31T00:00:00.000Z"), paidAt: null },
      { concept: "INSCRIPCION", periodStart: null, periodEnd: null },
    ];

    expect(resolveMembershipEnd(quotas)).toEqual(new Date("2025-12-31T00:00:00.000Z"));
    expect(resolveFirstMembershipDate(quotas)).toEqual(new Date("2024-01-01T00:00:00.000Z"));
  });
});
