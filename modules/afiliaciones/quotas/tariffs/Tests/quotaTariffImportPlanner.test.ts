import { describe, expect, it } from "vitest";
import { planTariffImport } from "../Services/quotaTariffImportPlanner";
import type { NormalizedTariff, TariffRecord } from "../Models/QuotaTariff";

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

describe("planTariffImport", () => {
  it("inserta cuando no existe", () => {
    const plan = planTariffImport([tariff()], []);
    expect(plan.counts.INSERT).toBe(1);
    expect(plan.items[0].action).toBe("INSERT");
  });

  it("no cambia cuando importe y moneda coinciden (idempotencia)", () => {
    const first = planTariffImport([tariff()], []);
    expect(first.counts.INSERT).toBe(1);
    const second = planTariffImport([tariff()], [record()]);
    expect(second.counts.UNCHANGED).toBe(1);
    expect(second.counts.INSERT).toBe(0);
  });

  it("actualiza cuando el origen cambió", () => {
    const plan = planTariffImport([tariff({ amount: "160.0000" })], [record()]);
    expect(plan.counts.UPDATE).toBe(1);
  });

  it("no sobrescribe una modificación manual", () => {
    const plan = planTariffImport([tariff({ amount: "160.0000" })], [record({ source: "MANUAL", amount: "155.0000" })]);
    expect(plan.counts.CONFLICT_MANUAL).toBe(1);
    expect(plan.items[0].action).toBe("CONFLICT_MANUAL");
  });

  it("no reactiva una tarifa retirada", () => {
    const plan = planTariffImport([tariff()], [record({ status: "RETIRED" })]);
    expect(plan.counts.CONFLICT_RETIRED).toBe(1);
  });

  it("no cambia el carácter operativo/inertes", () => {
    const plan = planTariffImport([tariff({ status: "ACTIVE" })], [record({ status: "INERT" })]);
    expect(plan.counts.CONFLICT_INERT).toBe(1);
  });

  it("reporta tarifas locales ausentes sin proponer borrarlas", () => {
    const plan = planTariffImport([], [record({ year: 2025 })]);
    expect(plan.missingInSource).toHaveLength(1);
    expect(plan.counts.INSERT).toBe(0);
    expect(plan.counts.UPDATE).toBe(0);
  });

  it("mantiene la moneda como parte de la clave", () => {
    const plan = planTariffImport([tariff({ currency: "USD" })], [record({ currency: "PEN" })]);
    expect(plan.counts.INSERT).toBe(1);
    expect(plan.missingInSource).toHaveLength(1);
  });
});
