import { describe, expect, it } from "vitest";
import { QuotaAdvanceEligibilityError, QuotaAdvanceEligibilityService } from "../Services/QuotaAdvanceEligibilityService";

function quota(overrides: Record<string, unknown> = {}) {
  return {
    id: 1,
    sourceKey: `SIE|1|CUOTA|2025|1`,
    concept: "CUOTA",
    quotaNumber: 1,
    year: 2025,
    currency: "S/",
    amount: "100.00",
    accountingStatus: "PENDIENTE",
    financialStatus: "PENDIENTE",
    paidAmount: "0.00",
    balanceAmount: "100.00",
    paidAt: null,
    periodEnd: new Date("2025-12-31T00:00:00.000Z"),
    financialDataQuality: null,
    isPresentInLastSuccessfulSync: true,
    ...overrides,
  };
}

function serviceWith(quotas: unknown[], coverages: unknown[] = []) {
  const db = {
    associateQuota: { findMany: async () => quotas },
    manualPaymentCoverage: { findMany: async () => coverages },
  };
  return new QuotaAdvanceEligibilityService(db as never);
}

const NOW = new Date("2026-06-01T12:00:00.000Z");

describe("QuotaAdvanceEligibilityService", () => {
  it("no bloquea deuda vencida anterior a 2010", async () => {
    const service = serviceWith([quota({ id: 1, year: 2009, sourceKey: "SIE|1|CUOTA|2009|1" })]);
    const result = await service.evaluate(1, { targetYears: [2027], now: NOW });
    expect(result.canPayAdvance).toBe(true);
    expect(result.blockingDebts).toHaveLength(0);
  });

  it("bloquea deuda vencida de 2010 y 2025", async () => {
    const service = serviceWith([
      quota({ id: 2, year: 2010, sourceKey: "SIE|1|CUOTA|2010|1" }),
      quota({ id: 3, year: 2025, sourceKey: "SIE|1|CUOTA|2025|1" }),
    ]);
    const result = await service.evaluate(1, { targetYears: [2027], now: NOW });
    expect(result.canPayAdvance).toBe(false);
    expect(result.blockingDebts.map((item) => item.year)).toEqual([2010, 2025]);
    await expect(service.assertCanPay(1, [2027], NOW)).rejects.toBeInstanceOf(QuotaAdvanceEligibilityError);
  });

  it("permite pagar la obligación vencida seleccionada para regularizarla", async () => {
    const service = serviceWith([quota({ id: 2, year: 2025, sourceKey: "SIE|1|CUOTA|2025|1" })]);
    const result = await service.evaluate(1, { targetYears: [2025], now: NOW });
    expect(result.canPayAdvance).toBe(true);
  });

  it("no considera deuda una cuota futura no exigible ni una cuota cubierta", async () => {
    const service = serviceWith(
      [
        quota({ id: 4, year: 2028, sourceKey: "AFILIACIONES|h|CUOTA|2028|1" }),
        quota({ id: 5, year: 2025, sourceKey: "SIE|1|CUOTA|2025|1" }),
      ],
      [{ sourceKey: "SIE|1|CUOTA|2025|1", concept: "CUOTA", year: 2025, currency: "S/", quotaNumber: 1 }],
    );
    const result = await service.evaluate(1, { targetYears: [2027], now: NOW });
    expect(result.canPayAdvance).toBe(true);
    expect(result.classifications.find((item) => item.quotaId === 4)?.reason).toBe("FUTURE_NON_EXIGIBLE");
    expect(result.classifications.find((item) => item.quotaId === 5)?.reason).toBe("COVERED");
  });

  it("bloquea pagos no consecutivos o que omiten la anualidad pendiente más antigua", async () => {
    const service = serviceWith([
      quota({ id: 10, year: 2027, sourceKey: "AFILIACIONES|h|CUOTA|2027|1" }),
      quota({ id: 11, year: 2028, sourceKey: "AFILIACIONES|h|CUOTA|2028|1" }),
      quota({ id: 12, year: 2029, sourceKey: "AFILIACIONES|h|CUOTA|2029|1" }),
    ]);
    await expect(service.assertCanPay(1, [2027, 2029], NOW)).rejects.toMatchObject({ code: "ADVANCE_PAYMENT_SEQUENCE_INVALID", status: 409 });
    await expect(service.assertCanPay(1, [2028], NOW)).rejects.toMatchObject({ code: "ADVANCE_PAYMENT_SEQUENCE_INVALID", status: 409 });
    await expect(service.assertCanPay(1, [2027, 2028], NOW)).resolves.toMatchObject({ canPayAdvance: true });
    await expect(service.assertCanPay(1, [2027, 2028, 2029], NOW)).resolves.toMatchObject({ canPayAdvance: true });
  });

  it("bloquea pagar una anualidad futura no consecutiva al último ejercicio pagado", async () => {
    const service = serviceWith([
      quota({ id: 20, year: 2026, sourceKey: "AFILIACIONES|h|CUOTA|2026|1", accountingStatus: "FACTURADO", financialStatus: "PAGADA", paidAmount: "150.00", balanceAmount: "0.00", paidAt: new Date("2026-01-15T00:00:00.000Z") }),
      quota({ id: 21, year: 2030, sourceKey: "AFILIACIONES|h|CUOTA|2030|1" }),
      quota({ id: 22, year: 2035, sourceKey: "AFILIACIONES|h|CUOTA|2035|1" }),
    ]);
    await expect(service.assertCanPay(1, [2030], NOW)).rejects.toMatchObject({ code: "ADVANCE_PAYMENT_SEQUENCE_INVALID", status: 409 });
  });

  it("permite incluir la cuota pendiente del año actual en la misma selección anticipada", async () => {
    const service = serviceWith([
      quota({ id: 30, year: 2026, sourceKey: "AFILIACIONES|h|CUOTA|2026|1" }),
      quota({ id: 31, year: 2027, sourceKey: "AFILIACIONES|h|CUOTA|2027|1" }),
      quota({ id: 32, year: 2028, sourceKey: "AFILIACIONES|h|CUOTA|2028|1" }),
    ]);
    const selected = await service.evaluate(1, { targetYears: [2026, 2027, 2028], now: NOW });
    expect(selected.canPayAdvance).toBe(true);
    expect(selected.blockingDebts).toHaveLength(0);
    await expect(service.assertCanPay(1, [2026, 2027, 2028], NOW)).resolves.toMatchObject({ canPayAdvance: true });
    await expect(service.assertCanPay(1, [2026, 2027], NOW)).resolves.toMatchObject({ canPayAdvance: true });
    await expect(service.assertCanPay(1, [2027, 2028], NOW)).rejects.toMatchObject({ code: "ADVANCE_PAYMENT_BLOCKED", status: 409 });
  });

  it("trata cuota anulada o no exigible sin bloquear", async () => {
    const service = serviceWith([
      quota({ id: 6, year: 2025, sourceKey: "SIE|1|CUOTA|2025|1", financialStatus: "ANULADA" }),
      quota({ id: 7, year: 2024, sourceKey: "SIE|1|CUOTA|2024|1", financialStatus: "DESCONOCIDA" }),
    ]);
    const result = await service.evaluate(1, { targetYears: [2027], now: NOW });
    expect(result.canPayAdvance).toBe(true);
  });
});
