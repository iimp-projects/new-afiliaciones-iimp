import { describe, expect, it } from "vitest";
import { isReadyForComite } from "../Utils/comiteReadiness";

function application(overrides: Record<string, unknown> = {}) {
  return {
    status: "UNDER_EVALUACION",
    affiliateType: "ACTIVE",
    validations: [
      { status: "APPROVED", department: { code: "LOGISTICA" } },
      { status: "APPROVED", department: { code: "ASOCIADOS" } },
    ],
    approvals: [{ status: "APPROVED" }, { status: "APPROVED" }],
    ...overrides,
  };
}

describe("isReadyForComite", () => {
  it("acepta expedientes con Logística y Asociados aprobados y avales completos", () => {
    expect(isReadyForComite(application())).toBe(true);
  });

  it("rechaza expedientes observados o en estado subsanado", () => {
    expect(isReadyForComite(application({ status: "OBSERVED" }))).toBe(false);
    expect(isReadyForComite(application({ status: "RESOLVED" }))).toBe(false);
  });

  it("rechaza áreas que solo tienen la subsanación enviada sin aprobar", () => {
    expect(isReadyForComite(application({
      validations: [
        { status: "RESOLVED", department: { code: "LOGISTICA" } },
        { status: "APPROVED", department: { code: "ASOCIADOS" } },
      ],
    }))).toBe(false);
    expect(isReadyForComite(application({
      validations: [
        { status: "APPROVED", department: { code: "LOGISTICA" } },
        { status: "RESOLVED", department: { code: "ASOCIADOS" } },
      ],
    }))).toBe(false);
  });

  it("considera listos a los estudiantes sin avales cuando las áreas están aprobadas", () => {
    expect(isReadyForComite(application({ affiliateType: "STUDENT", approvals: [] }))).toBe(true);
  });

  it("mantiene la exigencia de dos avales aprobados para asociados activos", () => {
    expect(isReadyForComite(application({ approvals: [{ status: "APPROVED" }, { status: "PENDING" }] }))).toBe(false);
  });
});
