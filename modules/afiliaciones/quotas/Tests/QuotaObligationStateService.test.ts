import { describe, expect, it, vi } from "vitest";
import { QuotaObligationStateService } from "../Services/QuotaObligationStateService";

function row(overrides: Record<string, unknown> = {}) {
  return {
    concept: "CUOTA",
    quotaNumber: 1,
    year: 2025,
    currency: "S/",
    amount: "150.00",
    accountingStatus: "PENDIENTE",
    membershipType: "ACTIVE",
    paidAt: null,
    periodStart: null,
    periodEnd: null,
    receiptSerie: null,
    receiptNumber: null,
    voucherNumber: null,
    provider: "SIE",
    ...overrides,
  };
}

function db(rows: unknown[], count = 1) {
  return {
    associateQuota: {
      findMany: vi.fn().mockResolvedValue(rows),
      count: vi.fn().mockResolvedValue(count),
    },
  };
}

describe("QuotaObligationStateService", () => {
  it("mapea obligaciones locales al contrato de estado SIE", async () => {
    const service = new QuotaObligationStateService(db([row()]) as never);
    const state = await service.loadFromPostgres({ personId: 7, affiliateType: "ACTIVE" });

    expect(state.status).toBe(true);
    if (state.status !== true) return;
    expect(state.cuotas).toHaveLength(1);
    expect(state.cuotas[0]).toMatchObject({
      concepto: "CUOTA",
      numero: 1,
      monto: 150,
      moneda: "S/",
      anno: 2025,
      tipo: "Activo",
      estadoContable: "Pendiente",
    });
  });

  it("consulta solo obligaciones vigentes y excluye cuarentena en el filtro", async () => {
    const client = db([row()]);
    const service = new QuotaObligationStateService(client as never);
    await service.loadFromPostgres({ personId: 7 });
    expect(client.associateQuota.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { personId: 7, isPresentInLastSuccessfulSync: true },
    }));
  });

  it("colapsa a una linea por concepto/año priorizando la obligacion pendiente", async () => {
    const service = new QuotaObligationStateService(db([
      row({ accountingStatus: "FACTURADO", contribution: "old" }),
      row({ accountingStatus: "PENDIENTE", provider: "SIE" }),
    ]) as never);
    const state = await service.loadFromPostgres({ personId: 7 });
    if (state.status !== true) throw new Error("estado invalido");
    expect(state.cuotas).toHaveLength(1);
    expect(state.cuotas[0].estadoContable).toBe("Pendiente");
  });

  it("detecta obligaciones sin respaldo institucional (solo locales)", async () => {
    const sieBacked = new QuotaObligationStateService(db([], 1) as never);
    await expect(sieBacked.allSieBacked(7, [{ concepto: "CUOTA", anno: 2025 }])).resolves.toBe(true);

    const localOnly = new QuotaObligationStateService(db([], 0) as never);
    await expect(localOnly.allSieBacked(7, [{ concepto: "CUOTA", anno: 2025 }])).resolves.toBe(false);
  });
});
