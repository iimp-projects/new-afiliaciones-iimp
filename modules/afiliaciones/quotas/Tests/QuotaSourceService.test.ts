import { describe, expect, it, vi } from "vitest";
import type { AssociateQuotaRecord } from "../Models/QuotaModels";
import type { IQuotaRepository } from "../Repositories/Interfaces/IQuotaRepository";
import { QuotaSourceService, pendingTotals, summarizeQuotaRecords } from "../Services/QuotaSourceService";

function record(overrides: Partial<AssociateQuotaRecord> = {}): AssociateQuotaRecord {
  return {
    id: 1,
    personId: 7,
    institutionalCode: "00212",
    provider: "SIE",
    documentType: "DNI",
    documentNumberHash: "hash",
    sourceKey: "SIE|hash|CUOTA|2024|1",
    sourcePayloadHash: "payload",
    concept: "CUOTA",
    quotaNumber: 1,
    year: 2024,
    currency: "S/",
    amount: "150.00",
    accountingStatus: "PENDIENTE",
    membershipType: "A",
    paidAt: null,
    periodStart: "2024-01-01",
    periodEnd: "2024-12-31",
    receiptSerie: null,
    receiptNumber: null,
    isPresentInLastSuccessfulSync: true,
    firstSeenAt: new Date("2024-01-01T00:00:00Z"),
    lastSeenAt: new Date("2024-01-01T00:00:00Z"),
    createdAt: new Date("2024-01-01T00:00:00Z"),
    updatedAt: new Date("2024-01-01T00:00:00Z"),
    ...overrides,
  };
}

function repository(records: AssociateQuotaRecord[]): IQuotaRepository {
  return {
    applySuccessfulSync: vi.fn(),
    findBySourceKey: vi.fn(),
    listByPersonId: vi.fn().mockResolvedValue(records),
  };
}

describe("QuotaSourceService", () => {
  it("lee cuotas desde PostgreSQL y expone la fuente configurada", async () => {
    const service = new QuotaSourceService(repository([record()]), "POSTGRES");
    expect(service.readSource).toBe("POSTGRES");
    expect(service.shouldFallbackToSie()).toBe(false);
    await expect(service.listByPersonId(7)).resolves.toHaveLength(1);
  });

  it("solo considera vigentes en la ultima sincronizacion exitosa", async () => {
    const service = new QuotaSourceService(repository([record(), record({ id: 2, isPresentInLastSuccessfulSync: false })]), "POSTGRES");
    await expect(service.listPresentByPersonId(7)).resolves.toHaveLength(1);
    await expect(service.hasLocalQuotas(7)).resolves.toBe(true);
  });

  it("agrega totales por concepto, moneda y estado", () => {
    const summary = summarizeQuotaRecords([
      record({ amount: "100.00" }),
      record({ id: 2, amount: "50.50" }),
      record({ id: 3, concept: "INSCRIPCION", amount: "200.00" }),
    ]);
    expect(summary).toEqual([
      { concept: "CUOTA", currency: "S/", accountingStatus: "PENDIENTE", count: 2, amount: "150.50" },
      { concept: "INSCRIPCION", currency: "S/", accountingStatus: "PENDIENTE", count: 1, amount: "200.00" },
    ]);
  });

  it("excluye cuotas futuras del saldo pendiente exigible", () => {
    const totals = pendingTotals([
      record({ year: 2024, amount: "100.00" }),
      record({ id: 2, year: 2026, amount: "999.00" }),
      record({ id: 3, accountingStatus: "FACTURADO", amount: "500.00" }),
    ], 2025);
    expect(totals).toEqual([{ currency: "S/", amount: "100.00", count: 1 }]);
  });
});
