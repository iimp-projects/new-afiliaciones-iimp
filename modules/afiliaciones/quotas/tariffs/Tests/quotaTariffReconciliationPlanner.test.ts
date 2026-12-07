import { describe, expect, it } from "vitest";
import { buildReconciliationReport } from "../Services/quotaTariffReconciliationPlanner";
import type { NormalizedTariff, TariffIssue, TariffRecord } from "../Models/QuotaTariff";

function tariff(overrides: Partial<NormalizedTariff> = {}): NormalizedTariff {
  return {
    year: 2026,
    membershipCategory: "ACTIVO",
    variant: "STANDARD",
    amount: "150.0000",
    currency: "PEN",
    status: "ACTIVE",
    source: "SIE_ABTSO10",
    legacyTable: "ABTSO10",
    legacyYear: 2026,
    legacyColumn: "TarMontAct",
    legacyCurrency: "S/.",
    ...overrides,
  };
}

function record(overrides: Partial<TariffRecord> = {}): TariffRecord {
  return {
    id: 1,
    year: 2026,
    membershipCategory: "ACTIVO",
    variant: "STANDARD",
    amount: "150.0000",
    currency: "PEN",
    source: "SIE_ABTSO10",
    status: "ACTIVE",
    legacyYear: 2026,
    legacyColumn: "TarMontAct",
    legacyCurrency: "S/.",
    updatedAt: new Date("2026-12-03T00:00:00Z"),
    ...overrides,
  };
}

function report(normalized: NormalizedTariff[], existing: TariffRecord[], issues: TariffIssue[] = [], variantsPresent = normalized.length) {
  return buildReconciliationReport({
    normalized,
    existing,
    issues,
    annualConfigurations: 1,
    variantsPresent,
    generatedAt: new Date("2026-12-03T00:00:00Z"),
  });
}

describe("buildReconciliationReport", () => {
  it("marca coincidencia y no deja diferencias", () => {
    const result = report([tariff()], [record()]);
    expect(result.matched).toBe(1);
    expect(result.differences).toHaveLength(0);
    expect(result.unexplained).toBe(0);
  });

  it("detecta importe distinto", () => {
    const result = report([tariff({ amount: "160.0000" })], [record()]);
    expect(result.byCode.AMOUNT_MISMATCH).toBe(1);
    expect(result.unexplained).toBe(0);
  });

  it("detecta moneda distinta", () => {
    const result = report([tariff({ currency: "USD" })], [record({ currency: "PEN" })]);
    expect(result.byCode.CURRENCY_MISMATCH).toBe(1);
    expect(result.byCode.MISSING_IN_SOURCE).toBe(0);
    expect(result.unexplained).toBe(0);
  });

  it("detecta estado distinto", () => {
    const result = report([tariff({ status: "INERT", membershipCategory: "EG", variant: "OTHER" })], [record({ status: "ACTIVE", membershipCategory: "EG", variant: "OTHER" })]);
    expect(result.byCode.STATUS_MISMATCH).toBe(1);
    expect(result.unexplained).toBe(0);
  });

  it("detecta faltante en destino", () => {
    const result = report([tariff()], []);
    expect(result.byCode.MISSING_IN_TARGET).toBe(1);
    expect(result.unexplained).toBe(0);
  });

  it("detecta faltante en origen", () => {
    const result = report([], [record()], [], 0);
    expect(result.byCode.MISSING_IN_SOURCE).toBe(1);
    expect(result.unexplained).toBe(0);
  });

  it("reporta modificación manual sin corregir", () => {
    const result = report([tariff()], [record({ source: "MANUAL", amount: "175.0000" })]);
    expect(result.byCode.MANUAL_OVERRIDE).toBe(1);
    expect(result.unexplained).toBe(0);
  });

  it("explica datos legacy inválidos y notas informativas", () => {
    const issues: TariffIssue[] = [
      { code: "INVALID_CURRENCY", severity: "ERROR", legacyYear: 2026, legacyColumn: "TarMontAct", message: "Moneda inválida" },
      { code: "COLLABORATOR_ZERO_ABSENT", severity: "INFO", legacyYear: 2026, legacyColumn: "TarMontCol", message: "Colaborador ausente" },
    ];
    const result = report([], [], issues, 2);
    expect(result.byCode.INVALID_LEGACY_DATA).toBe(1);
    expect(result.notes).toHaveLength(1);
    expect(result.unexplained).toBe(0);
  });

  it("no suma importes entre monedas", () => {
    const result = report([tariff({ currency: "USD" }), tariff({ currency: "PEN", year: 2027 })], [record({ currency: "USD" }), record({ id: 2, currency: "PEN", year: 2027 })]);
    expect(result.matched).toBe(2);
    expect(result.differences).toHaveLength(0);
  });
});
